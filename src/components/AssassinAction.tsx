import { useRef, useState } from 'react';
import type { Player } from '../types';

export function AssassinAction({ targets, onConfirm }: {
  targets: Player[];
  onConfirm: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState('');
  const selected = targets.find(p => p.id === id);
  return (
    <>
      <button className="btn btn-assassin" aria-haspopup="dialog"
        onClick={() => { setId(''); dialog.current?.showModal(); }}>暗殺</button>
      <dialog ref={dialog} className="co-menu" aria-labelledby="assassin-title">
        <form method="dialog">
          <h3 id="assassin-title">暗殺者の能力</h3>
          <p>昼に一度だけ使えます。選んだ人はその場で死亡します。</p>
          <select className="input-field" aria-label="暗殺する相手" value={id} onChange={e => setId(e.target.value)}>
            <option value="">相手を選ぶ</option>
            {targets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn btn-primary" disabled={!selected} onClick={() => {
            if (selected) onConfirm(selected.id);
          }}>{selected ? selected.name + 'を暗殺する' : '暗殺する'}</button>
          <button className="btn btn-ghost">キャンセル</button>
        </form>
      </dialog>
    </>
  );
}
