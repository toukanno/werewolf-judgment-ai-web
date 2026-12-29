// 昼の発言ループの競合テスト。useAI を実際に描画して、応答の遅れたAIを偽タイマー代わりの手動解決で再現する。
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { useAI } from '../src/hooks/useAI.ts';

const tick = () => new Promise(resolve => setImmediate(resolve));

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

console.log('✓ #65 #71 #84 遅れて届いた発言は次の日や次の村に混ざらない');
