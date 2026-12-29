// 最優先（P0）Issue の回帰テスト。固定盤面とAPIのスタブで確認し、実際のAIには接続しない。
import { ROLES } from '../src/data/roles.js';
import { AI_PLAYERS } from '../src/data/players.js';
import { GameState } from '../src/game/state.js';
import { GameLogic } from '../src/game/logic.js';
import { MockAI } from '../src/ai/mock.js';
import { OpenRouterAI } from '../src/ai/openrouter.js';

Object.assign(globalThis, { AI_PLAYERS, MockAI });
console.log = () => {};
console.error = () => {};
const print = line => process.stdout.write(`${line}\n`);

// AIの考え中の待ち時間は判定に関係しないので飛ばす
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, _ms, ...args) => realSetTimeout(fn, 0, ...args);

let passed = 0;
let failed = 0;
function check(condition, label) {
  if (condition) passed++; else failed++;
  print(`  ${condition ? '✓' : '✗'} ${label}`);
}

/** "human" は必ず先頭の席になる（initPlayers と同じ並び） */
function village(roles, { rules, day = 2 } = {}) {
  const state = new GameState(rules);
  state.players = Object.entries(roles).map(([id, role]) => ({
    id, name: `${id}さん`, role, isAlive: true, isHuman: id === 'human', personality: null, style: null,
  }));
  state.day = day;
  return state;
}
const player = (state, id) => state.getPlayerById(id);
const ids = players => players.map(p => p.id);
const online = () => new OpenRouterAI('fixture', 'openai');

/** API応答を差し替えて実行する。reply が関数なら呼ぶたびに評価する */
async function withReply(reply, run) {
  const original = globalThis.fetch;
  const prompts = [];
  globalThis.fetch = async (_url, { body }) => {
    prompts.push(JSON.parse(body).messages[0].content);
    const value = typeof reply === 'function' ? reply(prompts.length) : reply;
    if (value instanceof Response) return value;
    return Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
  };
  try {
    return { result: await run(), prompts };
  } finally {
    globalThis.fetch = original;
  }
}

/** 同じ判断を繰り返して、選ばれた相手の集合を返す */
async function picks(count, choose) {
  const seen = new Set();
  for (let i = 0; i < count; i++) seen.add(await choose());
  return seen;
}

print('\n=== 投票の合法性 ===');
{
  const roles = { human: 'villager', a: 'villager', b: 'villager', c: 'seer', w: 'werewolf', m: 'werewolf' };
  const state = village(roles);
  const targets = new GameLogic(state, online()).getVoteTargets('a');

  const { result: unknown } = await withReply({ target: '村にいない人' }, () =>
    picks(60, () => online().getVote(player(state, 'a'), targets, state)));
  check(unknown.size > 1, '#51 #79 知らない名前が返っても、先頭の席（人間）に票が固定されない');

  const { result: empty } = await withReply({ reasoning: '決められません' }, () =>
    picks(60, () => online().getVote(player(state, 'a'), targets, state)));
  check(empty.size > 1, '#51 #57 投票先が空でも、先頭の席（人間）に票が固定されない');

  const wolfTargets = new GameLogic(state, online()).getVoteTargets('w');
  const { result: wolfVotes } = await withReply({ target: '村にいない人' }, () =>
    picks(60, () => online().getVote(player(state, 'w'), wolfTargets, state)));
  check(!wolfVotes.has('m'), '#79 代わりの票でも人狼は仲間に入れない');

  player(state, 'human').name = player(state, 'b').name;
  const { result: sameName } = await withReply({ target: 'bさん' }, () =>
    picks(60, () => online().getVote(player(state, 'a'), targets, state)));
  check(sameName.size > 1, '#51 同じ名前が二人いるときに、先頭の席へ決め打ちしない');

  const dead = village(roles);
  dead.killPlayer('b');
  const logic = new GameLogic(dead, online());
  check(!ids(logic.getVoteTargets('a')).includes('b') && !ids(logic.getVoteTargets('a')).includes('a'),
    '#47 #52 死者と自分は投票先の候補に出ない');
  check(ids(logic.getVoteTargets('a', ['c', 'b'])).join() === 'c', '#49 決選投票では生きている候補だけを選べる');
  const counted = logic.resolveVote({ a: 'c', c: 'a', w: 'b', b: 'a', human: '架空' });
  check(Object.keys(counted.votes).length === 2, '#47 #51 #53 有効票は生存者の一人一票だけ');
  check(new GameLogic(village({ human: 'villager' }), online()).resolveVote({}).executedId === null,
    '#50 候補も票もゼロなら処刑なしで終わる');
}

print('\n=== 夜行動の合法性 ===');
{
  const priest = village({ human: 'priest', a: 'villager', w: 'werewolf' });
  const priestLogic = new GameLogic(priest, online());
  check(priestLogic.getNightTargets('human').length === 2, '#59 祝福は使う前なら選べる');
  priestLogic.resolveNight({ bless: 'a' });
  check(priestLogic.getNightTargets('human').length === 0, '#59 使い終わった祝福の対象を選ばせない');

  const apprentice = village({ human: 'villager', s: 'seer', p: 'seerApprentice', w: 'werewolf' });
  const apprenticeLogic = new GameLogic(apprentice, online());
  check(apprenticeLogic.getNightTargets('p').length === 0, '#61 占い師が生きている間、弟子は占えない');
  apprentice.killPlayer('s', 'execution');
  check(apprenticeLogic.getNightTargets('p').length === 2, '#61 占い師の死後は、継いだ弟子が占える');

  const unsupported = Object.values(ROLES).filter(r => r.nightAction && [
    'witch', 'steal', 'haunt', 'watchdog', 'matchmake', 'housekeep', 'gamble', 'darkDivine', 'seal', 'zombieAttack', 'seduce', 'chooseLove',
  ].includes(r.ability));
  check(unsupported.length > 0 && unsupported.every(r =>
    new GameLogic(village({ human: r.id, a: 'villager', w: 'werewolf' }), online()).getNightTargets('human').length === 0),
    '#62 選んでも何も起きない能力では対象を求めない');

  const wolves = village({ human: 'werewolf', m: 'bigWolf', a: 'villager', b: 'villager', c: 'villager' });
  const wolvesLogic = new GameLogic(wolves, online());
  check(ids(wolvesLogic.getNightTargets('human')).join() === 'a,b,c', '#54 人狼の襲撃先に仲間の人狼を出さない');
  const { result: attacked } = await withReply({ target: 'humanさん' }, () =>
    picks(30, () => wolvesLogic.getAiNightAction(player(wolves, 'm'))));
  check(!attacked.has('human'), '#54 AIが仲間を指名しても襲撃しない');

  const nightVillage = village({ human: 'villager', a: 'villager', b: 'villager', w: 'werewolf' });
  const nightLogic = new GameLogic(nightVillage, online());
  const { result: nightPicks } = await withReply({ target: '村にいない人' }, () =>
    picks(60, () => nightLogic.getAiNightAction(player(nightVillage, 'w'))));
  check(nightPicks.size > 1, '#54 #79 襲撃先の名前が読めなくても、先頭の席（人間）に固定されない');

  const twice = village({ human: 'villager', e: 'elder', c: 'cursed', w: 'werewolf' });
  new GameLogic(twice, online()).resolveNight({ attack: ['e', 'e', 'c', 'c'] });
  check(player(twice, 'e').isAlive && player(twice, 'c').isAlive, '#63 同じ相手を二重に指定しても襲撃は一回');

  const suspended = village({ human: 'villager', r: 'redHood', w: 'werewolf' });
  const suspendedLogic = new GameLogic(suspended, online());
  suspendedLogic.resolveNight({ attack: 'r' });
  suspendedLogic.resolveNight({ attack: 'r' });
  check(suspended.suspendedPlayers.length === 1, '#54 仮死中の相手は襲撃の対象にならない');

  const trap = village({ human: 'villager', t: 'trapper', a: 'villager', w: 'werewolf' });
  const trapLogic = new GameLogic(trap, online());
  trapLogic.resolveNight({ trap: 'a' });
  trap.killPlayer('t', 'execution');
  trap.day++;
  trapLogic.resolveNight({ attack: 'a' });
  check(player(trap, 'w').isAlive && !player(trap, 'a').isAlive, '#64 #65 処刑された罠師の前夜の罠は残らない');

  const guard = village({ human: 'knight', a: 'villager', w: 'werewolf' });
  const guardLogic = new GameLogic(guard, online());
  guardLogic.resolveNight({ guard: 'a' });
  check(ids(guardLogic.getNightTargets('human')).join() === 'w', '#58 #60 自分と前夜の護衛先は候補に出ない');
  guard.killPlayer('human');
  check(guardLogic.getNightTargets('human').length === 0, '#61 #64 死者は夜行動の対象を持たない');
}

print('\n=== 視点分離 ===');
{
  const promptsFor = (observer, setup) => {
    const state = village({ human: 'villager', a: 'villager', b: 'seer', c: 'cursed', w: 'werewolf', f: 'fox' });
    setup(state);
    return online()._buildPrompt(player(state, observer), state, '投票');
  };
  check(!promptsFor('a', s => s.convertToWerewolf('c')).includes('人狼に変わりました'),
    '#67 #75 呪われた人が人狼になったことを村人のAIに教えない');
  check(!promptsFor('a', s => s.convertToZombie('c')).includes('ゾンビ'), '#67 ゾンビになったことを村人のAIに教えない');
  check(promptsFor('a', s => s.killPlayer('b', 'attack')) === promptsFor('a', s => s.killPlayer('b', 'divined')),
    '#67 #68 #77 夜の死因を村人のAIに教えない');
  const morning = promptsFor('a', s => s.killPlayer('b', 'attack'));
  check(morning.includes('bさんが死亡しました'), '死亡したこと自体は村人のAIに伝わる');
  check(promptsFor('a', s => s.killPlayer('b', 'execution')).includes('bさんが処刑されました'), '処刑は処刑としてAIに伝わる');
  check(!promptsFor('a', s => new GameLogic(s, online()).resolveNight({ guard: 'a', attack: 'a' })).includes('guard') &&
    !promptsFor('b', s => new GameLogic(s, online()).resolveNight({ guard: 'a', attack: 'a' })).includes('護衛'),
    '#72 護衛の結果を占い師のAIに渡さない');

  const cat = village({ human: 'villager', a: 'villager', k: 'blackCat', w: 'werewolf' });
  new GameLogic(cat, online()).handleExecution('k');
  check(!online()._buildPrompt(player(cat, 'w'), cat, '投票').includes('黒猫'), '#67 処刑された人の役職名を記録から漏らさない');

  const legacy = village({ human: 'villager', a: 'villager', w: 'werewolf' });
  legacy.log = [{ type: '変身', content: 'aさんが人狼に変わりました', sender: null, day: 1, phase: 'night', time: 0 }];
  check(!online()._buildPrompt(player(legacy, 'human'), legacy, '投票').includes('人狼に変わりました'),
    '#75 前の版で保存した記録からも役職を渡さない');

  // 占い師が誰を占ったかは、占い師以外の選択に影響しない
  const scanned = village({ human: 'villager', a: 'villager', g: 'sage', w: 'werewolf' });
  scanned.divinedPlayers = { human: 'village', a: 'village' };
  const sagePicks = await picks(60, () => new MockAI().getNightAction(player(scanned, 'g'),
    scanned.getAlive().filter(p => p.id !== 'g'), scanned));
  check(sagePicks.has('human') && sagePicks.has('a'), '#68 #74 占い師の未公開の占い先を賢者のAIが使わない');

  const flee = village({ human: 'villager', u: 'fugitive', w: 'werewolf' });
  const fleePicks = await picks(60, () => new MockAI().getNightAction(player(flee, 'u'),
    flee.getAlive().filter(p => p.id !== 'u'), flee));
  check(fleePicks.has('w'), '#67 #77 逃亡者のAIは、誰が人狼かを知らずに逃げ先を選ぶ');

  const prompt = online()._buildPrompt(player(village({ human: 'villager', m: 'madman', w: 'werewolf' }), 'm'),
    village({ human: 'villager', m: 'madman', w: 'werewolf' }), '投票');
  check(!prompt.includes('人狼仲間'), '#70 #76 狂人に人狼の一覧を渡さない');
}

print('\n=== AI接続の失敗 ===');
{
  const state = village({ human: 'villager', a: 'villager', b: 'villager', w: 'werewolf' });
  const targets = new GameLogic(state, online()).getVoteTargets('a');
  const badModel = () => new Response('{"error":"model_not_found"}', { status: 404 });
  const { result, prompts } = await withReply(badModel, () => online().getVote(player(state, 'a'), targets, state));
  check(ids(targets).includes(result) && prompts.length === 1, '#79 #80 #82 モデル名が無効でも、やり直さず合法な一票になる');

  const { result: line } = await withReply(badModel, () => online().getStatement(player(state, 'a'), state));
  check(typeof line === 'string' && line.length > 0, '#78 断線中の昼もオフラインAIが発言する');
}

print('\n=== 保存 ===');
{
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: key => store.delete(key),
  };
  const state = village({ human: 'medium', a: 'villager', b: 'villager', c: 'villager', w: 'werewolf' });
  state.phase = 'night';
  state.executedToday = 'a';
  new GameLogic(state, online()).resolveNight({ attack: 'b' });
  state.startNextDay?.();
  const restored = new GameState();
  check(restored.load() && restored.phase === 'day' && restored.day === 3 && restored.executedToday === null,
    '#66 #83 #87 夜の結果を適用したあとは、翌日の昼として保存する');
  delete globalThis.localStorage;
}

print(`\n=== P0回帰: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
