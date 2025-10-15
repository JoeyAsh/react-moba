import * as THREE from 'three';

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private raycaster: THREE.Raycaster;
  private mouse: THREE.Vector2;
  private resizeObserver: ResizeObserver | null = null;

  // Game Objects
  private champion: THREE.Mesh | null = null;
  private championTarget: THREE.Vector3 | null = null;
  private championPosition: THREE.Vector3;
  private isMoving: boolean = false;
  private moveSpeed: number = 5;

  // Pathfinding System
  private pathWaypoints: THREE.Vector3[] = [];
  private currentWaypointIndex: number = 0;
  private pathfindingEnabled: boolean = true;

  // Lane System
  private laneWaypoints: { [lane: string]: THREE.Vector3[] } = {};
  private laneVisuals: THREE.Mesh[] = [];

  // Minion System
  private minions: Array<{
    mesh: THREE.Mesh | THREE.Group;
    team: 'blue' | 'red';
    lane: 'top' | 'mid' | 'bot';
    health: number;
    maxHealth: number;
    damage: number;
    target: any | null;
    waypointIndex: number;
    isMoving: boolean;
    lastAttackTime: number;
    attackCooldown: number;
    radius: number;
  }> = [];
  private lastMinionSpawn: number = 0;
  private minionSpawnInterval: number = 10000; // 10 seconds für mehr Action

  // Collision System
  private collisionObjects: THREE.Mesh[] = [];
  private championRadius: number = 0.8; // Kleiner Radius für bessere Bewegung
  private wallBounds: { min: THREE.Vector3; max: THREE.Vector3 }[] = [];

  // Controls - Edge Scrolling
  private edgeScrollSpeed: number = 0.2;
  private edgeScrollZone: number = 50; // Pixel vom Rand
  private cameraScrollPosition: THREE.Vector3 = new THREE.Vector3(0, 0, 0); // Nur X/Z für Scrolling
  private cameraZoomDistance: number = 25; // Separater Zoom-Level
  private mousePosition: { x: number; y: number } = { x: 0, y: 0 };

  // Camera Lock System
  private cameraLocked: boolean = false;
  private lastZKeyPress: number = 0;
  private zKeyDebounce: number = 200; // 200ms debounce

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ 
      canvas, 
      antialias: true,
      alpha: true 
    });
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();
    this.championPosition = new THREE.Vector3(0, 0.75, 0); // Mitte der Map
    // Kamera auf Champion zentrieren
    this.cameraScrollPosition.set(0, 0, 0);
  }

  public init(): void {
    this.setupRenderer();
    this.setupCamera();
    this.setupLighting();
    this.createMap();
    this.createChampion();
    this.setupEventListeners();
    this.animate();
  }

  private setupRenderer(): void {
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x0f1419, 1);

    // Handle window resize
    this.resizeObserver = new ResizeObserver(() => {
      const width = this.canvas.clientWidth;
      const height = this.canvas.clientHeight;
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(width, height);
    });
    this.resizeObserver.observe(this.canvas);
  }

  private setupCamera(): void {
    this.updateCameraPosition();
    this.camera.rotation.order = 'YXZ';
  }

  private updateCameraPosition(): void {
    // Kamera-Position basierend auf Scroll-Position und Zoom berechnen
    const scrollX = this.cameraScrollPosition.x;
    const scrollZ = this.cameraScrollPosition.z;

    // Schöne isometrische Ansicht - Höhe basierend auf Zoom
    const height = 15 + (this.cameraZoomDistance * 0.4);
    const offsetZ = this.cameraZoomDistance * 0.6; // Offset für schräge Sicht

    this.camera.position.set(
      scrollX,
      height,
      scrollZ + offsetZ
    );

    this.camera.lookAt(scrollX, 0, scrollZ);
  }

  private checkCollision(position: THREE.Vector3): boolean {
    // Map boundaries check (etwas enger für bessere Grenzen)
    const mapSize = 72;
    if (Math.abs(position.x) > mapSize || Math.abs(position.z) > mapSize) {
      return true;
    }

    // Check collision with walls using bounding boxes
    for (const bound of this.wallBounds) {
      if (position.x + this.championRadius >= bound.min.x && 
          position.x - this.championRadius <= bound.max.x &&
          position.z + this.championRadius >= bound.min.z && 
          position.z - this.championRadius <= bound.max.z) {
        return true;
      }
    }

    // Check collision with other objects (towers, jungle camps, trees)
    for (const obj of this.collisionObjects) {
      const distance = position.distanceTo(obj.position);
      let collisionRadius = 2; // Default collision radius

      // Different collision radius based on object type
      if (obj.userData.tier) { // Tower
        collisionRadius = 3;
      } else if (obj.userData.name) { // Jungle camp
        collisionRadius = 4;
      } else { // Tree
        collisionRadius = 1.5;
      }

      if (distance < collisionRadius + this.championRadius) {
        return true;
      }
    }

    return false;
  }

  private findValidPosition(targetPosition: THREE.Vector3, currentPosition: THREE.Vector3): THREE.Vector3 {
    // If target position is valid, use it
    if (!this.checkCollision(targetPosition)) {
      return targetPosition.clone();
    }

    // Try to find a valid position near the target
    const attempts = 8;
    for (let i = 0; i < attempts; i++) {
      const angle = (i / attempts) * Math.PI * 2;
      const offset = 3; // Distance to try around the collision

      const testPosition = targetPosition.clone();
      testPosition.x += Math.cos(angle) * offset;
      testPosition.z += Math.sin(angle) * offset;

      if (!this.checkCollision(testPosition)) {
        return testPosition;
      }
    }

    // If no valid position found, stay at current position
    return currentPosition.clone();
  }

  private isPathClear(start: THREE.Vector3, end: THREE.Vector3): boolean {
    const direction = end.clone().sub(start);
    const distance = direction.length();
    direction.normalize();

    // Check path in small steps
    const steps = Math.ceil(distance / 0.5); // Check every 0.5 units

    for (let i = 0; i <= steps; i++) {
      const checkPoint = start.clone().add(direction.multiplyScalar(i * 0.5));
      if (this.checkCollision(checkPoint)) {
        return false;
      }
    }

    return true;
  }

  private findPathAroundObstacle(start: THREE.Vector3, end: THREE.Vector3): THREE.Vector3[] {
    const path: THREE.Vector3[] = [];

    // If direct path is clear, use it
    if (this.isPathClear(start, end)) {
      path.push(end.clone());
      return path;
    }

    // Find the blocking object
    const direction = end.clone().sub(start).normalize();
    let obstaclePosition: THREE.Vector3 | null = null;
    let obstacleRadius = 2;

    // Check for collision along the path
    const distance = start.distanceTo(end);
    for (let i = 1; i < distance; i += 0.5) {
      const checkPoint = start.clone().add(direction.clone().multiplyScalar(i));

      // Find which object is blocking
      for (const obj of this.collisionObjects) {
        const objDistance = checkPoint.distanceTo(obj.position);
        let collisionRadius = 2;

        if (obj.userData.tier) { // Tower
          collisionRadius = 3;
        } else if (obj.userData.name) { // Jungle camp
          collisionRadius = 4;
        } else { // Tree
          collisionRadius = 1.5;
        }

        if (objDistance < collisionRadius + this.championRadius) {
          obstaclePosition = obj.position.clone();
          obstacleRadius = collisionRadius + this.championRadius + 1; // Extra space
          break;
        }
      }

      if (obstaclePosition) break;
    }

    if (!obstaclePosition) {
      // No specific obstacle found, try simple waypoint
      path.push(end.clone());
      return path;
    }

    // Create waypoints around the obstacle
    const toObstacle = obstaclePosition.clone().sub(start);
    const toTarget = end.clone().sub(obstaclePosition);

    // Calculate perpendicular directions
    const perpendicular1 = new THREE.Vector3(-toObstacle.z, 0, toObstacle.x).normalize();
    const perpendicular2 = new THREE.Vector3(toObstacle.z, 0, -toObstacle.x).normalize();

    // Try both sides of the obstacle
    const waypoint1 = obstaclePosition.clone().add(perpendicular1.multiplyScalar(obstacleRadius));
    const waypoint2 = obstaclePosition.clone().add(perpendicular2.multiplyScalar(obstacleRadius));

    // Choose the side that's closer to the target
    const dist1 = waypoint1.distanceTo(end);
    const dist2 = waypoint2.distanceTo(end);

    const chosenWaypoint = dist1 < dist2 ? waypoint1 : waypoint2;

    // Validate waypoint
    if (!this.checkCollision(chosenWaypoint)) {
      path.push(chosenWaypoint);

      // Check if we need another waypoint to reach the target
      if (!this.isPathClear(chosenWaypoint, end)) {
        // Add intermediate waypoint
        const midPoint = chosenWaypoint.clone().add(end).multiplyScalar(0.5);
        if (!this.checkCollision(midPoint)) {
          path.push(midPoint);
        }
      }
    }

    path.push(end.clone());
    return path;
  }

  private calculatePath(start: THREE.Vector3, target: THREE.Vector3): THREE.Vector3[] {
    return this.findPathAroundObstacle(start, target);
  }

  private createLaneSystem(): void {
    // Einfachere lane waypoints für bessere Minion-Bewegung
    this.laneWaypoints = {
      'top': [
        new THREE.Vector3(-40, 0.1, -40), // Blue spawn
        new THREE.Vector3(-20, 0.1, 40),  // Top lane mitte
        new THREE.Vector3(20, 0.1, 40),   // Top lane
        new THREE.Vector3(40, 0.1, 40)    // Red base area
      ],
      'mid': [
        new THREE.Vector3(-40, 0.1, -40), // Blue spawn
        new THREE.Vector3(-20, 0.1, -20), // Mid lane
        new THREE.Vector3(20, 0.1, 20),   // Mid lane
        new THREE.Vector3(40, 0.1, 40)    // Red base area
      ],
      'bot': [
        new THREE.Vector3(-40, 0.1, -40), // Blue spawn
        new THREE.Vector3(40, 0.1, -20),  // Bot lane mitte
        new THREE.Vector3(40, 0.1, 20),   // Bot lane
        new THREE.Vector3(40, 0.1, 40)    // Red base area
      ]
    };

    // Create visual lane markers
    this.createLaneVisuals();
  }

  private createLaneVisuals(): void {
    const pathColor = 0x8B4513; // Brown color for all lanes

    Object.keys(this.laneWaypoints).forEach(lane => {
      const waypoints = this.laneWaypoints[lane];

      for (let i = 0; i < waypoints.length - 1; i++) {
        const start = waypoints[i];
        const end = waypoints[i + 1];

        // Create brown path
        const direction = end.clone().sub(start);
        const distance = direction.length();
        const midPoint = start.clone().add(direction.multiplyScalar(0.5));

        // Wider brown path
        const geometry = new THREE.BoxGeometry(4, 0.1, distance);
        const material = new THREE.MeshLambertMaterial({ 
          color: pathColor,
          transparent: false
        });
        const pathLine = new THREE.Mesh(geometry, material);

        pathLine.position.copy(midPoint);
        pathLine.lookAt(end);
        pathLine.userData = { lane: lane, isLanePath: true, clickable: true };
        pathLine.receiveShadow = true;

        this.scene.add(pathLine);
        this.laneVisuals.push(pathLine);
      }
    });
  }

  private spawnMinions(): void {
    const now = Date.now();
    if (now - this.lastMinionSpawn < this.minionSpawnInterval) return;

    this.lastMinionSpawn = now;

    // Spawn minions for each lane and team
    const lanes = ['top', 'mid', 'bot'] as const;

    lanes.forEach(lane => {
      // Blue team minions (3 melee + 3 caster + 1 cannon every 3rd wave)
      this.createMinionWave('blue', lane);

      // Red team minions
      this.createMinionWave('red', lane);
    });
  }

  private createMinionWave(team: 'blue' | 'red', lane: 'top' | 'mid' | 'bot'): void {
    const teamColor = team === 'blue' ? 0x4a90e2 : 0xe24a4a;

    // Einfache Spawn-Punkte
    const spawnX = team === 'blue' ? -50 : 50;
    const spawnZ = team === 'blue' ? -50 : 50;
    const spawnPoint = new THREE.Vector3(spawnX, 0.1, spawnZ);

    const direction = team === 'blue' ? -1 : 1;

    // Formation: 3 Melee in front row, 3 Caster in back row
    // Front row - 3 Melee minions
    for (let i = 0; i < 3; i++) {
      const offsetX = (i - 1) * 2; // More spacing: -2, 0, 2
      const offsetZ = direction * 2; // Front row
      this.createMinion(team, lane, 'melee', spawnPoint, offsetX, offsetZ, teamColor);
    }

    // Back row - 3 Caster minions  
    for (let i = 0; i < 3; i++) {
      const offsetX = (i - 1) * 2; // More spacing: -2, 0, 2
      const offsetZ = direction * 5; // Back row further back
      this.createMinion(team, lane, 'caster', spawnPoint, offsetX, offsetZ, teamColor);
    }
  }

  private createMinion(
    team: 'blue' | 'red', 
    lane: 'top' | 'mid' | 'bot', 
    type: 'melee' | 'caster',
    spawnPoint: THREE.Vector3,
    offsetX: number,
    offsetZ: number,
    color: number
  ): void {
    // Create minion group
    const minionGroup = new THREE.Group();

    // Main body
    const bodyGeometry = new THREE.CapsuleGeometry(0.3, 1);
    const bodyMaterial = new THREE.MeshLambertMaterial({ color: color });
    const bodyMesh = new THREE.Mesh(bodyGeometry, bodyMaterial);
    bodyMesh.position.y = 0.5;
    bodyMesh.castShadow = true;
    minionGroup.add(bodyMesh);

    // Create equipment based on type
    if (type === 'melee') {
      // Sword
      const swordGeometry = new THREE.BoxGeometry(0.05, 1.2, 0.1);
      const swordMaterial = new THREE.MeshLambertMaterial({ color: 0xc0c0c0 });
      const sword = new THREE.Mesh(swordGeometry, swordMaterial);
      sword.position.set(0.4, 0.8, 0);
      sword.rotation.z = -Math.PI / 4;
      sword.castShadow = true;
      minionGroup.add(sword);

      // Shield
      const shieldGeometry = new THREE.CylinderGeometry(0.3, 0.3, 0.05);
      const shieldMaterial = new THREE.MeshLambertMaterial({ color: 0x8B4513 });
      const shield = new THREE.Mesh(shieldGeometry, shieldMaterial);
      shield.position.set(-0.4, 0.6, 0);
      shield.rotation.x = Math.PI / 2;
      shield.castShadow = true;
      minionGroup.add(shield);
    } else {
      // Magic Staff
      const staffGeometry = new THREE.CylinderGeometry(0.02, 0.02, 1.5);
      const staffMaterial = new THREE.MeshLambertMaterial({ color: 0x8B4513 });
      const staff = new THREE.Mesh(staffGeometry, staffMaterial);
      staff.position.set(0.3, 0.9, 0);
      staff.castShadow = true;
      minionGroup.add(staff);

      // Magic Orb on top of staff
      const orbGeometry = new THREE.SphereGeometry(0.1);
      const orbMaterial = new THREE.MeshLambertMaterial({ 
        color: team === 'blue' ? 0x00ffff : 0xff4500,
        emissive: team === 'blue' ? 0x004444 : 0x442200
      });
      const orb = new THREE.Mesh(orbGeometry, orbMaterial);
      orb.position.set(0.3, 1.6, 0);
      minionGroup.add(orb);
    }

    const position = spawnPoint.clone();
    position.x += offsetX;
    position.z += offsetZ;
    position.y = 0;

    minionGroup.position.copy(position);
    minionGroup.userData = { 
      team: team, 
      lane: lane, 
      type: type, 
      isMinion: true,
      collision: true 
    };

    this.scene.add(minionGroup);

    // Add to collision objects
    this.collisionObjects.push(minionGroup as any);

    // Add to minions array
    const minion = {
      mesh: minionGroup as any,
      team: team,
      lane: lane,
      health: type === 'melee' ? 100 : 80,
      maxHealth: type === 'melee' ? 100 : 80,
      damage: type === 'melee' ? 25 : 35,
      target: null,
      waypointIndex: team === 'blue' ? 1 : this.laneWaypoints[lane].length - 2,
      isMoving: true,
      lastAttackTime: 0,
      attackCooldown: 1500, // 1.5 seconds
      radius: 0.5 // Collision radius
    };

    this.minions.push(minion);
  }

  private updateMinions(deltaTime: number): void {
    const now = Date.now();

    this.minions.forEach((minion, index) => {
      if (minion.health <= 0) {
        // Remove dead minion from collision objects
        const collisionIndex = this.collisionObjects.indexOf(minion.mesh as any);
        if (collisionIndex !== -1) {
          this.collisionObjects.splice(collisionIndex, 1);
        }

        // Remove from scene
        this.scene.remove(minion.mesh);

        // Dispose geometry and materials
        if (minion.mesh instanceof THREE.Group) {
          minion.mesh.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.geometry?.dispose();
              if (Array.isArray(child.material)) {
                child.material.forEach(mat => mat.dispose());
              } else if (child.material) {
                child.material.dispose();
              }
            }
          });
        }

        this.minions.splice(index, 1);
        return;
      }

      // Find nearest enemy
      const nearestEnemy = this.findNearestEnemy(minion);

      if (nearestEnemy && minion.mesh.position.distanceTo(nearestEnemy.mesh.position) < 5) {
        // Attack enemy
        minion.target = nearestEnemy;
        minion.isMoving = false;

        if (now - minion.lastAttackTime > minion.attackCooldown) {
          nearestEnemy.health -= minion.damage;
          minion.lastAttackTime = now;
        }
      } else {
        // Move along lane
        minion.target = null;
        minion.isMoving = true;
        this.moveMinion(minion, deltaTime);
      }
    });
  }

  private findNearestEnemy(minion: any): any | null {
    let nearest = null;
    let nearestDistance = Infinity;

    this.minions.forEach(otherMinion => {
      if (otherMinion.team !== minion.team && otherMinion.health > 0) {
        const distance = minion.mesh.position.distanceTo(otherMinion.mesh.position);
        if (distance < nearestDistance) {
          nearest = otherMinion;
          nearestDistance = distance;
        }
      }
    });

    return nearest;
  }

  private checkMinionCollision(minion: any, newPosition: THREE.Vector3): boolean {
    // Check collision with other minions
    for (const otherMinion of this.minions) {
      if (otherMinion === minion || otherMinion.health <= 0) continue;

      const distance = newPosition.distanceTo(otherMinion.mesh.position);
      const combinedRadius = minion.radius + otherMinion.radius;

      if (distance < combinedRadius) {
        return true;
      }
    }

    // Check collision with structures (nur Nexus)
    for (const obj of this.collisionObjects) {
      if (obj.userData.isMinion) continue; // Skip other minions (already checked above)

      const distance = newPosition.distanceTo(obj.position);
      const collisionRadius = 5; // Nexus collision radius

      if (distance < collisionRadius + minion.radius) {
        return true;
      }
    }

    return false;
  }

  private moveMinion(minion: any, deltaTime: number): void {
    if (!minion.isMoving) return;

    const waypoints = this.laneWaypoints[minion.lane];
    let targetWaypoint: THREE.Vector3;

    if (minion.team === 'blue') {
      if (minion.waypointIndex >= waypoints.length) {
        // Reached end, stop moving
        minion.isMoving = false;
        return;
      }
      targetWaypoint = waypoints[minion.waypointIndex];
    } else {
      if (minion.waypointIndex < 0) {
        // Reached end, stop moving
        minion.isMoving = false;
        return;
      }
      targetWaypoint = waypoints[minion.waypointIndex];
    }

    const direction = targetWaypoint.clone().sub(minion.mesh.position);
    const distance = direction.length();

    if (distance < 2) {
      // Reached waypoint, move to next
      if (minion.team === 'blue') {
        minion.waypointIndex++;
      } else {
        minion.waypointIndex--;
      }
      return;
    }

    // Move towards waypoint
    direction.normalize();
    const moveDistance = 8 * deltaTime; // Faster minion speed
    const newPosition = minion.mesh.position.clone().add(direction.multiplyScalar(moveDistance));

    // Simple collision check - only against other minions close by
    let canMove = true;
    for (const otherMinion of this.minions) {
      if (otherMinion === minion || otherMinion.health <= 0) continue;

      const distance = newPosition.distanceTo(otherMinion.mesh.position);
      if (distance < 1.5) { // Reduced collision radius
        canMove = false;
        break;
      }
    }

    if (canMove) {
      minion.mesh.position.copy(newPosition);

      // Rotate to face movement direction
      const angle = Math.atan2(direction.x, direction.z);
      minion.mesh.rotation.y = angle;
    }
  }

  private setupLighting(): void {
    // Ambient Light
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
    this.scene.add(ambientLight);

    // Directional Light
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1.2);
    directionalLight.position.set(10, 30, 5);
    directionalLight.castShadow = true;
    directionalLight.shadow.mapSize.width = 2048;
    directionalLight.shadow.mapSize.height = 2048;
    const shadowCamera = directionalLight.shadow.camera as THREE.OrthographicCamera;
    shadowCamera.near = 0.5;
    shadowCamera.far = 100;
    shadowCamera.left = -75;
    shadowCamera.right = 75;
    shadowCamera.top = 75;
    shadowCamera.bottom = -75;
    this.scene.add(directionalLight);

    // Additional ambient light for better visibility
    const ambientLight2 = new THREE.AmbientLight(0xffffff, 0.3);
    this.scene.add(ambientLight2);
  }

  private createMap(): void {
    // Summoner's Rift Hauptkarte - viel größer!
    const mapSize = 150;
    const mapGeometry = new THREE.BoxGeometry(mapSize, 0.5, mapSize);
    const mapMaterial = new THREE.MeshLambertMaterial({ color: 0x2d5a2d });
    const map = new THREE.Mesh(mapGeometry, mapMaterial);
    map.receiveShadow = true;
    map.userData = { clickable: true };
    this.scene.add(map);

    // Alle visuellen Elemente hinzufügen
    this.createBases();
    this.createLanes();
    this.createRiver();
    this.createJungle();
    this.createNexus();
    this.createLaneSystem();
  }

  private createBases(): void {
    // Blaue Basis (unten links)
    const blueBaseGeometry = new THREE.BoxGeometry(15, 0.2, 15);
    const blueBaseMaterial = new THREE.MeshLambertMaterial({ color: 0x4a90e2 });
    const blueBase = new THREE.Mesh(blueBaseGeometry, blueBaseMaterial);
    blueBase.position.set(-60, 0.1, -60);
    blueBase.receiveShadow = true;
    blueBase.userData = { clickable: true };
    this.scene.add(blueBase);

    // Rote Basis (oben rechts)
    const redBaseGeometry = new THREE.BoxGeometry(15, 0.2, 15);
    const redBaseMaterial = new THREE.MeshLambertMaterial({ color: 0xe24a4a });
    const redBase = new THREE.Mesh(redBaseGeometry, redBaseMaterial);
    redBase.position.set(60, 0.1, 60);
    redBase.receiveShadow = true;
    redBase.userData = { clickable: true };
    this.scene.add(redBase);
  }

  private createLanes(): void {
    const laneWidth = 6;
    const laneHeight = 0.15;
    const laneMaterial = new THREE.MeshLambertMaterial({ color: 0x8fbc8f });

    // Top Lane (oben, horizontal)
    for (let i = 0; i < 10; i++) {
      const topLaneGeometry = new THREE.BoxGeometry(12, laneHeight, laneWidth);
      const topLane = new THREE.Mesh(topLaneGeometry, laneMaterial);
      topLane.position.set(-50 + i * 10, 0.08, 50);
      topLane.receiveShadow = true;
      topLane.userData = { clickable: true };
      this.scene.add(topLane);
    }

    // Mid Lane (diagonal)
    for (let i = 0; i < 15; i++) {
      const midLaneGeometry = new THREE.BoxGeometry(8, laneHeight, 8);
      const midLane = new THREE.Mesh(midLaneGeometry, laneMaterial);
      midLane.position.set(-60 + i * 8, 0.08, -60 + i * 8);
      midLane.rotation.y = Math.PI / 4;
      midLane.receiveShadow = true;
      midLane.userData = { clickable: true };
      this.scene.add(midLane);
    }

    // Bot Lane (rechts, vertikal)
    for (let i = 0; i < 10; i++) {
      const botLaneGeometry = new THREE.BoxGeometry(laneWidth, laneHeight, 12);
      const botLane = new THREE.Mesh(botLaneGeometry, laneMaterial);
      botLane.position.set(50, 0.08, -50 + i * 10);
      botLane.receiveShadow = true;
      botLane.userData = { clickable: true };
      this.scene.add(botLane);
    }
  }

  private createRiver(): void {
    // Haupt-Fluss (diagonal)
    const riverMaterial = new THREE.MeshLambertMaterial({ color: 0x4682b4 });

    for (let i = 0; i < 12; i++) {
      const riverGeometry = new THREE.BoxGeometry(8, 0.05, 8);
      const river = new THREE.Mesh(riverGeometry, riverMaterial);
      river.position.set(-40 + i * 7, 0.02, -40 + i * 7);
      river.rotation.y = Math.PI / 4;
      river.receiveShadow = true;
      river.userData = { clickable: true };
      this.scene.add(river);
    }

    // Baron Grube
    const baronPitGeometry = new THREE.CylinderGeometry(8, 10, 1);
    const baronPit = new THREE.Mesh(baronPitGeometry, riverMaterial);
    baronPit.position.set(15, -0.3, 35);
    baronPit.receiveShadow = true;
    baronPit.userData = { clickable: true };
    this.scene.add(baronPit);

    // Dragon Grube
    const dragonPitGeometry = new THREE.CylinderGeometry(8, 10, 1);
    const dragonPit = new THREE.Mesh(dragonPitGeometry, riverMaterial);
    dragonPit.position.set(-15, -0.3, -35);
    dragonPit.receiveShadow = true;
    dragonPit.userData = { clickable: true };
    this.scene.add(dragonPit);
  }

  private createJungle(): void {
    const jungleMaterial = new THREE.MeshLambertMaterial({ color: 0x1a4d1a });

    // Große Jungle-Bereiche
    const jungleAreas = [
      // Blaue Seite Jungle
      { x: -35, z: -35, size: 15 },
      { x: -35, z: 20, size: 12 },
      { x: 20, z: -35, size: 12 },

      // Rote Seite Jungle
      { x: 35, z: 35, size: 15 },
      { x: 35, z: -20, size: 12 },
      { x: -20, z: 35, size: 12 }
    ];

    jungleAreas.forEach(area => {
      const jungleGeometry = new THREE.CylinderGeometry(area.size, area.size, 0.2);
      const jungle = new THREE.Mesh(jungleGeometry, jungleMaterial);
      jungle.position.set(area.x, 0.05, area.z);
      jungle.receiveShadow = true;
      jungle.userData = { clickable: true };
      this.scene.add(jungle);
    });
  }

  private createJungleCamps(): void {
    const campMaterial = new THREE.MeshLambertMaterial({ color: 0x8B4513 });

    // Jungle Camp Positionen (wie in LoL)
    const campPositions = [
      // Blaue Seite
      { x: -45, z: -20, name: 'Blue Buff' },
      { x: -35, z: -45, name: 'Gromp' },
      { x: -25, z: -25, name: 'Wolves' },
      { x: -15, z: -45, name: 'Raptors' },
      { x: -45, z: 10, name: 'Red Buff' },
      { x: -35, z: 25, name: 'Krugs' },

      // Rote Seite
      { x: 45, z: 20, name: 'Red Buff' },
      { x: 35, z: 45, name: 'Gromp' },
      { x: 25, z: 25, name: 'Wolves' },
      { x: 15, z: 45, name: 'Raptors' },
      { x: 45, z: -10, name: 'Blue Buff' },
      { x: 35, z: -25, name: 'Krugs' },

      // Neutrale Camps
      { x: 0, z: 15, name: 'Scuttle' },
      { x: 0, z: -15, name: 'Scuttle' }
    ];

    campPositions.forEach(camp => {
      const campGeometry = new THREE.CylinderGeometry(2, 3, 1.5);
      const campMesh = new THREE.Mesh(campGeometry, campMaterial);
      campMesh.position.set(camp.x, 0.75, camp.z);
      campMesh.castShadow = true;
      campMesh.userData = { name: camp.name, collision: true };
      this.scene.add(campMesh);
      this.collisionObjects.push(campMesh);
    });
  }

  private createWalls(): void {
    const wallMaterial = new THREE.MeshLambertMaterial({ color: 0x654321 });

    // Jungle-Wände für authentisches LoL-Gefühl
    const wallPositions = [
      // Basis-Wände
      { x: -65, z: -50, w: 2, h: 3, d: 20 },
      { x: -50, z: -65, w: 20, h: 3, d: 2 },
      { x: 65, z: 50, w: 2, h: 3, d: 20 },
      { x: 50, z: 65, w: 20, h: 3, d: 2 },

      // Jungle-Eingänge
      { x: -30, z: 0, w: 5, h: 2, d: 2 },
      { x: 30, z: 0, w: 5, h: 2, d: 2 },
      { x: 0, z: -30, w: 2, h: 2, d: 5 },
      { x: 0, z: 30, w: 2, h: 2, d: 5 }
    ];

    wallPositions.forEach(wall => {
      const wallGeometry = new THREE.BoxGeometry(wall.w, wall.h, wall.d);
      const wallMesh = new THREE.Mesh(wallGeometry, wallMaterial);
      wallMesh.position.set(wall.x, wall.h / 2, wall.z);
      wallMesh.castShadow = true;
      wallMesh.receiveShadow = true;
      wallMesh.userData = { collision: true };
      this.scene.add(wallMesh);
      this.collisionObjects.push(wallMesh);

      // Wand-Bounding Box für Kollision hinzufügen
      this.wallBounds.push({
        min: new THREE.Vector3(wall.x - wall.w/2, 0, wall.z - wall.d/2),
        max: new THREE.Vector3(wall.x + wall.w/2, wall.h, wall.z + wall.d/2)
      });
    });
  }

  private createStructures(): void {
    // Baron
    const baronGeometry = new THREE.ConeGeometry(3, 6);
    const baronMaterial = new THREE.MeshLambertMaterial({ color: 0x800080 });
    const baron = new THREE.Mesh(baronGeometry, baronMaterial);
    baron.position.set(15, 3, 35);
    baron.castShadow = true;
    this.scene.add(baron);

    // Dragon
    const dragonGeometry = new THREE.ConeGeometry(2.5, 5);
    const dragonMaterial = new THREE.MeshLambertMaterial({ color: 0xFF4500 });
    const dragon = new THREE.Mesh(dragonGeometry, dragonMaterial);
    dragon.position.set(-15, 2.5, -35);
    dragon.castShadow = true;
    this.scene.add(dragon);
  }

  private createBases(): void {
    // Blaue Basis (unten links)
    const blueBaseGeometry = new THREE.BoxGeometry(15, 0.3, 15);
    const blueBaseMaterial = new THREE.MeshLambertMaterial({ color: 0x4a90e2 });
    const blueBase = new THREE.Mesh(blueBaseGeometry, blueBaseMaterial);
    blueBase.position.set(-60, 0.15, -60);
    blueBase.receiveShadow = true;
    blueBase.userData = { clickable: true };
    this.scene.add(blueBase);

    // Rote Basis (oben rechts)
    const redBaseGeometry = new THREE.BoxGeometry(15, 0.3, 15);
    const redBaseMaterial = new THREE.MeshLambertMaterial({ color: 0xe24a4a });
    const redBase = new THREE.Mesh(redBaseGeometry, redBaseMaterial);
    redBase.position.set(60, 0.15, 60);
    redBase.receiveShadow = true;
    redBase.userData = { clickable: true };
    this.scene.add(redBase);
  }

  private createLanes(): void {
    const laneWidth = 8;
    const laneHeight = 0.2;
    const laneMaterial = new THREE.MeshLambertMaterial({ color: 0x8fbc8f });

    // Top Lane (oben, horizontal)
    for (let i = 0; i < 12; i++) {
      const topLaneGeometry = new THREE.BoxGeometry(12, laneHeight, laneWidth);
      const topLane = new THREE.Mesh(topLaneGeometry, laneMaterial);
      topLane.position.set(-60 + i * 10, 0.1, 40);
      topLane.receiveShadow = true;
      topLane.userData = { clickable: true };
      this.scene.add(topLane);
    }

    // Mid Lane (diagonal)
    for (let i = 0; i < 18; i++) {
      const midLaneGeometry = new THREE.BoxGeometry(8, laneHeight, 8);
      const midLane = new THREE.Mesh(midLaneGeometry, laneMaterial);
      midLane.position.set(-70 + i * 7.5, 0.1, -70 + i * 7.5);
      midLane.rotation.y = Math.PI / 4;
      midLane.receiveShadow = true;
      midLane.userData = { clickable: true };
      this.scene.add(midLane);
    }

    // Bot Lane (rechts, vertikal)
    for (let i = 0; i < 12; i++) {
      const botLaneGeometry = new THREE.BoxGeometry(laneWidth, laneHeight, 12);
      const botLane = new THREE.Mesh(botLaneGeometry, laneMaterial);
      botLane.position.set(40, 0.1, -60 + i * 10);
      botLane.receiveShadow = true;
      botLane.userData = { clickable: true };
      this.scene.add(botLane);
    }
  }

  private createRiver(): void {
    // Haupt-Fluss (diagonal)
    const riverMaterial = new THREE.MeshLambertMaterial({ color: 0x4682b4 });

    for (let i = 0; i < 15; i++) {
      const riverGeometry = new THREE.BoxGeometry(10, 0.1, 10);
      const river = new THREE.Mesh(riverGeometry, riverMaterial);
      river.position.set(-50 + i * 7, 0.05, -50 + i * 7);
      river.rotation.y = Math.PI / 4;
      river.receiveShadow = true;
      river.userData = { clickable: true };
      this.scene.add(river);
    }

    // Baron Grube
    const baronPitGeometry = new THREE.CylinderGeometry(8, 10, 0.5);
    const baronPit = new THREE.Mesh(baronPitGeometry, riverMaterial);
    baronPit.position.set(20, 0, 35);
    baronPit.receiveShadow = true;
    baronPit.userData = { clickable: true };
    this.scene.add(baronPit);

    // Dragon Grube
    const dragonPitGeometry = new THREE.CylinderGeometry(8, 10, 0.5);
    const dragonPit = new THREE.Mesh(dragonPitGeometry, riverMaterial);
    dragonPit.position.set(-20, 0, -35);
    dragonPit.receiveShadow = true;
    dragonPit.userData = { clickable: true };
    this.scene.add(dragonPit);
  }

  private createJungle(): void {
    const jungleMaterial = new THREE.MeshLambertMaterial({ color: 0x1a4d1a });

    // Große Jungle-Bereiche (nur visuell)
    const jungleAreas = [
      // Blaue Seite Jungle
      { x: -35, z: -35, size: 15 },
      { x: -35, z: 20, size: 12 },
      { x: 20, z: -35, size: 12 },

      // Rote Seite Jungle
      { x: 35, z: 35, size: 15 },
      { x: 35, z: -20, size: 12 },
      { x: -20, z: 35, size: 12 }
    ];

    jungleAreas.forEach(area => {
      const jungleGeometry = new THREE.CylinderGeometry(area.size, area.size, 0.3);
      const jungle = new THREE.Mesh(jungleGeometry, jungleMaterial);
      jungle.position.set(area.x, 0.15, area.z);
      jungle.receiveShadow = true;
      jungle.userData = { clickable: true };
      this.scene.add(jungle);
    });
  }

  private createNexus(): void {
    const blueMaterial = new THREE.MeshLambertMaterial({ color: 0x4a90e2 });
    const redMaterial = new THREE.MeshLambertMaterial({ color: 0xe24a4a });

    // Nur Nexus erstellen - keine Türme
    const nexusGeometry = new THREE.ConeGeometry(4, 8);

    const blueNexus = new THREE.Mesh(nexusGeometry, blueMaterial);
    blueNexus.position.set(-60, 4, -60);
    blueNexus.castShadow = true;
    blueNexus.userData = { collision: true, team: 'blue', structure: 'nexus' };
    this.scene.add(blueNexus);
    this.collisionObjects.push(blueNexus);

    const redNexus = new THREE.Mesh(nexusGeometry, redMaterial);
    redNexus.position.set(60, 4, 60);
    redNexus.castShadow = true;
    redNexus.userData = { collision: true, team: 'red', structure: 'nexus' };
    this.scene.add(redNexus);
    this.collisionObjects.push(redNexus);
  }


  private createChampion(): void {
    // Champion Körper
    const championGeometry = new THREE.CapsuleGeometry(0.5, 1.5);
    const championMaterial = new THREE.MeshLambertMaterial({ color: 0x3498db });
    this.champion = new THREE.Mesh(championGeometry, championMaterial);
    this.champion.position.copy(this.championPosition);
    this.champion.castShadow = true;
    this.scene.add(this.champion);

    // Auswahl-Kreis
    const selectionGeometry = new THREE.RingGeometry(1.2, 1.5, 32);
    const selectionMaterial = new THREE.MeshBasicMaterial({ 
      color: 0x00ff00, 
      transparent: true, 
      opacity: 0.3 
    });
    const selectionRing = new THREE.Mesh(selectionGeometry, selectionMaterial);
    selectionRing.rotation.x = -Math.PI / 2;
    selectionRing.position.set(this.championPosition.x, 0.01, this.championPosition.z);
    selectionRing.name = 'selectionRing';
    this.scene.add(selectionRing);
  }

  private setupEventListeners(): void {
    this.canvas.addEventListener('click', this.onLeftClick);
    this.canvas.addEventListener('contextmenu', this.onRightClick);
    this.canvas.addEventListener('mousemove', this.onMouseMove);
    this.canvas.addEventListener('wheel', this.onMouseWheel);
    this.canvas.addEventListener('mouseenter', this.onMouseEnter);
    this.canvas.addEventListener('mouseleave', this.onMouseLeave);

    // Keyboard events for camera lock
    document.addEventListener('keydown', this.onKeyDown);
  }

  private onLeftClick = (event: MouseEvent): void => {
    // Linksklick für zukünftige Aktionen (Angriff, Fähigkeiten, etc.)
    console.log('Linksklick für zukünftige Aktionen');
  }

  private onRightClick = (event: MouseEvent): void => {
    // Prevent context menu
    event.preventDefault();

    const rect = this.canvas.getBoundingClientRect();
    this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.mouse, this.camera);
    const intersects = this.raycaster.intersectObjects(this.scene.children, true);

    for (const intersect of intersects) {
      if (intersect.object.userData.clickable) {
        const targetPoint = intersect.point.clone();
        targetPoint.y = 0.75; // Champion Höhe

        // Find valid position considering collisions
        const validTarget = this.findValidPosition(targetPoint, this.championPosition);

        // Calculate path with pathfinding
        this.pathWaypoints = this.calculatePath(this.championPosition, validTarget);
        this.currentWaypointIndex = 0;

        if (this.pathWaypoints.length > 0) {
          this.championTarget = this.pathWaypoints[0];
          this.isMoving = true;
          this.showMoveIndicator(validTarget);
        }
        break;
      }
    }
  }

  private onMouseMove = (event: MouseEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    this.mousePosition.x = event.clientX - rect.left;
    this.mousePosition.y = event.clientY - rect.top;
  }

  private onMouseEnter = (): void => {
    // Mouse ist über dem Canvas
  }

  private onMouseLeave = (): void => {
    // Reset mouse position when leaving canvas
    this.mousePosition.x = -1;
    this.mousePosition.y = -1;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const now = Date.now();

    if (event.code === 'KeyZ' && now - this.lastZKeyPress > this.zKeyDebounce) {
      this.lastZKeyPress = now;
      this.toggleCameraLock();
    }
  }

  private toggleCameraLock(): void {
    this.cameraLocked = !this.cameraLocked;

    if (this.cameraLocked) {
      // Lock camera to champion
      this.cameraScrollPosition.set(this.championPosition.x, 0, this.championPosition.z);
      console.log('Camera locked to champion');
    } else {
      console.log('Camera unlocked');
    }
  }

  private onMouseWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const zoomSpeed = 1;

    // Zoom-Level anpassen (Höhe wird automatisch in updateCameraPosition berechnet)
    this.cameraZoomDistance = Math.max(10, Math.min(80, this.cameraZoomDistance + event.deltaY * zoomSpeed));

    // Kamera-Position mit neuem Zoom aktualisieren
    this.updateCameraPosition();
  }

  private showMoveIndicator(position: THREE.Vector3): void {
    // Remove existing indicators
    const existingIndicator = this.scene.getObjectByName('moveIndicator');
    if (existingIndicator) {
      this.scene.remove(existingIndicator);

      // Type guard for Mesh
      if (existingIndicator instanceof THREE.Mesh) {
        existingIndicator.geometry?.dispose();
        if (Array.isArray(existingIndicator.material)) {
          existingIndicator.material.forEach(mat => mat.dispose());
        } else if (existingIndicator.material) {
          existingIndicator.material.dispose();
        }
      }
    }

    // Remove existing waypoint indicators
    for (let i = 0; i < 10; i++) {
      const waypointIndicator = this.scene.getObjectByName(`waypoint_${i}`);
      if (waypointIndicator) {
        this.scene.remove(waypointIndicator);
        if (waypointIndicator instanceof THREE.Mesh) {
          waypointIndicator.geometry?.dispose();
          if (Array.isArray(waypointIndicator.material)) {
            waypointIndicator.material.forEach(mat => mat.dispose());
          } else if (waypointIndicator.material) {
            waypointIndicator.material.dispose();
          }
        }
      }
    }

    // Create target indicator
    const indicatorGeometry = new THREE.RingGeometry(0.3, 0.5, 16);
    const indicatorMaterial = new THREE.MeshBasicMaterial({ 
      color: 0xffffff, 
      transparent: true, 
      opacity: 0.8 
    });
    const indicator = new THREE.Mesh(indicatorGeometry, indicatorMaterial);
    indicator.rotation.x = -Math.PI / 2;
    indicator.position.set(position.x, 0.01, position.z);
    indicator.name = 'moveIndicator';
    this.scene.add(indicator);

    // Waypoint visualization entfernt - keine grünen Indikatoren mehr

    // Remove indicators after 3 seconds
    setTimeout(() => {
      this.scene.remove(indicator);
      indicatorGeometry.dispose();
      indicatorMaterial.dispose();

      // Remove waypoint indicators
      for (let i = 0; i < 10; i++) {
        const waypointIndicator = this.scene.getObjectByName(`waypoint_${i}`);
        if (waypointIndicator) {
          this.scene.remove(waypointIndicator);
          if (waypointIndicator instanceof THREE.Mesh) {
            waypointIndicator.geometry?.dispose();
            if (Array.isArray(waypointIndicator.material)) {
              waypointIndicator.material.forEach(mat => mat.dispose());
            } else if (waypointIndicator.material) {
              waypointIndicator.material.dispose();
            }
          }
        }
      }
    }, 3000);
  }

  private updateCamera(deltaTime: number): void {
    if (this.cameraLocked && this.champion) {
      // Camera locked to champion
      this.cameraScrollPosition.set(this.championPosition.x, 0, this.championPosition.z);
      this.updateCameraPosition();
      return;
    }

    // Normal edge scrolling when not locked
    if (this.mousePosition.x < 0 || this.mousePosition.y < 0) return;

    const canvasWidth = this.canvas.clientWidth;
    const canvasHeight = this.canvas.clientHeight;

    let moveX = 0;
    let moveZ = 0;

    // Edge scrolling - links/rechts
    if (this.mousePosition.x < this.edgeScrollZone) {
      moveX = -this.edgeScrollSpeed;
    } else if (this.mousePosition.x > canvasWidth - this.edgeScrollZone) {
      moveX = this.edgeScrollSpeed;
    }

    // Edge scrolling - oben/unten
    if (this.mousePosition.y < this.edgeScrollZone) {
      moveZ = -this.edgeScrollSpeed;
    } else if (this.mousePosition.y > canvasHeight - this.edgeScrollZone) {
      moveZ = this.edgeScrollSpeed;
    }

    if (moveX !== 0 || moveZ !== 0) {
      // Kamera-Grenzen für die große LoL-Map
      const mapBounds = { x: 70, z: 70 };

      this.cameraScrollPosition.x = Math.max(
        -mapBounds.x, 
        Math.min(mapBounds.x, this.cameraScrollPosition.x + moveX)
      );

      this.cameraScrollPosition.z = Math.max(
        -mapBounds.z, 
        Math.min(mapBounds.z, this.cameraScrollPosition.z + moveZ)
      );

      // Kamera-Position mit aktuellem Zoom-Level aktualisieren
      this.updateCameraPosition();
    }
  }

  private updateChampion(deltaTime: number): void {
    if (!this.champion || !this.isMoving || !this.championTarget) return;

    const direction = this.championTarget.clone().sub(this.championPosition);
    const distance = direction.length();

    // Check if we reached the current waypoint
    if (distance < 0.2) {
      // Move to next waypoint
      this.currentWaypointIndex++;

      if (this.currentWaypointIndex >= this.pathWaypoints.length) {
        // Reached final destination
        this.isMoving = false;
        this.championTarget = null;
        this.pathWaypoints = [];
        this.currentWaypointIndex = 0;
        return;
      } else {
        // Set next waypoint as target
        this.championTarget = this.pathWaypoints[this.currentWaypointIndex];
        return; // Skip this frame to recalculate direction
      }
    }

    direction.normalize();
    const moveDistance = this.moveSpeed * deltaTime;

    // Calculate new position
    const newPosition = this.championPosition.clone();
    newPosition.add(direction.multiplyScalar(moveDistance));

    // Check for collision before moving
    if (!this.checkCollision(newPosition)) {
      this.championPosition.copy(newPosition);
      this.champion.position.copy(this.championPosition);
    } else {
      // If we hit an obstacle, recalculate path
      const finalTarget = this.pathWaypoints[this.pathWaypoints.length - 1];
      this.pathWaypoints = this.calculatePath(this.championPosition, finalTarget);
      this.currentWaypointIndex = 0;

      if (this.pathWaypoints.length > 0) {
        this.championTarget = this.pathWaypoints[0];
      } else {
        this.isMoving = false;
        this.championTarget = null;
      }
      return;
    }

    // Update selection ring position
    const selectionRing = this.scene.getObjectByName('selectionRing');
    if (selectionRing instanceof THREE.Mesh) {
      selectionRing.position.set(this.championPosition.x, 0.01, this.championPosition.z);
    }

    // Rotation zur Bewegungsrichtung
    if (direction.length() > 0) {
      const angle = Math.atan2(direction.x, direction.z);
      this.champion.rotation.y = angle;
    }
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);

    const deltaTime = 0.016; // ~60fps
    this.updateCamera(deltaTime);
    this.updateChampion(deltaTime);
    this.updateMinions(deltaTime);
    this.spawnMinions();

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    // Stop resize observer
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }

    // Remove event listeners
    this.canvas.removeEventListener('click', this.onLeftClick.bind(this));
    this.canvas.removeEventListener('contextmenu', this.onRightClick.bind(this));

    // Clean up minions
    this.minions.forEach(minion => {
      this.scene.remove(minion.mesh);
      if (minion.mesh instanceof THREE.Group) {
        minion.mesh.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.geometry?.dispose();
            if (Array.isArray(child.material)) {
              child.material.forEach(mat => mat.dispose());
            } else if (child.material) {
              child.material.dispose();
            }
          }
        });
      } else {
        minion.mesh.geometry?.dispose();
        if (Array.isArray(minion.mesh.material)) {
          minion.mesh.material.forEach(mat => mat.dispose());
        } else if (minion.mesh.material) {
          minion.mesh.material.dispose();
        }
      }
    });
    this.minions = [];

    // Clean up lane visuals
    this.laneVisuals.forEach(visual => {
      this.scene.remove(visual);
      visual.geometry?.dispose();
      if (Array.isArray(visual.material)) {
        visual.material.forEach(mat => mat.dispose());
      } else if (visual.material) {
        visual.material.dispose();
      }
    });
    this.laneVisuals = [];

    // Dispose of Three.js objects
    this.scene.traverse((object: THREE.Object3D) => {
      if (object instanceof THREE.Mesh) {
        object.geometry?.dispose();
        if (Array.isArray(object.material)) {
          object.material.forEach(material => material.dispose());
        } else if (object.material) {
          object.material.dispose();
        }
      }
    });

    this.scene.clear();
    this.renderer.dispose();
  }
}
