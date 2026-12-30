import { useState, useCallback } from 'react';
import type { Screen, GameConfig } from './types';
import { useGameState } from './hooks/useGameState';
import { TitleScreen } from './components/TitleScreen';
import { LobbyScreen } from './components/LobbyScreen';
import { GameScreen } from './components/GameScreen';
import { ResultScreen } from './components/ResultScreen';
import { GuideScreen } from './components/GuideScreen';
import { MusicContext, useMusic } from './components/MusicButton';
import { selectTrack } from './audio/music';
import { playerOutcome } from './game/outcome';
import './App.css';

export default function App() {
  const [screen, setScreen] = useState<Screen>('title');
  const [resumeError, setResumeError] = useState(false);
  const game = useGameState();
  const { gameState, winner, phase } = game.state;
  const human = gameState?.getHuman();
  const outcome = winner && human
    ? playerOutcome(human, gameState.getEffectiveRole(human.id), winner, gameState.loversIds)
    : { won: false, condition: undefined };
  const music = useMusic(selectTrack(screen, phase, outcome.won));

  const handleStartGame = useCallback((config: GameConfig) => {
    if (game.savedGame && !window.confirm('新しい村を始めると、保存中の対戦は上書きされます。始めますか？')) return;
    setResumeError(false);
    game.initGame(config);
    setScreen('game');
  }, [game]);

  const handleGameEnd = useCallback(() => {
    setScreen('result');
  }, []);

  const handleRestart = useCallback(() => {
    game.reset();
    setScreen('lobby');
  }, [game]);

  const handleBackToTitle = useCallback(() => {
    game.reset();
    setScreen('title');
  }, [game]);

  const handlePause = () => {
    if (game.pauseGame()) setScreen('title');
    else if (gameState?.saveConflict) {
      window.alert('別のタブで保存データが変わったため、この対戦は保存できません。このまま遊べます。');
    } else {
      window.alert('保存できませんでした。ブラウザの保存設定や空き容量を確認してください。対戦は続けられます。');
    }
  };

  return (
    <div className="app">
      <MusicContext.Provider value={music}>
        {screen === 'title' && (
          <TitleScreen
            onStart={() => { music.start(); setScreen('lobby'); }}
            onGuide={() => { music.start(); setScreen('guide'); }}
            savedGame={game.savedGame}
            onResume={() => {
            if (game.savedGame && game.resumeGame()) {
                music.start(selectTrack('game', game.savedGame.phase, false));
                setScreen('game');
            } else setResumeError(true);
            }}
            resumeError={resumeError}
          />
        )}
        {screen === 'lobby' && (
          <LobbyScreen onStartGame={handleStartGame} onBack={() => setScreen('title')} />
        )}
        {screen === 'game' && (
          <GameScreen game={game} onGameEnd={handleGameEnd} onPause={handlePause} />
        )}
        {screen === 'result' && (
          <ResultScreen
            game={game}
            isHumanWin={outcome.won}
            condition={outcome.condition}
            onRestart={handleRestart}
            onBackToTitle={handleBackToTitle}
          />
        )}
        {screen === 'guide' && (
          <GuideScreen onBack={() => setScreen('title')} />
        )}
      </MusicContext.Provider>
    </div>
  );
}
