import { Portrait } from './Portrait';
import { MusicButton } from './MusicButton';
import type { ChatMessage, Player } from '../types';
// @ts-ignore
import { ROLES, TEAM_INFO } from '../data/roles.js';

interface Props {
  game: any;
  isHumanWin: boolean;
  condition?: string;
  onRestart: () => void;
  onBackToTitle: () => void;
}

export function ResultScreen({ game, isHumanWin, condition, onRestart, onBackToTitle }: Props) {
  const { state } = game;
  const { gameState, winner, messages } = state;

  if (!gameState) return null;

  const winnerTeamInfo = TEAM_INFO[winner] || { name: winner || '???', displayColor: '#aaa' };

  const getWinnerLabel = () => {
    if (winner === 'village') return '村人陣営の勝利！';
    if (winner === 'werewolf') return '人狼陣営の勝利！';
    if (winner === 'fox') return '妖狐の勝利！';
    if (winner === 'lover') return '恋人たちの勝利！';
    if (winner === 'zombie') return 'ゾンビ陣営の勝利！';
    return `${winnerTeamInfo.name}の勝利！`;
  };

  return (
    <div className="screen screen-result">
      <div className="result-container">
        <div className="result-header">
          <span>{gameState.players.length}人村　{gameState.day}日目に決着</span>
          <MusicButton />
        </div>
        <div className="result-banner" style={{ borderColor: winnerTeamInfo.displayColor }}>
          <h1 className="result-title" style={{ color: winnerTeamInfo.displayColor }}>
            {getWinnerLabel()}
          </h1>
          <p className={`result-subtitle ${isHumanWin ? 'win' : 'lose'}`}>
            {isHumanWin ? '🎉 あなたの勝利！' : '💀 あなたの敗北...'}
          </p>
          {condition && <p className="outcome-note">あなたの勝利条件　{condition}</p>}
        </div>

        {messages.length > 0 && (
          <details className="result-review">
            <summary>対戦ログを振り返る</summary>
            <ol tabIndex={0} aria-label="対戦中に表示された発言と結果">
              {messages.map((message: ChatMessage) => (
                <li key={message.id} className={'review-' + message.type}>
                  {message.type !== 'system' && <strong>{message.isHuman ? 'あなた' : message.senderName}</strong>}
                  {message.content}
                </li>
              ))}
            </ol>
          </details>
        )}

        <div className="result-players">
          <h3>全プレイヤー</h3>
          <div className="result-grid">
            {gameState.players.map((p: Player) => {
              const role = ROLES[gameState.getEffectiveRole(p.id)];
              const teamInfo = TEAM_INFO[role?.team];
              const alive = p.isAlive && !gameState.suspendedPlayers.includes(p.id);
              return (
                <div key={p.id} className={`result-card ${!alive ? 'dead' : ''}`}>
                  <Portrait className="result-avatar" id={p.id} />
                  <div className="result-info">
                    <span className="result-name">{p.name}{p.isHuman ? ' (あなた)' : ''}</span>
                    <span className="result-role" style={{ color: `color-mix(in srgb, ${role?.color}, white 42%)` }}>
                      {p.role !== role?.id && <>{ROLES[p.role]?.name} → </>}{role?.icon} {role?.name}
                    </span>
                    <span className="result-team" style={{ color: `color-mix(in srgb, ${teamInfo?.displayColor}, white 42%)` }}>
                      {teamInfo?.name}
                    </span>
                  </div>
                  <span className="result-status">
                    {alive ? '生存' : '死亡'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="result-actions">
          <button className="btn btn-primary btn-large" onClick={onRestart}>
            もう一度
          </button>
          <button className="btn btn-ghost btn-large" onClick={onBackToTitle}>
            タイトルへ
          </button>
        </div>
      </div>
    </div>
  );
}
