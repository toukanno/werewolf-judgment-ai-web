import { Portrait } from './Portrait';
interface VoteTarget {
  id: string;
  name: string;
  avatarColor: string;
  avatarBg: string;
  initial: string;
}

interface Props {
  targets: VoteTarget[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onConfirm: () => void;
  disabled?: boolean;
  isRunoff: boolean;
  revealBallots: boolean;
}

export function VoteGrid({ targets, selectedId, onSelect, onConfirm, disabled, isRunoff, revealBallots }: Props) {
  const selected = targets.find(target => target.id === selectedId);
  return (
    <div className="vote-container">
      <h3 className="vote-title">{isRunoff ? '決選投票' : '処刑投票'}</h3>
      <p className="vote-instructions" role="status">
        {disabled ? '投票を集計中…' : revealBallots ? '集計後に全員の投票先を公開します' : '集計後に得票数のみ公開します'}
      </p>
      <div className="vote-grid">
        {targets.map(t => (
          <button
            key={t.id}
            aria-pressed={selectedId === t.id}
            className={`vote-btn ${selectedId === t.id ? 'selected' : ''}`}
            onClick={() => onSelect(t.id)}
            disabled={disabled}
          >
            <Portrait className="vote-avatar" id={t.id} />
            <span className="vote-name">{t.name}</span>
          </button>
        ))}
      </div>
      <button
        className="btn btn-primary btn-confirm"
        onClick={onConfirm}
        disabled={!selected || disabled}
      >
        {selected ? `${selected.name}に投票を確定` : '投票先を選ぶ'}
      </button>
    </div>
  );
}
