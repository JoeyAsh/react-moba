import {useState} from 'react';

export function GameUI() {
  const [health, setHealth] = useState(100);
  const [maxHealth] = useState(100);
  const [mana, setMana] = useState(80);
  const [maxMana] = useState(100);
  const [level, setLevel] = useState(1);
  const [experience, setExperience] = useState(45);
  const [maxExperience] = useState(100);

  return (
    <div className="game-ui">
      {/* Minimap */}
      <div className="minimap">
        <div style={{
          width: '100%',
          height: '100%',
          background: 'linear-gradient(45deg, #2d5a2d 25%, #1a4d1a 25%, #1a4d1a 50%, #2d5a2d 50%, #2d5a2d 75%, #1a4d1a 75%)',
          backgroundSize: '20px 20px',
          position: 'relative'
        }}>
          {/* Spieler-Punkt auf Minimap */}
          <div style={{
            position: 'absolute',
            bottom: '20px',
            left: '50%',
            width: '6px',
            height: '6px',
            background: '#00ff00',
            borderRadius: '50%',
            transform: 'translateX(-50%)'
          }} />
        </div>
      </div>

      {/* HUD */}
      <div className="hud">
        {/* Champion Stats */}
        <div className="champion-stats">
          <div style={{ fontSize: '18px', marginBottom: '10px', color: '#c8aa6e' }}>
            Level {level}
          </div>

          <div className="health-bar">
            <div 
              className="health-fill" 
              style={{ width: `${(health / maxHealth) * 100}%` }}
            />
            <div style={{
              position: 'absolute',
              top: '2px',
              left: '5px',
              fontSize: '12px',
              color: 'white'
            }}>
              {health} / {maxHealth}
            </div>
          </div>

          <div className="mana-bar">
            <div 
              className="mana-fill" 
              style={{ width: `${(mana / maxMana) * 100}%` }}
            />
            <div style={{
              position: 'absolute',
              top: '2px',
              left: '5px',
              fontSize: '12px',
              color: 'white'
            }}>
              {mana} / {maxMana}
            </div>
          </div>

          {/* Experience Bar */}
          <div className="health-bar" style={{ height: '8px', marginTop: '5px' }}>
            <div style={{
              height: '100%',
              background: 'linear-gradient(to right, #f39c12, #f1c40f)',
              width: `${(experience / maxExperience) * 100}%`,
              transition: 'width 0.3s ease'
            }} />
          </div>
        </div>

        {/* Fähigkeiten */}
        <div className="abilities">
          <div className="ability">Q</div>
          <div className="ability">W</div>
          <div className="ability">E</div>
          <div className="ability">R</div>
        </div>

        {/* Items */}
        <div className="items">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="item-slot" />
          ))}
        </div>
      </div>

      {/* Spiel-Stats oben */}
      <div className="game-stats-top">
        00:00 | Gold: 500
      </div>
    </div>
  );
}
