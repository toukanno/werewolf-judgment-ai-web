import type { GamePhase } from '../types';
import { MusicButton } from './MusicButton';

const phaseLabel = { day: '昼', vote: '投票', night: '夜' };

interface Props {
  onStart: () => void;
  onGuide: () => void;
  savedGame: { day: number; phase: GamePhase; playerCount: number } | null;
  onResume: () => void;
  resumeError: boolean;
}

export function TitleScreen({ onStart, onGuide, savedGame, onResume, resumeError }: Props) {
  return (
    <div className="screen screen-title">
      <MusicButton />
      <div className="title-container">
        <div className="title-frame">
          <div className="title-logo">WEREWOLF</div>
          <h1 className="title-text">人狼<span className="title-ai">AI</span></h1>
          <p className="title-sub">月下の人狼村</p>
        </div>
        <div className="title-actions">
          {savedGame && (
            <>
              <button className="btn btn-primary btn-large" onClick={onResume} aria-label="続きから" aria-describedby="last-game">
                続きから
              </button>
              <p id="last-game">
                {savedGame.playerCount}人村　{savedGame.day}日目・{phaseLabel[savedGame.phase]}　オフラインAIで再開
              </p>
            </>
          )}
          {resumeError && <p role="alert">保存した対戦を読み込めませんでした。</p>}
          <button aria-label={savedGame ? '新しい村を始める' : 'ゲームを始める'}
            className={savedGame ? 'btn btn-ghost' : 'btn btn-primary btn-large'} onClick={onStart}>
            {savedGame ? '新しい村を始める' : 'ゲームを始める'}
          </button>
          <button className="btn btn-ghost" onClick={onGuide}>
            遊び方・AI設定
          </button>
        </div>
        <div className="title-footer">
          <p>5〜20人村　◆　APIキー不要</p>
        </div>
      </div>
    </div>
  );
}
