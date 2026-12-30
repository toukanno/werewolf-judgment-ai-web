// 固定盤面と通信スタブで勝敗、調査結果の扱い、公開発言の範囲を確かめる。
import assert from 'node:assert/strict';
import { DEFAULT_PRESETS, ROLES, validateComposition } from '../src/data/roles.js';
import { GameState } from '../src/game/state.js';
import { GameLogic } from '../src/game/logic.js';
import { MockAI } from '../src/ai/mock.js';
import { OpenRouterAI } from '../src/ai/openrouter.js';

globalThis.MockAI = MockAI;

function village(roles) {
  const state = new GameState();
  state.players = Object.entries(roles).map(([id, role]) => ({
    id, name: id, role, isAlive: true, isHuman: id === 'human',
  }));
  return new GameLogic(state, new MockAI());
}

// 狂人が生きていても最後の人狼が倒れた時点で決着する。妖狐の優先は維持する。
for (let size = 5; size <= 20; size++) {
  const { composition } = DEFAULT_PRESETS[size];
  const roles = Object.entries(composition).flatMap(([role, count]) => Array(count).fill(role));
  const game = village(Object.fromEntries(roles.map((role, index) => [`p${index}`, role])));
  assert.equal(roles.length, size);
  assert.equal(validateComposition(composition).isValid, true);
  assert.equal(game.state.checkWinCondition(), null);
  const wolves = game.state.players.filter(p => ROLES[p.role].ability === 'attack');
  for (const wolf of wolves) {
    assert.equal(game.state.checkWinCondition(), null, `${size}人村で早すぎる決着`);
    game.handleExecution(wolf.id);
  }
  assert.equal(game.state.checkWinCondition(), composition.fox ? 'fox' : 'village', `${size}人村の最後の人狼`);
}

assert.equal(validateComposition({ villager: 4, madman: 1 }).isValid, false);
assert.equal(validateComposition({ villager: 3, fanatic: 1, sorcerer: 1 }).isValid, false);
assert.equal(validateComposition({ villager: 3, madman: 1, bigWolf: 1 }).isValid, true);
assert.equal(validateComposition({ villager: 2, werewolf: 3 }).isValid, false);
assert.equal(validateComposition({ villager: 2, werewolf: 1, bigWolf: 1, fox: 1 }).isValid, false);
assert.equal(validateComposition({ villager: 2, werewolf: 1, zombie: 3 }).isValid, false);
assert.equal(validateComposition({ villager: 2, werewolf: 1, madman: 2, zombie: 2 }).isValid, true);

{
  const game = village({ human: 'fox', other: 'fox', wolf: 'werewolf', a: 'villager', b: 'villager' });
  game.handleExecution('other');
  assert.equal(game.state.foxAlive, true);
  assert.equal(game.state.checkWinCondition(), null);
  game.resolveNight({ attack: 'human' });
  game.handleExecution('wolf');
  assert.equal(game.state.checkWinCondition(), 'fox', '残った妖狐は人狼が全滅すると勝利');
}

{
  const game = village({ human: 'fox', other: 'fox', wolf: 'werewolf', a: 'villager', seer: 'seer' });
  game.resolveNight({ attack: 'a', divine: 'other' });
  game.state.foxAlive = false; // 古い中断データでは1匹目の死亡時点で false
  assert.equal(game.state.checkWinCondition(), 'fox', '占われなかった妖狐は人狼と村人が同数でも勝利');
}

{
  const game = village({ human: 'villager', a: 'villager', b: 'villager', wolf: 'werewolf', z: 'zombie' });
  game.handleExecution('a');
  assert.equal(game.state.checkWinCondition(), null);
  const night = game.resolveNight({ attack: 'human' });
  assert.deepEqual(night.killed, []);
  assert.equal(game.state.getEffectiveRole('human'), 'zombie', '初期配役のゾンビから感染が始まる');
  assert.equal(game.state.checkWinCondition(), 'zombie');
}

{
  const game = village({ human: 'villager', a: 'villager', b: 'villager', wolf: 'werewolf', z: 'zombie' });
  game.state.convertToZombie('a');
  game.handleExecution('z');
  game.handleExecution('a');
  assert.deepEqual(game.resolveNight({ attack: 'human' }).killed, ['human'], 'ゾンビ全滅後は感染しない');
}

{
  const game = village({ human: 'noble', slave: 'slave', wolf: 'werewolf', a: 'villager', b: 'villager' });
  game.state.killPlayer('human', 'attack');
  assert.equal(game.state.getHuman().deathCause, undefined, '身代わりで助かった貴族には死因を付けない');
  assert.equal(game.state.getPlayerById('slave').deathCause, 'slave_protection');
  game.handleExecution('human');
  assert.equal(game.state.getHuman().deathCause, 'execution');
  game.state.revivePlayer('human');
  assert.equal(game.state.getHuman().deathCause, undefined, '蘇生後は死因を消す');
}

{
  const game = village({
    human: 'silverShadow', other: 'silverShadow', wolf: 'werewolf', knight: 'knight', a: 'villager', b: 'villager',
  });
  game.resolveNight({ attack: 'human', guard: 'human' });
  assert.deepEqual(game.resolveNight({ attack: 'human' }).killed, [], '護衛された夜は耐久を消費しない');
  assert.deepEqual(game.resolveNight({ attack: 'other' }).killed, [], '別の銀色の影も初回は耐える');
  game.handleExecution('a');

  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saves = new Map();
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: key => saves.get(key) ?? null,
      setItem: (key, value) => saves.set(key, value),
    } });
    assert.ok(game.state.save());
    const restored = new GameState();
    assert.ok(restored.load());
    assert.equal(restored.getPlayerById('a').deathCause, 'execution');
    assert.deepEqual(new GameLogic(restored, new MockAI()).resolveNight({ attack: 'human' }).killed, ['human'],
      '中断しても2回目の襲撃で死亡する');
    assert.equal(restored.getHuman().deathCause, 'attack');
  } finally {
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
  }
}

{
  const game = village({ wolf: 'werewolf', human: 'redHood', a: 'villager', b: 'villager', c: 'villager' });
  game.resolveNight({ attack: 'human' });
  assert.equal(game.state.checkWinCondition(), null);
  assert.ok(!game.state.getAlive().some(p => p.id === 'human'));
  game.handleExecution('wolf');
  assert.equal(game.state.checkWinCondition(), 'village');
  assert.ok(game.state.getAlive().some(p => p.id === 'human'), '人狼の全滅で仮死中の赤ずきんが復活する');
}

{
  const game = village({ wolf: 'werewolf', mad: 'madman', human: 'cursed', a: 'villager', b: 'villager' });
  game.resolveNight({ attack: 'human' });
  assert.deepEqual(game.state.getAliveWerewolves().map(p => p.id), ['wolf', 'human']);
  assert.equal(game.state.checkWinCondition(), 'werewolf', '襲撃で人狼に変わった人も同数判定に含む');
}

{
  const game = village({ wolf: 'bigWolf', mad: 'madman', trap: 'trapper', human: 'villager' });
  assert.equal(game.state.getAliveWerewolfTeam().length, 2);
  assert.equal(game.state.checkWinCondition(), null, '大狼と狂人のうち襲撃できるのは一人だけ');
  assert.deepEqual(game.resolveNight({ attack: 'human', trap: 'human' }).killed, ['wolf']);
  assert.equal(game.state.checkWinCondition(), 'village');
}

// 乱数は固定し、発言前の演出待ちだけ省く。
const random = Math.random;
const timeout = globalThis.setTimeout;
try {
  Math.random = () => 0;
  globalThis.setTimeout = fn => queueMicrotask(fn);
  const game = village({
    human: 'villager', seer: 'seer', sage: 'sage', fake: 'fakeSeer',
    medium: 'medium', wolf: 'werewolf', big: 'bigWolf', mad: 'madman',
  });
  const talk = id => game.getAiStatement(game.state.getPlayerById(id));
  const vote = (id, candidates = null) =>
    game.ai.getVote(game.state.getPlayerById(id), game.getVoteTargets(id, candidates), game.state);
  game.state.executedToday = 'mad';
  game.handleExecution('mad');
  game.resolveNight({ divine: 'wolf', sageDiv: 'big', fakeDivine: 'wolf' });
  game.state.day++;
  assert.match(await talk('seer'), /wolfさん.*【人狼】/);
  assert.match(await talk('sage'), /賢者.*bigさん.*【大狼】/);
  assert.match(await talk('fake'), /wolfさん.*【村人】/);
  assert.match(await talk('medium'), /霊能.*【村人】/);
  assert.equal(await vote('seer'), 'wolf', '占い師は自分が黒判定した人を優先する');
  assert.equal(await vote('seer', ['human', 'big']), 'human', '決選候補外の人には投票しない');
  assert.equal(await vote('fake'), 'human', '別の占い師の黒判定は使わない');
  assert.deepEqual(game.state.getPublicLog().map(entry => entry.content), ['madが処刑されました']);

  game.state.executedToday = null;
  game.resolveNight({ divine: 'big' });
  game.state.day++;
  assert.match(await talk('seer'), /bigさん.*【村人】/, '大狼の占い結果は白');
  assert.equal(await vote('seer'), 'wolf', '前々夜の判定も本人が覚えている');
  assert.doesNotMatch(await talk('medium'), /【村人】|【人狼】/, '処刑なしの翌朝は過去の判定を報告しない');
  assert.doesNotMatch(await talk('sage'), /【大狼】|【村人】|【人狼】/, '今朝の結果がなければ創作しない');

  const inherited = village({ human: 'seer', heir: 'seerApprentice', wolf: 'werewolf', a: 'villager', b: 'villager' });
  inherited.resolveNight({ attack: 'human', divine: 'wolf' });
  inherited.state.day++;
  const heir = inherited.state.getPlayerById('heir');
  const online = new OpenRouterAI('fixture', 'openai');
  const heirPrompt = () => online._buildPrompt(heir, inherited.state, '投票');
  assert.equal(inherited.state.getEffectiveRole('heir'), 'seer');
  assert.match(heirPrompt(), /占い結果: \(なし\)/, '昇格した弟子に前任者の非公開の結果を渡さない');
  assert.doesNotMatch(await inherited.getAiStatement(heir), /【人狼】|【村人】/, '弟子は本人が調べるまで報告しない');
  assert.equal(await inherited.getAiNightAction(heir), 'wolf', '前任者が占った人も未調査として扱う');
  inherited.resolveNight({ divine: 'wolf' });
  inherited.state.day++;
  assert.match(await inherited.getAiStatement(heir), /wolfさん.*【人狼】/);
  assert.match(heirPrompt(), /占い結果: wolf: 人狼/, '本人が調べた結果だけをオンラインAIに渡す');
  assert.doesNotMatch(online._buildPrompt(inherited.state.getPlayerById('a'), inherited.state, '投票'),
    /占い結果:|wolf: 人狼/, '村人のAIには占い師の非公開の結果を渡さない');

  const twoSeers = village({ human: 'seer', ai: 'seer', wolf: 'werewolf', a: 'villager', b: 'villager' });
  twoSeers.resolveNight({ divine: 'wolf' });
  twoSeers.state.day++;
  assert.doesNotMatch(await twoSeers.getAiStatement(twoSeers.state.getPlayerById('ai')), /【人狼】|【村人】/,
    '同職の別人が占った結果を漏らさない');
  assert.match(online._buildPrompt(twoSeers.state.getPlayerById('ai'), twoSeers.state, '投票'),
    /占い結果: \(なし\)/, '調べた本人が不明なときも共有の占い結果は使わない');

  // 通信は行わず応答本文だけ差し替え、発言が次の参加者の入力に渡るところまで確認する。
  const { state } = village({ human: 'villager', ai: 'villager', other: 'villager', wolf: 'werewolf', mad: 'madman' });
  const speaker = state.getPlayerById('ai');
  const actions = [
    () => online.getStatement(speaker, state),
    () => online.getReaction(speaker, 'どう思いますか', state),
  ];
  for (const action of actions) {
    for (const statement of [undefined, '', '   ', null, false, 1, ['秘密'], { text: '秘密' }]) {
      online._request = async () => JSON.stringify({ statement, reasoning: '秘密の判断' });
      const line = await action();
      assert.equal(typeof line, 'string');
      assert.ok(line.trim(), '発言内容を読めないときもオフラインAIが応答する');
      assert.doesNotMatch(line, /秘密|reasoning|statement/);
      state.recordStatement({ type: 'statement', sender: speaker.id, content: line });
    }
    online._request = async () => JSON.stringify({ statement: ' 公開用の発言 ', reasoning: '秘密の判断' });
    const line = await action();
    assert.equal(line, '公開用の発言');
    state.recordStatement({ type: 'statement', sender: speaker.id, content: line });
  }
  const publicPrompt = online._buildPrompt(state.getPlayerById('other'), state, '投票');
  assert.match(publicPrompt, /ai: 公開用の発言/);
  assert.doesNotMatch(publicPrompt, /秘密/);
  assert.doesNotMatch(JSON.stringify(state.getPublicLog()), /秘密/);
} finally {
  Math.random = random;
  globalThis.setTimeout = timeout;
}

// API側がキーや非公開情報をエラー本文に含めても、例外、画面向け通知、コンソールへ残さない。
{
  const original = { fetch: globalThis.fetch, error: console.error, log: console.log };
  const key = 'private-key-fixture';
  const body = 'private-body-fixture';
  const captured = [];
  const ai = new OpenRouterAI(key, 'groq');
  ai.onFailure = reason => captured.push(reason);
  try {
    console.log = console.error = (...args) => captured.push(args.map(String).join(' '));
    globalThis.fetch = async () => new Response(`model_decommissioned ${key} ${body}`, { status: 400 });
    assert.equal(await OpenRouterAI.testConnection(key, 'groq'), 'failed');
    await assert.rejects(ai._request([]), error => {
      captured.push(error.message);
      return error.status === 400 && error.message.includes('オンラインAIのモデルが使えない');
    });
    assert.ok(captured.some(line => line.includes('HTTP 400')));
    globalThis.fetch = async () => Response.json({ error: `${key} ${body}`, choices: [] });
    await assert.rejects(ai._request([]), error => {
      captured.push(error.message);
      return true;
    });
    globalThis.fetch = async () => { throw new TypeError(`invalid header ${key}`); };
    assert.equal(await OpenRouterAI.testConnection(key, 'groq'), 'failed');
    await assert.rejects(ai._request([]), error => {
      captured.push(error.message);
      return true;
    });
    assert.ok(captured.every(line => !line.includes(key) && !line.includes(body)));
  } finally {
    globalThis.fetch = original.fetch;
    console.error = original.error;
    console.log = original.log;
  }
}

console.log('標準5〜20人村の決着・調査役の報告・AIの公開発言と非公開情報の分離を確認しました');
