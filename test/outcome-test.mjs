import assert from 'node:assert/strict';
import { playerOutcome, privatePartners, startingRoster } from '../src/game/outcome.ts';
import { selectTrack } from '../src/audio/music.ts';
import { reportedWolf } from '../src/game/accusations.ts';
import { GameState } from '../src/game/state.js';
import { GameLogic } from '../src/game/logic.js';
import { AI_PLAYERS } from '../src/data/players.js';
import { ROLES, validateComposition } from '../src/data/roles.js';

Object.assign(globalThis, { AI_PLAYERS });
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
} });

for (const [role, cause, team, win] of [
  ['assassin', 'attack', 'village', true], ['madman', 'execution', 'werewolf', true],
  ['martyr', 'attack', 'werewolf', true], ['martyr', null, 'village', false],
  ['teruterubozu', 'execution', 'village', true], ['teruterubozu', 'attack', 'werewolf', false],
  ['pigMan', 'execution', 'village', false], ['pigMan', 'attack', 'village', true],
  ['santa', null, 'werewolf', true], ['silverShadow', null, 'fox', true],
  ['batMan', null, 'village', true], ['batMan', 'attack', 'werewolf', false],
  ['fox', null, 'fox', true], ['fox', 'divined', 'fox', false],
  ['immoralist', 'execution', 'fox', true],
]) {
  const p = { id: 'p', isAlive: !cause, deathCause: cause };
  const outcome = playerOutcome(p, role, team, []);
  assert.equal(outcome.won, win, role);
  assert.equal(selectTrack('result', 'night', outcome.won), win ? 'dawn' : 'embers');
}
assert.equal(playerOutcome({ id: 'p', isAlive: true }, 'lover', 'lover', ['q', 'p']).won, true);
for (const role of Object.keys(ROLES)) {
  const reachable = ['village', 'werewolf', 'fox', 'zombie', 'lover'].some(winner =>
    [undefined, 'attack', 'execution'].some(deathCause =>
      playerOutcome({ id: 'p', isAlive: !deathCause, deathCause }, role, winner, []).won));
  assert.equal(reachable, true, role + 'に有効な勝利条件が必要');
}
for (const [support, primary, count] of [['cupid', 'lover', 2], ['immoralist', 'fox', 1], ['zombieMania', 'zombie', 1]]) {
  const composition = { werewolf: 1, villager: 3, [support]: 1 };
  assert.equal(validateComposition(composition).isValid, false);
  assert.equal(validateComposition({ ...composition, [primary]: count }).isValid, true);
}

const state = new GameState();
state.initPlayers('自己', 7);
const [human, wolf, pig, second] = state.players;
human.role = 'assassin';
wolf.role = 'werewolf';
pig.role = 'pigMan';
second.role = 'werewolf';
for (const p of state.players.slice(4)) p.role = 'villager';
const roster = startingRoster(state.players);
const others = [{ role: 'fox', name: 'アイ' }, { role: 'traitor', name: 'ミオ' }, { role: 'werewolf', name: 'ハル' }];
assert.equal(privatePartners('villager', others, []), '');
assert.equal(privatePartners('madman', others, []), '');
assert.equal(privatePartners('werewolf', others, ['ハル']), '仲間の人狼　ハル');
assert.equal(privatePartners('immoralist', others, []), '妖狐　アイ');
assert.equal(privatePartners('fox', others, []), '背信者　ミオ');
assert.equal(roster, startingRoster([...state.players].reverse()), '初期編成から席順を推測できない');
assert.ok(roster.includes('人狼×2'));
const logic = new GameLogic(state);
assert.deepEqual(logic.assassinate(human.id, human.id), []);
assert.deepEqual(logic.assassinate(wolf.id, human.id), []);
state.phase = 'night';
assert.deepEqual(logic.assassinate(human.id, second.id), []);
state.phase = 'day';
assert.deepEqual(logic.assassinate(human.id, wolf.id), [wolf]);
assert.equal(state.checkWinCondition(), null);
assert.equal(wolf.deathCause, 'assassination');
assert.equal(state.executedToday, null);
assert.equal(startingRoster(state.players), roster);
state.killPlayer(pig.id, 'attack');
assert.equal(state.save(), true);
const resumed = new GameState();
assert.ok(resumed.load());
assert.ok(playerOutcome(resumed.getPlayerById(pig.id), 'pigMan', 'village', []).won);
assert.deepEqual(new GameLogic(resumed).assassinate(human.id, second.id), [], '中断しても暗殺は一度');
assert.equal(resumed.getPlayerById(second.id).isAlive, true);

const claim = { day: 2, type: '発言', publicContent: '【占い師CO】アキさんは【人狼】でした。' };
const targets = [{ id: 'a', name: 'アキ' }, { id: 'b', name: 'ミキ' }];
assert.equal(reportedWolf([claim], 2, targets), 'a');
assert.equal(reportedWolf([claim], 3, targets), null);
assert.equal(reportedWolf([{ ...claim, publicContent: null, content: claim.publicContent }], 2, targets), null);
assert.equal(reportedWolf([{ ...claim, publicContent: '↪ 名前「' + claim.publicContent + '」' }], 2, targets), null);
assert.equal(reportedWolf([claim], 2, targets.slice(1)), null);
for (const publicContent of [
  '【占い師CO】ミキさんは【人狼】でした。アキさんの推理通りです',
  '【占い師CO】アキさんは【人狼】ではなく【村人】でした',
  '【賢者CO】ミキさんの役職は【市民】です。アキさんの役職は【人狼】です。',
]) {
  assert.equal(reportedWolf([{ ...claim, publicContent }], 2, targets.slice(0, 1), targets), null);
}
assert.equal(reportedWolf([claim], 2, targets, [...targets, { id: 'c', name: 'アキ' }]), null);
console.log('✓ 個別勝利と終局曲、配役の非公開、暗殺の中断復帰、公開された調査報告');
