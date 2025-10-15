import {useEffect, useRef} from 'react';
import {GameEngine} from '../engine/GameEngine';

export function GameCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameEngineRef = useRef<GameEngine | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;

    // Game Engine initialisieren
    gameEngineRef.current = new GameEngine(canvasRef.current);
    gameEngineRef.current.init();

    // Cleanup beim Unmount
    return () => {
      if (gameEngineRef.current) {
        gameEngineRef.current.dispose();
      }
    };
  }, []);

  return (
    <div className="game-container">
      <canvas
        ref={canvasRef}
        style={{
          width: '100vw',
          height: '100vh',
          display: 'block',
          cursor: 'default',
          position: 'fixed',
          top: 0,
          left: 0
        }}
      />
    </div>
  );
}
