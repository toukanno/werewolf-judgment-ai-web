import { Portrait } from './Portrait';
// @ts-ignore
import { ROLES } from '../data/roles.js';

interface Target {
  id: string;
  name: string;
  avatarColor: string;
  avatarBg: string;
  initial: string;
}

interface Props {
  role: string;
  targets: Target[];
  allies: string[];
  day: number;
  potions: { revive: boolean; poison: boolean };
  selectedId: string | null;
  onSelect: (id: string) => void;
  onConfirm: (potion?: 'witchRevive' | 'witchPoison') => void;
  disabled?: boolean;
}

export function NightAction({ role, targets, allies, day, potions, selectedId, onSelect, onConfirm, disabled }: Props) {
  const roleData = ROLES[role];
  if (!roleData || !roleData.nightAction) return null;

  const getActionLabel = () => {
    const ability = roleData.ability;
    if (ability === 'divine') return '占い先を選んでください';
    if (ability === 'guard') return '護衛先を選んでください';
    if (ability === 'attack') return '襲撃先を選んでください';
    if (ability === 'trap') return '罠を仕掛ける先を選んでください';
    if (ability === 'heal') return '治療する相手を選んでください';
    if (ability === 'sageDiv') return '調査先を選んでください';
    if (ability === 'investigate') return '調査先を選んでください';
    if (ability === 'paladinCheck') return '判定先を選んでください';
    if (ability === 'housekeep') return '訪問者を調べる家を選んでください';
    if (ability === 'witch') return '薬を使う相手を選んでください';
    return `${roleData.name}の行動先を選んでください`;
  };

  return (
    <div className="night-action-container">
      <h3>{getActionLabel()}</h3>
      {role === 'witch' && (
        <p className="vote-instructions">
          薬は各1回、ひと晩に1種類です。
          {potions.revive && '蘇生薬は指名した人が今夜倒れた時だけ消費します。'}
          {day < 2 && '毒薬は2日目から使えます。'}
        </p>
      )}
      {roleData.ability === 'attack' && allies.length > 0 && (
        <p className="vote-instructions">仲間の人狼: {allies.join('、')}（襲撃できません）</p>
      )}
      <div className="target-grid">
        {targets.map(t => (
          <button
            key={t.id}
            aria-pressed={selectedId === t.id}
            className={`target-btn ${selectedId === t.id ? 'selected' : ''}`}
            onClick={() => onSelect(t.id)}
            disabled={disabled}
          >
            <Portrait className="target-avatar" id={t.id} />
            <span className="target-name">{t.name}</span>
          </button>
        ))}
      </div>
      {role === 'witch' ? (
        <div className="potion-actions">
          {potions.revive && <button className="btn btn-primary btn-confirm" disabled={!selectedId || disabled}
            onClick={() => onConfirm('witchRevive')}>蘇生薬</button>}
          {potions.poison && day >= 2 && <button className="btn btn-confirm" disabled={!selectedId || disabled}
            onClick={() => onConfirm('witchPoison')}>毒薬</button>}
          <button className="btn btn-ghost" disabled={disabled} onClick={() => onConfirm()}>温存する</button>
        </div>
      ) : <button
        className="btn btn-primary btn-confirm"
        onClick={() => onConfirm()}
        disabled={!selectedId || disabled}
      >
        決定
      </button>}
    </div>
  );
}
