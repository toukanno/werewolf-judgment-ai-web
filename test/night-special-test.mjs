// 魔女・家政婦・賢狼の行動を、通信も乱数も使わず固定盤面で確かめる。
import assert from 'node:assert/strict';
import '../src/data/roles.js';
import { GameState } from '../src/game/state.js';
import { GameLogic } from '../src/game/logic.js';

function village(roles) {
  const state = new GameState();
  state.players = Object.entries(roles).map(([id, role]) => ({
    id, name: id, role, isHuman: id === 'human', isAlive: true,
  }));
  return new GameLogic(state);
}
const event = (result, type) => result.events.find(entry => entry.type === type);

{
  const game = village({ human: 'seerApprentice', s: 'seer', witch: 'witch', w: 'werewolf', a: 'villager', b: 'villager' });
  const result = game.resolveNight({ attack: 's', witchRevive: 's', divine: 'w' },
    { attack: 'w', witchRevive: 'witch', divine: 's' });
  assert.deepEqual(result.killed, []);
  assert.deepEqual(game.state.getPublicLog(), [], '蘇生した人の死亡をAIに公表しない');
  assert.equal(game.state.getEffectiveRole('human'), 'seerApprentice', '蘇生した占い師の力を弟子が継がない');
  assert.equal(game.state.getHuman().readings, undefined);
  game.resolveNight({ divine: 'a' }, { divine: 's' });
  assert.equal(game.state.getPlayerById('s').readings.a.result, 'village');
}

{
  const game = village({ human: 'witch', s: 'seer', f: 'fox', im: 'immoralist', w: 'werewolf', a: 'villager' });
  const result = game.resolveNight({ divine: 'f', witchRevive: 'f' }, { divine: 's', witchRevive: 'human' });
  assert.deepEqual(result.killed, [], '蘇生した妖狐の背徳者は後追いしない');
  assert.equal(event(result, 'witch_revive').target, 'f');
  assert.equal(event(result, 'fox_death'), undefined);
  assert.equal(game.state.foxAlive, true);
  assert.deepEqual(game.state.getPublicLog(), []);
}

{
  const game = village({ human: 'detective', second: 'detective', w: 'werewolf', a: 'villager', b: 'villager' });
  game.resolveNight({ investigate: 'a' }, { investigate: 'second' });
  assert.equal(game.state.getHuman().readings, undefined);
  assert.equal(game.state.getPlayerById('second').readings.a.result, 'villager');
}

{
  const game = village({ human: 'witch', w: 'werewolf', a: 'villager', b: 'villager', c: 'villager' });
  const { state } = game;
  assert.deepEqual(game.getWitchActions(), ['witchRevive']);
  assert.deepEqual(game.getNightTargets('human').map(p => p.id), ['w', 'a', 'b', 'c']);
  const first = game.resolveNight({ witchPoison: 'w' }, { witchPoison: 'human' });
  assert.deepEqual(first.killed, [], '初夜は毒薬を使えない');
  const missed = game.resolveNight({ attack: 'a', witchRevive: 'b' }, { attack: 'w', witchRevive: 'human' });
  assert.deepEqual(missed.killed, ['a']);
  assert.equal(state.witchPotions.revive, true, '別人が死亡しても蘇生薬を消費しない');
  const saved = game.resolveNight({ attack: 'b', witchRevive: 'b' }, { attack: 'w', witchRevive: 'human' });
  assert.deepEqual(saved.killed, []);
  assert.equal(event(saved, 'witch_revive').target, 'b');
  assert.equal(state.getPlayerById('b').isAlive, true);
  assert.equal(state.getPlayerById('b').deathCause, undefined);
  assert.deepEqual(game.getNightTargets('human'), [], '初夜に蘇生薬を使い切ると候補なし');
  state.day++;
  assert.deepEqual(game.getWitchActions(), ['witchPoison']);
  assert.deepEqual(game.resolveNight({ attack: 'b', witchRevive: 'b' }).killed, ['b'], '蘇生は1回まで');
  for (const target of ['human', 'a', 'unknown']) {
    game.resolveNight({ witchPoison: target }, { witchPoison: 'human' });
    assert.equal(state.witchPotions.poison, true, '自分・死者・村にいない人に毒薬を使えない');
  }
  assert.deepEqual(game.resolveNight({ witchPoison: 'w' }, { witchPoison: 'human' }).killed, ['w']);
  assert.equal(state.getPlayerById('w').deathCause, 'witch_poison');
  assert.deepEqual(game.getNightTargets('human'), []);
  assert.deepEqual(game.resolveNight({ witchPoison: 'c' }).killed, [], '毒薬は1回まで');
}

{
  const game = village({ human: 'witch', w: 'werewolf', a: 'villager', b: 'villager', c: 'villager' });
  game.state.day = 2;
  assert.deepEqual(game.getWitchActions(), ['witchRevive', 'witchPoison']);
  const both = game.resolveNight({ attack: 'a', witchRevive: 'a', witchPoison: 'w' });
  assert.deepEqual(both.killed, ['a'], '同時に2種類を指定した場合はどちらも使わない');
  game.resolveNight({ attack: 'b', witchPoison: 'b' }, { attack: 'w', witchPoison: 'human' });
  assert.deepEqual(game.state.witchPotions, { revive: true, poison: true }, '毒薬の前に死亡した相手には消費しない');
}

{
  const game = village({
    human: 'housekeeper', other: 'housekeeper', v: 'cursed', s: 'seer', k: 'knight', w: 'werewolf',
    wise: 'wiseWolf', witch: 'witch', sage: 'sage',
  });
  const player = id => game.state.getPlayerById(id);
  const night = game.resolveNight(
    { attack: 'v', witchRevive: 'v', housekeep: 'v', guard: 'v', sageDiv: 'k', divine: 'v' },
    { attack: 'w', witchRevive: 'witch', housekeep: 'human', guard: 'k', sageDiv: 'sage', divine: 's' },
  );
  const report = { type: 'housekeep', target: 'v', visitors: ['s', 'k', 'w', 'witch'] };
  assert.deepEqual(event(night, 'housekeep'), report, '家政婦は護衛や薬の成否・能力名を知らず、訪問者を席順で知る');
  assert.deepEqual(player('human').readings.v, { day: 1, ...report });
  assert.equal(player('other').readings, undefined, '行動しなかった家政婦には渡さない');
  assert.equal(player('w').readings, undefined, '通常の人狼には役職を知らせない');
  assert.equal(player('v').readings, undefined, '訪問先にも結果を知らせない');
  assert.deepEqual(player('wise').readings.v, { day: 1, type: 'wiseWolf', target: 'v', result: 'cursed' },
    '護衛されても賢狼は仲間が選んだ襲撃先の役職を知る');
  assert.deepEqual(game.state.getPublicLog(), []);
  assert.equal(event(game.resolveNight({ housekeep: 'v' }), 'housekeep'), undefined,
    '複数人のうち誰が家政婦として行動したか不明なら記録しない');
}

{
  const game = village({
    human: 'housekeeper', v: 'villager', w: 'wiseWolf', k: 'knight', dead: 'seer',
    paused: 'sage', p: 'priest', apprentice: 'seerApprentice', q: 'witch',
  });
  const { state } = game;
  state.sickWolves = ['w'];
  state.lastGuardTarget = 'v';
  state.getPlayerById('dead').isAlive = false;
  state.suspendedPlayers = ['paused'];
  state.priestUsed = true;
  const night = game.resolveNight(
    { housekeep: 'v', attack: 'v', guard: 'v', divine: 'v', sageDiv: 'v', bless: 'v', heal: 'v', witchPoison: 'v' },
    { housekeep: 'human', attack: 'w', guard: 'k', divine: 'dead', sageDiv: 'paused', bless: 'p', heal: 'k', witchPoison: 'q' },
  );
  assert.deepEqual(event(night, 'housekeep').visitors, [], '中止した襲撃や、役職・行動条件の合わない指定を除く');
  assert.ok(event(night, 'sick_skip'));
  assert.equal(event(night, 'wiseWolf'), undefined);
  assert.equal(state.getPlayerById('w').readings, undefined);
  assert.equal(event(game.resolveNight({ housekeep: 'human' }, { housekeep: 'human' }), 'housekeep'), undefined);
  assert.equal(event(game.resolveNight({ housekeep: 'v' }, { housekeep: 'k' }), 'housekeep'), undefined);
  const none = game.resolveNight({ housekeep: 'v', divine: 'v' }, { housekeep: 'human', divine: 'apprentice' });
  assert.deepEqual(event(none, 'housekeep').visitors, [], '継承前の弟子は訪問できない');
}

{
  const game = village({ human: 'wiseWolf', w: 'wiseWolf', v: 'cursed', a: 'villager', b: 'villager' });
  const night = game.resolveNight({ attack: 'v' }, { attack: 'w' });
  assert.equal(game.state.getEffectiveRole('v'), 'werewolf');
  const reading = { type: 'wiseWolf', target: 'v', result: 'cursed' };
  assert.deepEqual(event(night, 'wiseWolf'), reading, '賢狼には変身前の役職を知らせる');
  for (const id of ['human', 'w']) {
    assert.deepEqual(game.state.getPlayerById(id).readings.v, { day: 1, ...reading });
  }
  const invalid = game.resolveNight({ attack: 'human' }, { attack: 'w' });
  assert.equal(event(invalid, 'wiseWolf'), undefined, '仲間は襲撃・調査できない');
  assert.deepEqual(invalid.killed, []);
}

console.log('魔女の薬・家政婦の訪問者・賢狼の役職調査と本人だけに残る記録を確認しました');
