// 再読込を模して GameState と発言ループを作り直す。API、ブラウザ、実時間の待機は不要。
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { ROLES, DEFAULT_PRESETS } from '../src/data/roles.js';
import { AI_PLAYERS } from '../src/data/players.js';
import { GameState } from '../src/game/state.js';
import { GameLogic } from '../src/game/logic.js';
import { OpenRouterAI } from '../src/ai/openrouter.js';
import { useAI } from '../src/hooks/useAI.ts';

Object.assign(globalThis, { ROLES, DEFAULT_PRESETS, AI_PLAYERS });
const storage = new Map();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
} });
const key = GameState.SAVE_KEY;
const read = () => {
  const game = new GameState();
  assert.equal(GameState.hasSavedGame(), true);
  assert.equal(game.load(), true);
  return game;
};
{
  const game = new GameState({ voteVisibility: 'secret' });
  game.initPlayers('テスト', 5);
  const [human, first, next] = game.players;
  const co = { sender: human.id, content: '【占いCO】占い師です！', type: 'statement' };
  game.recordStatement(co);
  game.recordStatement({ sender: first.id, content: '結果を教えてください', type: 'statement' });
  for (const type of ['vote', 'night', 'system']) {
    game.recordStatement({ ...co, type, content: '非公開の記録' });
  }
  game.recordStatement({ ...co, sender: 'system', content: '内部の役職情報' });
  game.suspendedPlayers = [human.id];
  game.recordStatement({ ...co, content: '仮死中の発言' });
  game.suspendedPlayers = [];
  game.phase = 'night';
  game.recordStatement({ ...co, content: '夜の私信' });
  game.phase = 'vote';
  assert.deepEqual(game.getPublicLog(), [
    { sender: human.name, content: co.content },
    { sender: first.name, content: '結果を教えてください' },
  ]);
  const prompt = new OpenRouterAI('fixture', 'openai')._buildPrompt(next, game, '投票');
  assert.ok(prompt.includes(co.content) && prompt.includes('結果を教えてください'));
  assert.doesNotMatch(prompt, /非公開の記録|内部の役職情報|夜の私信/);
  console.log('✓ 公開したCOとAI発言だけが最近の議論に加わる');
}

const original = new GameState({ voteVisibility: 'secret' });
original.initPlayers('テスト', 5);
const [, a, b, c, d] = original.players;
const messages = [{
  id: 'm1', sender: a.id, senderName: a.name, content: '朝ですね', isHuman: false, type: 'statement',
}];
assert.equal(original.save({ messages, currentSpeakerIndex: 3, apiKey: '保存しないキー' }), true);
const legacy = JSON.parse(storage.get(key));
const realSet = localStorage.setItem;
localStorage.setItem = () => { throw new Error('保存容量不足'); };
assert.equal(original.save(), false, '保存に失敗した場合は中断できないと画面に返す');
localStorage.setItem = realSet;
const day = read();
assert.deepEqual(day.messages, messages, '画面の発言を復元する');
assert.equal(day.currentSpeakerIndex, 3);
assert.ok(!storage.get(key).includes('保存しないキー'));

const speakers = [];
const shown = [];
let cursor = day.currentSpeakerIndex;
let ai;
renderToString(createElement(() => {
  ai = useAI({
    gameState: day,
    gameLogic: { getAiStatement: async player => { speakers.push(player.id); return { text: '変形応答' }; } },
    addMessage: msg => shown.push(msg), setAiSpeaking: () => {}, addSystemMessage: () => {},
    setSpeakerIndex: index => { cursor = index; },
  });
  return null;
}));
await ai.runAiStatements(day.currentSpeakerIndex);
assert.deepEqual(speakers, [d.id], '発言済みのAIが再び話さない');
assert.equal(typeof shown[0].content, 'string', '不正なAI応答をReactの子要素に渡さない');
assert.equal(cursor, 4);
await ai.runAiStatements(cursor);
assert.equal(speakers.length, 1, '最後の発言の後に再開しても重複しない');

day.phase = 'vote';
day.save({ messages, runoffIds: [a.id, b.id] });
const vote = read();
assert.equal(vote.phase, 'vote');
assert.equal(vote.rules.voteVisibility, 'secret');
assert.deepEqual(new GameLogic(vote).getVoteTargets('human', vote.runoffIds).map(p => p.id),
  [a.id, b.id], '決選投票は同票者だけで再開');
vote.phase = 'night';
vote.executedToday = c.id;
vote.killPlayer(c.id, 'execution');
vote.save({ messages });
const night = read();
assert.equal(night.executedToday, c.id);
assert.equal(night.getPlayerById(c.id).isAlive, false);
assert.equal(night.runoffIds, null);
night.startNextDay();
const nextDay = read();
assert.equal(nextDay.currentSpeakerIndex, -1, '翌日は昼の案内から開始');
assert.equal(nextDay.executedToday, null);
nextDay.isGameOver = true;
nextDay.save();
assert.equal(storage.has(key), false, '終局後は対戦記録を端末に残さない');

// A村を進めている間に、別タブで上書きを承諾してB村を始める。
const firstTab = new GameState();
firstTab.initPlayers('A村', 5);
assert.equal(firstTab.save(), true);
const secondTab = new GameState();
secondTab.initPlayers('B村', 7);
assert.equal(secondTab.save(), true);
const newSave = storage.get(key);
firstTab.startNextDay();
assert.equal(storage.get(key), newSave, '古いタブの朝の自動保存で別の村を消さない');
assert.equal(firstTab.save(), false, '古いタブの中断を保存成功と扱わない');
assert.equal(firstTab.saveConflict, true);
firstTab.isGameOver = true;
firstTab.save();
assert.equal(storage.get(key), newSave, '古いタブの終局で別の村を消さない');
assert.equal(read().getHuman().name, 'B村');

// 同じ村を別タブで再開しても、再開前の画面が上書きしない。
const resumed = read();
assert.equal(resumed.save(), true);
assert.equal(secondTab.save(), false);
resumed.isGameOver = true;
resumed.save();
assert.equal(secondTab.save(), false, '別タブで終局した村を復活させない');
assert.equal(storage.has(key), false);

// 容量回復時に以前の保存がそのままなら再試行できる。
const retry = new GameState();
retry.initPlayers('再試行', 5);
localStorage.setItem = () => { throw new Error('保存容量不足'); };
assert.equal(retry.save(), false);
assert.equal(retry.saveConflict, false);
localStorage.setItem = realSet;
assert.equal(retry.save(), true);
assert.equal(read().getHuman().name, '再試行');
const neverSaved = new GameState();
neverSaved.initPlayers('容量不足', 5);
localStorage.setItem = () => { throw new Error('保存容量不足'); };
assert.equal(neverSaved.save(), false);
localStorage.setItem = realSet;
neverSaved.isGameOver = true;
neverSaved.save();
assert.equal(read().getHuman().name, '再試行', '一度も保存できなかった村は直前の村を削除しない');
console.log('✓ 別タブの新規対戦・再開・終局を保護し、容量回復後は保存を再試行できる');

// 追加項目のない旧版を読める。途中で壊れた保存は再開対象にしない。
delete legacy.sessionId;
delete legacy.messages;
delete legacy.currentSpeakerIndex;
delete legacy.runoffIds;
storage.set(key, JSON.stringify(legacy));
assert.deepEqual(read().messages, []);
assert.equal(read().currentSpeakerIndex, -1);
const loadedLegacy = read();
assert.equal(loadedLegacy.save(), true, '旧版のセーブからも再開後に書き込める');
for (const broken of ['{', JSON.stringify({ ...legacy, phase: 'unknown' }),
  JSON.stringify({ ...legacy, players: [a, b, c, d] })]) {
  storage.set(key, broken);
  assert.equal(GameState.hasSavedGame(), false);
  assert.equal(new GameState().load(), false);
  assert.equal(storage.get(key), broken, '再開可否の確認で元のデータを削除しない');
}
console.log('✓ 端末に記録した昼の発言順、決選投票、夜の処刑結果、旧版と終局の扱い');

// 旧版（version 1・2）のセーブも、追加項目を既定値で補って復元し試合を完走できる。
for (const version of [1, 2]) {
  const old = new GameState();
  old.initPlayers('旧村', 5);
  old.players.forEach((p, i) => { p.role = i === 1 ? 'werewolf' : 'villager'; });
  assert.equal(old.save(), true);
  const data = JSON.parse(storage.get(key));
  data.version = version;
  for (const field of ['sessionId', 'rules', 'messages', 'runoffIds', 'currentSpeakerIndex',
    'framed', 'sickWolves', 'suspendedPlayers', 'witchPotions', 'healTargets']) delete data[field];
  storage.set(key, JSON.stringify(data));
  const resumed = read();
  assert.deepEqual(resumed.messages, []);
  assert.deepEqual(resumed.witchPotions, { revive: true, poison: true });
  resumed.killPlayer(resumed.players[1].id, 'execution');
  assert.equal(resumed.checkWinCondition(), 'village', `version ${version} のセーブから完走できる`);
  resumed.save();
  assert.equal(storage.has(key), false, '完走後は旧版セーブも端末に残さない');
}
// 未知の将来版は読まない。
{
  const future = new GameState();
  future.initPlayers('未来村', 5);
  assert.equal(future.save(), true);
  const data = JSON.parse(storage.get(key));
  data.version = GameState.SAVE_VERSION + 1;
  storage.set(key, JSON.stringify(data));
  assert.equal(GameState.hasSavedGame(), false);
  assert.equal(new GameState().load(), false);
}
console.log('✓ 旧版セーブ（version 1・2）の復元と試合完走、未知の将来版の拒否');
