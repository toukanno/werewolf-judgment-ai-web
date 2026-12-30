import { ROLES, getCompositionText } from '../data/roles.js';
import type { Player } from '../types';

// Solo roles without an implemented team or personal objective use the
// survival rule announced in the custom room and on the private role card.
export function usesSurvivalRule(roleId: string) {
  const team = ROLES[roleId]?.team;
  return team === 'devil' || (team === 'other' && ![
    'santa', 'batMan', 'silverShadow', 'martyr', 'teruterubozu', 'pigMan',
  ].includes(roleId));
}

// Count the starting roles in catalogue order. Seat order or conversions would
// give away information that wasn't on the public lobby screen.
export function startingRoster(players: Pick<Player, 'role'>[]) {
  const counts: Record<string, number> = {};
  for (const key of Object.keys(ROLES)) counts[key] = 0;
  for (const player of players) counts[player.role]++;
  return getCompositionText(counts);
}

export function privatePartners(roleId: string, others: Pick<Player, 'role' | 'name'>[], wolves: string[]) {
  if (wolves.length) return '仲間の人狼　' + wolves.join('、');
  let known;
  if (roleId === 'lover') known = 'lover';
  if (roleId === 'twin') known = 'twin';
  if (roleId === 'immoralist' || roleId === 'traitor') known = 'fox';
  if (roleId === 'fox') known = 'traitor';
  if (!known) return '';
  const names = others.filter(p => p.role === known).map(p => p.name);
  return names.length ? ROLES[known].name + '　' + names.join('、') : '';
}

// The banner describes the winning team. The end cue follows the player's
// own win condition, including the independent roles in custom rooms.
export function playerOutcome(
  player: Pick<Player, 'id' | 'isAlive' | 'deathCause'>,
  roleId: string,
  winner: string,
  lovers: string[],
) {
  const alive = player.isAlive;
  if (usesSurvivalRule(roleId)) return { won: alive, condition: '簡易ルールで最後まで生き残る' };
  switch (roleId) {
    case 'santa':
    case 'batMan':
    case 'silverShadow':
      return { won: alive, condition: '最後まで生き残る' };
    case 'martyr':
      return { won: !alive, condition: '対戦中に死亡する' };
    case 'teruterubozu':
      return { won: !alive && player.deathCause === 'execution', condition: '投票で処刑される' };
    case 'pigMan':
      return { won: !alive && player.deathCause === 'attack', condition: '人狼の襲撃で死亡する' };
    case 'fox':
      return { won: alive && winner === 'fox', condition: '村人か人狼の決着時に生き残る' };
    default:
      return { won: ROLES[roleId]?.team === winner || (winner === 'lover' && lovers.includes(player.id)) };
  }
}
