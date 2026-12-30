// 固定盤面でAIの発言・投票と外部へ渡す本人の情報を検証する。実際の通信は行わない。
import assert from 'node:assert/strict';
import '../src/data/roles.js';
import { GameState } from '../src/game/state.js';
import { GameLogic } from '../src/game/logic.js';
import { MockAI } from '../src/ai/mock.js';
import { OpenRouterAI } from '../src/ai/openrouter.js';

function village(roles) {
  const state = new GameState({ voteVisibility: 'secret' });
  state.players = Object.entries(roles).map(([id, role]) => ({
    id, name: id, role, style: 'cautious', isAlive: true, isHuman: id === 'human',
  }));
  const game = new GameLogic(state, new MockAI());
  const player = id => state.getPlayerById(id);
  const say = id => game.getAiStatement(player(id));
  const vote = (id, candidates = null) =>
    game.ai.getVote(player(id), game.getVoteTargets(id, candidates), state);
  const online = new OpenRouterAI('fixture', 'openai');
  const prompt = id => online._buildPrompt(player(id), state, '投票');
  return { state, game, player, say, vote, online, prompt };
}

const random = Math.random;
const timeout = globalThis.setTimeout;
try {
  globalThis.setTimeout = fn => queueMicrotask(fn);
  Math.random = () => 0.99; // 口癖が出る場合でも、COのタグは文頭に残す。
  const { state, game, player, say, vote, prompt } = village({
    human: 'villager', seer: 'seer', sage: 'sage', detective: 'detective',
    knight: 'paladin', medium: 'medium', mad: 'madman', wolf: 'werewolf', big: 'bigWolf',
    other: 'villager',
  });
  game.resolveNight({ divine: 'big', sageDiv: 'big', investigate: 'wolf', paladinCheck: 'mad' });
  state.day++;
  assert.match(await say('seer'), /^【占い師CO】.*bigさん.*【村人】/);
  assert.match(await say('sage'), /^【賢者CO】.*bigさん.*【大狼】/);
  assert.match(await say('detective'), /^【名探偵CO】.*wolfさん.*【人狼】/);
  assert.match(await say('knight'), /^【聖騎士CO】.*madさん.*【人狼陣営】/);
  assert.match(await say('mad'), /^【占い師CO】/, '狂人の騙りは残す');
  assert.doesNotMatch(await say('medium'), /【霊能者CO】/, '処刑なしのため判定なし');
  assert.deepEqual(state.getPublicLog(), [], '調査しただけでは村全体に結果を渡さない');
  assert.equal(player('other').readings, undefined);
  assert.equal(await vote('sage'), 'big');
  assert.equal(await vote('detective'), 'wolf');
  assert.equal(await vote('knight'), 'mad');
  assert.equal(await vote('seer', ['human', 'big']), 'human', '占い師は他人の大狼判定を使わない');
  assert.equal(await vote('sage', ['human', 'wolf']), 'wolf', '候補外の大狼には投票できない');
  Math.random = () => 0;
  assert.equal(await vote('other', ['wolf', 'big', 'human']), 'human', '村人は他人の判定を参照しない');
  Math.random = () => 0.99;
  assert.equal(await game.ai.getNightAction(player('detective'), [player('human'), player('wolf')], state),
    'human', '名探偵は未調査の候補を優先');

  game.handleExecution('other');
  state.executedToday = 'other';
  game.resolveNight({ divine: 'human', sageDiv: 'mad', investigate: 'human', paladinCheck: 'human' });
  state.day++;
  assert.match(await say('medium'), /^【霊能者CO】.*【村人】/, '最初の処刑が2日目でもCO');
  assert.match(await say('knight'), /^【聖騎士CO】.*humanさん.*【人狼陣営ではない】/);
  assert.equal(await vote('sage'), 'big', '賢者は狂人より既知の襲撃狼を優先');
  assert.equal(await vote('detective'), 'wolf', '前々夜の判定を覚えている');
  assert.equal(await vote('seer', ['human', 'big']), 'big', '白しか残らない決選では白にも投票できる');
  Math.random = () => 0;
  assert.equal(await vote('detective', ['human', 'mad']), 'mad', '決選で既知の市民陣営を避ける');
  assert.match(await say('mad'), /^【占い師CO】humanさんは【村人】/, '3日目以降の騙りも宣言を明示');

  assert.match(prompt('seer'), /占い結果: big: 村人/);
  assert.match(prompt('medium'), /霊能結果: other: 村人（2日目の夜）/);
  assert.match(prompt('sage'), /賢者の調査結果: big: 大狼.*mad: 狂人/);
  assert.match(prompt('detective'), /名探偵の調査結果: wolf: 人狼.*human: 市民/);
  assert.match(prompt('knight'), /聖騎士の判定: mad: 人狼陣営.*human: 人狼陣営ではない/);
  assert.doesNotMatch(prompt('knight'), /狂人|市民|大狼|名探偵/);
  assert.doesNotMatch(prompt('human'), /占い結果|霊能結果|調査結果|聖騎士の判定/);
  state.roleOverrides.big = 'villager';
  assert.match(prompt('sage'), /big: 大狼/, '以前に知った役職は現在の状態で上書きしない');
  state.roleOverrides.sage = 'detective';
  assert.match(prompt('sage'), /名探偵の調査結果: \(なし\)/, '同じ精度の調査でも別の役職から記録を持ち越さない');
  assert.doesNotMatch(prompt('sage'), /大狼|狂人/);

  const duplicate = village({ human: 'detective', ai: 'detective', wolf: 'werewolf', a: 'villager' });
  duplicate.game.resolveNight({ investigate: 'wolf' });
  duplicate.state.day++;
  assert.equal(duplicate.player('ai').readings, undefined, '別の名探偵の情報を共有しない');
  assert.doesNotMatch(await duplicate.say('ai'), /【名探偵CO】/);

  const house = village({
    human: 'villager', keeper: 'housekeeper', wise: 'wiseWolf', scout: 'seer',
    other: 'villager', wolf: 'werewolf', witch: 'witch',
  });
  house.game.resolveNight({ divine: 'human', attack: 'human', housekeep: 'human' },
    { divine: 'scout', attack: 'wise', housekeep: 'keeper' });
  house.state.day = 2;
  assert.equal(house.player('wise').readings.human.result, 'villager');
  assert.equal(await house.say('keeper'), '【家政婦CO】昨晩、humanさんの家で見かけたのはwiseさん、scoutさんです。');
  assert.doesNotMatch(await house.say('wise'), /賢狼|【市民】|役職|家政婦/);
  assert.doesNotMatch(await house.say('other'), /家政婦CO|見かけ/);
  house.state.day++;
  assert.doesNotMatch(await house.say('keeper'), /家政婦CO|見かけ/, '古い訪問者情報を繰り返さない');
  house.game.resolveNight({ housekeep: 'other' }, { housekeep: 'keeper' });
  house.state.day++;
  assert.match(await house.say('keeper'), /^【家政婦CO】.*otherさん.*誰も見かけません/);
  assert.match(house.prompt('keeper'), /家ごとの訪問者: human: wise・scout.*other: 訪問者なし/);
  assert.doesNotMatch(house.prompt('keeper'), /賢狼|人狼(?!ゲーム)|占い師|襲撃|市民|魔女/);
  assert.match(house.prompt('wise'), /人狼仲間: wolf/);
  assert.match(house.prompt('wise'), /襲撃時に知った役職: human: 市民/);
  assert.match(house.prompt('wise'), /発言で公開しないでください/);
  assert.doesNotMatch(house.prompt('wolf'), /襲撃時に知った役職|家ごとの訪問者/);
  house.state.roleOverrides.wise = 'werewolf';
  assert.doesNotMatch(house.prompt('wise'), /賢狼|襲撃時に知った役職|human: 市民/);

  let task;
  house.online._request = async ([message]) => {
    task = message.content;
    return JSON.stringify({ target: 'other' });
  };
  for (const [id, action] of [['witch', /蘇生薬で助ける相手/], ['keeper', /訪問者を調べる家/]]) {
    const targets = house.game.getNightTargets(id);
    assert.equal(await house.online.getNightAction(house.player(id), targets, house.state), 'other');
    assert.match(task, action);
    assert.doesNotMatch(task, /襲撃時に知った役職/);
  }

  const night = village({ human: 'villager', guard: 'knight', citizen: 'villager', wolf: 'werewolf' });
  night.game.resolveNight({ attack: 'human' });
  night.state.day++;
  for (const [id, lines] of [['guard', night.game.ai.knightStatements], ['citizen', night.game.ai.villageStatements]]) {
    for (let i = 0; i < lines.length; i++) {
      const values = id === 'guard' ? [0, 0.99, i / lines.length] : [0, i / lines.length];
      Math.random = () => values.shift() ?? 0;
      assert.doesNotMatch(await night.say(id), /昨晩は平和|なぜあの人に入れた|さんに投票し|さんに票を集め/);
    }
  }
} finally {
  Math.random = random;
  globalThis.setTimeout = timeout;
}

console.log('AIのCO、投票・調査先、匿名投票時の発言、オンラインAIに渡す本人の判定を確認しました');
