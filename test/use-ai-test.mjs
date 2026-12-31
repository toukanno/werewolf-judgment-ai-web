// 昼の発言ループの競合テスト。useAI を実際に描画して、応答の遅れたAIを偽タイマー代わりの手動解決で再現する。
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { useAI } from '../src/hooks/useAI.ts';
import { GameState } from '../src/game/state.js';
import { GameLogic } from '../src/game/logic.js';

const tick = () => new Promise(resolve => setImmediate(resolve));

function mountWith(gameLogic, alive, state) {
  let ai;
  renderToString(createElement(() => {
    ai = useAI({
      gameState: state ?? { getAlive: () => alive, getEffectiveRole: id => (id === 'w' ? 'werewolf' : 'seer') },
      gameLogic,
      addMessage: () => {}, setAiSpeaking: () => {}, setSpeakerIndex: () => {}, addSystemMessage: () => {},
    });
    return null;
  }));
  return ai;
}

{
  const state = new GameState();
  state.players = ['witch', 'werewolf', 'villager', 'housekeeper', 'seer'].map((role, i) => ({
    id: role, role, name: ['エリ', 'ハル', 'ケイ', 'カナ', 'サキ'][i], isAlive: true, isHuman: role === 'villager',
  }));
  const logic = new GameLogic(state, { getNightAction: async () => 'villager' });
  const ai = mountWith(logic, null, state);
  const actors = {};
  const first = await ai.getAiNightActions(actors);
  assert.equal(first.witchRevive, 'villager');
  assert.equal(actors.witchRevive, 'witch');
  assert.equal(actors.housekeep, 'housekeeper');
  assert.deepEqual(logic.resolveNight(first, actors).killed, []);
  assert.deepEqual(state.getPlayerById('housekeeper').readings.villager.visitors, ['witch', 'werewolf', 'seer']);
  state.day = 2;
  assert.equal((await ai.getAiNightActions()).witchPoison, undefined);
  state.recordStatement({ sender: 'seer', type: 'statement', content: '【占い師CO】ハルさんは【人狼】でした。' });
  const second = await ai.getAiNightActions(actors);
  assert.equal(second.witchPoison, 'werewolf');
  assert.equal(actors.witchPoison, 'witch');
  state.getPlayerById('witch').isHuman = true;
  assert.equal((await ai.getAiNightActions()).witchPoison, undefined);
  console.log('✓ 魔女AIの蘇生と公開情報からの毒薬判断、家政婦の訪問記録');
}

function mount() {
  const messages = [];
  const speaking = [];
  const pending = [];
  const ask = p => new Promise(resolve => pending.push({ id: p.id, resolve }));
  const alive = [{ id: 'a', name: 'A', isHuman: false }];
  let ai;
  renderToString(createElement(() => {
    ai = useAI({
      gameState: { getAlive: () => alive },
      gameLogic: { getAiStatement: ask, getAiReaction: ask },
      addMessage: message => messages.push(message.content),
      setAiSpeaking: value => speaking.push(value),
      setSpeakerIndex: () => {},
      addSystemMessage: () => {},
    });
    return null;
  }));
  return { ai, messages, speaking, pending };
}

{
  const { ai, messages, speaking, pending } = mount();
  const firstDay = ai.runAiStatements();
  ai.cancel(); // 投票に進む
  const secondDay = ai.runAiStatements();
  await tick();
  pending[0].resolve('1日目の返事');
  await firstDay;
  assert.deepEqual(messages, [], '前の日の遅れた返事は、次の日の発言にならない');
  assert.equal(speaking.at(-1), true, '前の日の終了で、今の日の「発言中」を消さない');
  pending[1].resolve('2日目の返事');
  await secondDay;
  assert.deepEqual(messages, ['2日目の返事']);
  assert.equal(speaking.at(-1), false);
}

{
  const { ai, messages, pending } = mount();
  const reaction = ai.getAiReactions('こんにちは');
  ai.cancel();
  const nextDay = ai.runAiStatements();
  await tick();
  pending[0].resolve('遅れた反応');
  await reaction;
  assert.deepEqual(messages, [], '投票に進んだあとの反応は捨てる');
  pending[1].resolve('朝の発言');
  await nextDay;
  assert.deepEqual(messages, ['朝の発言']);
}

{
  const alive = ['a', 'b', 'w'].map(id => ({ id, name: id, isHuman: false }));
  const asked = [];
  const ai = mountWith({
    ai: {
      getVote: async p => {
        asked.push(p.id);
        if (p.id === 'b') throw new Error('接続失敗');
        return p.id === 'a' ? 'w' : 'a';
      },
    },
    getVoteTargets: voter => alive.filter(p => p.id !== voter),
    getAiNightAction: async p => {
      if (p.id === 'a') throw new Error('接続失敗');
      return 'b';
    },
  }, alive);
  const logError = console.error;
  console.error = () => {};
  const votes = await ai.getAiVotes(null);
  const night = await ai.getAiNightActions();
  console.error = logError;
  assert.equal(votes.a, 'w');
  assert.equal(votes.w, 'a');
  assert.ok(['a', 'w'].includes(votes.b), '失敗したAIも合法な一票を持つ');
  assert.deepEqual(asked, ['a', 'b', 'w'], '一人に一回だけ聞く');
  assert.equal(night.attack, 'b', '一人の失敗で、ほかのAIの夜行動は消えない');
}

{
  // #332 投票・夜行動も、cancel 後に遅れて届いた応答は破棄する（手動解決＝仮時計）
  const alive = ['a', 'b'].map(id => ({ id, name: id, isHuman: false }));
  const asked = [];
  let resolveVote;
  const ai = mountWith({
    ai: { getVote: p => { asked.push(p.id); return p.id === 'b' ? 'a' : new Promise(r => { resolveVote = r; }); } },
    getVoteTargets: voter => alive.filter(p => p.id !== voter),
  }, alive);
  const voting = ai.getAiVotes(null);
  ai.cancel(); // 次のフェーズへ進んだ
  resolveVote('b'); // 遅れて届いた票
  assert.deepEqual(await voting, {}, 'cancel後に遅れて届いた票は採用しない');
  assert.deepEqual(asked, ['a'], '破棄後は次のAIにも聞かない');

  let resolveNight;
  const aiNight = mountWith({
    getAiNightAction: () => new Promise(r => { resolveNight = r; }),
  }, [{ id: 'a', name: 'a', isHuman: false }]);
  const night = aiNight.getAiNightActions();
  aiNight.cancel();
  resolveNight('b'); // 遅れて届いた夜行動
  assert.deepEqual(await night, {}, 'cancel後に遅れて届いた夜行動は採用しない');
  console.log('✓ #332 cancel後に遅れて届いた投票・夜行動は破棄する');
}

{
  // #335 多人数村（AI19人）で一人当たりの発言偏りを測る。
  // 昼の発言は全員ちょうど1回、反応者は座席位置によらず均等に選ばれること。
  const alive = Array.from({ length: 19 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, isHuman: false }));
  const counts = new Map(alive.map(p => [p.id, 0]));
  let ai;
  renderToString(createElement(() => {
    ai = useAI({
      gameState: { getAlive: () => alive },
      gameLogic: {
        getAiStatement: async p => { counts.set(p.id, counts.get(p.id) + 1); return '発言'; },
        getAiReaction: async p => { counts.set(p.id, counts.get(p.id) + 1); return '反応'; },
      },
      addMessage: () => {}, setAiSpeaking: () => {}, setSpeakerIndex: () => {}, addSystemMessage: () => {},
    });
    return null;
  }));
  const realRandom = Math.random;
  const realSetTimeout = globalThis.setTimeout;
  let seed = 42;
  Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  globalThis.setTimeout = fn => { fn(); return 0; };
  try {
    await ai.runAiStatements();
    assert.deepEqual([...counts.values()], Array(19).fill(1), '昼の発言は多人数でも全員ちょうど1回');
    for (const id of counts.keys()) counts.set(id, 0);
    const rounds = 3000;
    for (let i = 0; i < rounds; i++) await ai.getAiReactions('どう思う？');
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const expected = total / alive.length;
    for (const [id, count] of counts) {
      assert.ok(count > expected * 0.75 && count < expected * 1.25,
        `${id} の反応回数 ${count} が期待値 ${expected.toFixed(1)} から偏っている`);
    }
  } finally {
    Math.random = realRandom;
    globalThis.setTimeout = realSetTimeout;
  }
  console.log('✓ #335 多人数村でも発言は全員1回、反応者は座席位置によらず均等');
}

console.log('✓ #53 #57 #81 一人のAIが失敗しても、全員の票と行動がそろう');
console.log('✓ #65 #71 #84 遅れて届いた発言は次の日や次の村に混ざらない');
