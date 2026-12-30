import { useRef, useState } from 'react';
import { ROLES, ROLE_CATEGORIES } from '../data/roles.js';
import type { Role } from '../types';
import { usesSurvivalRule } from '../game/outcome';

const groups = ROLE_CATEGORIES.map(category => ({
  category,
  roles: (Object.values(ROLES) as Role[]).filter(role => role.category === category),
}));

interface Props {
  counts: Record<string, number>;
  size: number;
  onChange: (roleId: string, delta: number) => void;
}

export function RoleEditor({ counts, size, onChange }: Props) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const keyword = search.trim();
  const visible = groups.map(({ category, roles }) => ({
    category,
    roles: roles.filter(r => (!selected || counts[r.id]) &&
      (r.name.includes(keyword) || category.includes(keyword))),
  })).filter(group => group.roles.length);

  return (
    <>
      <div className="role-search">
        <input type="search" className="input-field" value={search} aria-label="役職名・陣営で検索"
          placeholder="役職名・陣営で検索" onChange={event => {
            setSearch(event.target.value);
            list.current?.scrollTo(0, 0);
          }} />
        <button className={`preset-btn${selected ? ' active' : ''}`} aria-pressed={selected}
          onClick={() => { setSelected(!selected); list.current?.scrollTo(0, 0); }}>
          選択中のみ
        </button>
      </div>
      <p className="room-rule-help">一部の特殊能力は簡易ルールです。同じ夜の行動は能力ごとに1人分を採用し、あなたの選択を優先します。</p>
      <div className="role-list" ref={list} role="region" aria-label="役職一覧" tabIndex={0}>
        {visible.length === 0 && <p className="room-rule-help" role="status">条件に合う役職がありません。</p>}
        {visible.map(({ category, roles }) => (
          <section key={category} className="role-section">
            <h4 className="team-header">{category}</h4>
            <div className="role-cards">
              {roles.map(role => {
                const current = counts[role.id] || 0;
                return (
                  <div key={role.id} className="role-card" style={{ borderColor: role.color }}>
                    <span className="role-icon" aria-hidden="true">{role.icon}</span>
                    <span className="role-name" style={{ color: `color-mix(in srgb, ${role.color}, white 42%)` }}>
                      {role.name}
                      {usesSurvivalRule(role.id) && <small>生存で勝利</small>}
                    </span>
                    <div className="role-controls">
                      <button className="role-btn" aria-label={role.name + 'を減らす'}
                        disabled={!current} onClick={() => onChange(role.id, -1)}>−</button>
                      <span className="role-count">{current}</span>
                      <button className="role-btn" aria-label={role.name + 'を増やす'}
                        disabled={current >= size} onClick={() => onChange(role.id, 1)}>＋</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
