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
  selectedId: string | null;
  onSelect: (id: string) => void;
  onConfirm: () => void;
  disabled?: boolean;
}

export function NightAction({ role, targets, allies, selectedId, onSelect, onConfirm, disabled }: Props) {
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
    return `${roleData.name}の行動先を選んでください`;
  };

  return (
    <div className="night-action-container">
      <h3>{getActionLabel()}</h3>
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
      <button
        className="btn btn-primary btn-confirm"
        onClick={onConfirm}
        disabled={!selectedId || disabled}
      >
        決定
      </button>
    </div>
  );
}
