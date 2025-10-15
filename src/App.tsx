import {GameCanvas} from './components/GameCanvas';
import {GameUI} from './components/GameUI';
import './App.css';

function App() {
  return (
    <div className="app">
      <GameCanvas />
      <GameUI />
    </div>
  );
}

export default App;

