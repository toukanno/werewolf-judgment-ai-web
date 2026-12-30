import { Portrait } from "./Portrait";
import { useLayoutEffect, useRef } from 'react';
import type { RoomRules } from '../types';
import { usesSurvivalRule } from '../game/outcome';
import { NIGHT_ABILITIES } from '../game/logic.js';
// @ts-ignore
import { ROLES, TEAM_INFO } from '../data/roles.js';

interface Props {
  roleId: string;
  rules: RoomRules;
  allies: string;
  roster: string;
  onClose: () => void;
}

const ties = { runoff: '決選投票', random: '抽選', skip: '処刑なし' };

export function RoleReveal({ roleId, rules, allies, roster, onClose }: Props) {
  const role = ROLES[roleId];
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  if (!role) return null;

  const teamInfo = TEAM_INFO[role.team];
  let description = role.description;
  if (usesSurvivalRule(roleId)) {
    description = 'この村では簡易ルールを使います。固有能力はなく、最後まで生き残れば勝利です。';
  } else if (role.team === 'lover') {
    description = roleId === 'lover'
      ? '恋人のどちらかが死亡すると、もう一人も死亡します。恋人の2人だけが生き残れば勝利です。'
      : 'この村では最初から恋人が2人います。その2人だけが生き残ればあなたも勝利です。';
  } else if (role.nightAction && role.ability !== 'mediumDive' && !NIGHT_ABILITIES.has(role.ability)) {
    description = 'この村では簡易ルールを使います。夜の固有行動はなく、所属陣営の勝利を目指します。';
  } else if (role.ability === 'guard' && rules.allowConsecutiveGuard) {
    description = '毎晩、自分以外の一人を人狼の襲撃から守れます。同じ相手を連続で護衛できます。';
  }

  return (
    <dialog className="role-reveal-card" ref={dialog} aria-labelledby="reveal-title"
      onCancel={onClose} onClick={e => { if (e.target === dialog.current) onClose(); }}>
      <div>
        <div className="reveal-header">
          <h2 id="reveal-title">あなたの役職</h2>
        </div>
        <div className="reveal-body">
          <Portrait id="human" className="role-portrait" />
          <div className="role-name" style={{ color: `color-mix(in srgb, ${role.color}, white 42%)` }}>{role.name}</div>
          <div className="team-name" style={{ color: `color-mix(in srgb, ${teamInfo?.displayColor || '#aaa'}, white 42%)` }}>
            {teamInfo?.name || role.team}
          </div>
          <div className="role-description">{description}</div>
          {allies && <p className="role-allies">{allies}</p>}
        </div>
        <div className="role-roster">
          <h3>村の初期編成</h3>
          <p>{roster}</p>
          <p>{rules.voteVisibility === 'public' ? '公開投票' : '匿名投票'} ／ 同票は{ties[rules.tieBreak]} ／ 連続護衛{rules.allowConsecutiveGuard ? '可' : '不可'}</p>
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
