import { Portrait } from "./Portrait";
import { useLayoutEffect, useRef } from 'react';
// @ts-ignore
import { ROLES, TEAM_INFO } from '../data/roles.js';

interface Props {
  roleId: string;
  allowConsecutiveGuard: boolean;
  onClose: () => void;
}

export function RoleReveal({ roleId, allowConsecutiveGuard, onClose }: Props) {
  const role = ROLES[roleId];
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  if (!role) return null;

  const teamInfo = TEAM_INFO[role.team];
  const description = role.ability === 'guard' && allowConsecutiveGuard
    ? '毎晩、自分以外の一人を人狼の襲撃から守れます。同じ相手を連続で護衛できます。'
    : role.description;

  return (
    <dialog className="role-reveal-card" ref={dialog} aria-labelledby="reveal-title"
      onCancel={onClose} onClick={e => { if (e.target === dialog.current) onClose(); }}>
      <div>
        <div className="reveal-header">
          <h2 id="reveal-title">あなたの役職</h2>
        </div>
        <div className="reveal-body">
          <Portrait id="human" className="role-portrait" />
          <div className="role-name" style={{ color: role.color }}>{role.name}</div>
          <div className="team-name" style={{ color: teamInfo?.displayColor || '#aaa' }}>
            {teamInfo?.name || role.team}
          </div>
          <div className="role-description">{description}</div>
        </div>
        <div className="reveal-footer">
          <button className="btn btn-primary" onClick={onClose}>
            了解
          </button>
        </div>
      </div>
    </dialog>
  );
}
