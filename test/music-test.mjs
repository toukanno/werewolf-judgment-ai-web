import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { music, MusicPlayer, selectTrack, readVolume, saveVolume } from '../src/audio/music.ts';

for (const name of Object.keys(music)) {
  assert.ok(statSync(new URL('../public/bgm/' + name + '.mp3', import.meta.url)).size > 0);
}
assert.deepEqual(['title', 'lobby', 'guide'].map(screen => selectTrack(screen, 'day', false)),
  ['manor', 'manor', 'manor']);
assert.deepEqual(['day', 'vote', 'night'].map(phase => selectTrack('game', phase, false)),
  ['council', 'verdict', 'midnight']);
assert.equal(selectTrack('result', 'vote', true), 'dawn');
assert.equal(selectTrack('result', 'night', false), 'embers');

let stored;
globalThis.localStorage = { getItem: () => stored, setItem: (_, value) => { stored = value; } };
assert.equal(readVolume(), 45);
for (const volume of [0, 7, 100]) {
  saveVolume(volume);
  assert.equal(readVolume(), volume);
}
stored = '101';
assert.equal(readVolume(), 45);
Object.defineProperty(globalThis, 'localStorage', { get() { throw Error('storage disabled'); } });
saveVolume(20);
assert.equal(readVolume(), 45);

// Keep audio time and decoding under test control. No physical sound device required.
const tick = () => new Promise(resolve => setImmediate(resolve));
const requests = [], starts = [], statuses = [];
let rejectResume = false;
let context;
let finishDecoding;
globalThis.fetch = async url => {
  requests.push(url);
  return { ok: true, arrayBuffer: async () => url };
};
globalThis.AudioContext = class {
  currentTime = 1;
  state = 'suspended';
  constructor() { context = this; }
  async resume() {
    if (rejectResume) throw Error('blocked');
    this.state = 'running';
  }
  async suspend() { this.state = 'suspended'; }
  async close() { this.state = 'closed'; }
  async decodeAudioData(name) {
    if (name.endsWith('/council.mp3')) await new Promise(resolve => { finishDecoding = resolve; });
    return name;
  }
  createBufferSource() {
    return {
      connect: node => node, disconnect() {},
      start() { starts.push(this); },
      stop(at) { this.stopAt = at; },
    };
  }
  createGain() {
    return {
      connect() {}, disconnect() {},
      gain: { setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} },
    };
  }
};

const player = new MusicPlayer(status => statuses.push(status));
player.select('manor');
player.start('manor', 0);
assert.equal(requests.length, 0, '操作前や消音時には読み込まない');
rejectResume = true;
player.start('manor', 45);
await tick();
assert.equal(statuses.at(-1), 'error');
rejectResume = false;
player.start('manor', 45);
await tick();
assert.equal(statuses.at(-1), 'playing');
const count = requests.length;
player.select('manor');
player.setVolume(30);
assert.equal(requests.length, count, '音量調整と同一曲の再指定では再生位置を維持');
player.setHidden(true);
assert.equal(context.state, 'suspended');
player.setHidden(false);
assert.equal(context.state, 'running');
player.select('council');
await tick();
assert.ok(starts.at(-1).stopAt > context.currentTime, '前の曲をフェードアウトする');
player.select('verdict');
await tick();
finishDecoding();
await tick();
assert.ok(!starts.some(source => source.buffer.endsWith('/council.mp3')), '古いデコード結果を捨てる');
assert.equal(starts.at(-1).loop, true);
const firstPass = requests.length;
player.setHidden(true);
player.select('midnight');
player.select('council');
player.select('manor');
assert.equal(requests.length, firstPass, '非表示中に進んだ場面は取得しない');
player.setHidden(false);
await tick();
assert.ok(starts.at(-1).buffer.endsWith('/manor.mp3'));
assert.equal(requests.length, firstPass, '再生実績のある曲は再取得しない');
player.setHidden(true);
player.select('midnight');
player.setVolume(0);
player.setHidden(false);
assert.equal(statuses.at(-1), 'idle');
player.select('midnight');
assert.ok(!requests.some(url => url.endsWith('/midnight.mp3')));
player.start('dawn', 45);
await tick();
assert.equal(starts.at(-1).loop, false, '終局の曲は一度だけ');
starts.at(-1).onended();
assert.equal(statuses.at(-1), 'ended');
player.dispose();
assert.equal(context.state, 'closed');

let corrupt = true;
const retry = new MusicPlayer(status => statuses.push(status));
const before = requests.length;
const decode = globalThis.AudioContext.prototype.decodeAudioData;
globalThis.AudioContext.prototype.decodeAudioData = async function(name) {
  if (corrupt) throw new Error('invalid audio file');
  return decode.call(this, name);
};
retry.start('manor', 30);
await tick();
assert.equal(statuses.at(-1), 'error');
corrupt = false;
retry.start('manor', 30);
await tick();
assert.equal(requests.length, before + 2, 'デコード失敗時は再試行でダウンロードし直す');
assert.equal(statuses.at(-1), 'playing');
retry.dispose();
globalThis.AudioContext.prototype.decodeAudioData = decode;

// A single media element is reused where Web Audio isn't available.
delete globalThis.AudioContext;
let audio;
globalThis.Audio = class {
  constructor() { audio = this; }
  paused = true;
  async play() { this.paused = false; }
  pause() { this.paused = true; }
  removeAttribute() {}
};
player.start('council', 15);
await tick();
assert.equal(audio.volume, 0.15);
assert.equal(audio.loop, true);
player.setHidden(true);
player.select('midnight');
assert.equal(audio.paused, true);
player.setHidden(false);
await tick();
assert.equal(audio.src, '/bgm/midnight.mp3');
assert.equal(audio.paused, false);
audio.pause();
audio.currentTime = 0;
audio.onseeked();
await tick();
assert.equal(audio.paused, false, 'ループの先頭で止まるWebKitでも再開する');
player.setHidden(true);
audio.onseeked();
assert.equal(audio.paused, true, 'バックグラウンドでは再開しない');
player.setHidden(false);
player.select('embers');
assert.equal(audio.loop, false);
player.dispose();
assert.ok(audio.paused);
console.log('✓ BGMの選曲、消音、復帰、再試行、遅延読み込み、代替再生');
