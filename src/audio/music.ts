import type { GamePhase, Screen } from '../types';

export const music = {
  manor: { title: '月下の招待状', loop: true },
  council: { title: '窓辺の証言', loop: true },
  verdict: { title: '最後の一票', loop: true },
  midnight: { title: '霧に潜むもの', loop: true },
  dawn: { title: '夜明けの鐘', loop: false },
  embers: { title: '消えた灯り', loop: false },
};
export type Track = keyof typeof music;
export type Playback = 'idle' | 'loading' | 'playing' | 'ended' | 'error';

const phases = { day: 'council', vote: 'verdict', night: 'midnight' } as const;

export function selectTrack(screen: Screen, phase: GamePhase, won: boolean): Track {
  if (screen === 'game') return phases[phase];
  if (screen === 'result') return won ? 'dawn' : 'embers';
  return 'manor';
}

const storageKey = 'werewolf.bgm.v1';
export function readVolume() {
  try {
    const value = localStorage.getItem(storageKey);
    if (value && /^(?:100|[1-9]?\d)$/.test(value)) return Number(value);
  } catch { /* Storage can be disabled. */ }
  return 45;
}

export function saveVolume(value: number) {
  try { localStorage.setItem(storageKey, String(value)); } catch { /* Session only. */ }
}

// Use one clock for gapless loops and fades, including on browsers with fixed media volume.
export class MusicPlayer {
  private context?: AudioContext;
  private master?: GainNode;
  // Keep only the six compressed tracks (4.4 MB total), not their decoded PCM.
  private files = new Map<Track, ArrayBuffer>();
  private pending?: Track;
  private request?: AbortController;
  private voice?: { source: AudioBufferSourceNode; gain: GainNode };
  private track?: Track;
  private volume = 0;

  private report: (status: Playback) => void;
  private media?: HTMLAudioElement;
  private hidden = false;
  private resume?: Promise<void>;

  constructor(report: (status: Playback) => void) {
    this.report = report;
  }

  // Only called from a user gesture. Screen changes alone never unlock audio.
  start(track: Track, volume: number) {
    if (!volume) return;
    try {
      if (!this.context && !this.media) {
        if (typeof AudioContext === 'undefined') {
          // Some embedded browsers support MP3 playback but have no Web Audio API.
          this.media = new Audio();
          this.media.onseeked = () => {
            // Some WebKit builds seek to the start of a loop but stay paused.
            const audio = this.media;
            if (audio?.loop && audio.paused && audio.currentTime === 0 &&
                this.track && this.volume && !this.hidden) this.playMedia(audio);
          };
          this.media.onended = () => {
            if (this.media?.ended && this.track) {
              this.track = undefined;
              this.report('ended');
            }
          };
        } else {
          this.context = new AudioContext();
          this.master = this.context.createGain();
          this.master.gain.value = 0;
          this.master.connect(this.context.destination);
        }
      }
      this.setVolume(volume);
      this.setHidden(false);
      this.select(track);
    } catch {
      this.dispose();
      this.report('error');
    }
  }

  setVolume(volume: number) {
    this.volume = volume;
    if (this.media) this.media.volume = volume / 100;
    if (this.context && this.master) {
      this.master.gain.setTargetAtTime(volume / 100, this.context.currentTime, 0.018);
    }
    if (!volume) {
      this.stop(0.06);
      this.report('idle');
    }
  }

  setHidden(hidden: boolean) {
    this.hidden = hidden;
    if (!hidden && this.pending) {
      this.select(this.pending);
      if (this.media) return;
    }
    if (this.media) {
      if (hidden) this.media.pause();
      else if (this.media.paused && this.track) this.playMedia(this.media);
      return;
    }
    const ctx = this.context;
    if (!ctx || ctx.state === 'closed') return;
    if (hidden) {
      this.resume = undefined;
      void ctx.suspend().catch(() => {});
      return;
    }
    const resume = this.resume = ctx.resume();
    resume.then(() => {
      if (this.resume === resume && this.voice) this.report('playing');
    }).catch(() => {
      if (this.resume !== resume || !this.volume) return;
      this.stop(0);
      this.report('error');
    });
  }

  select(track: Track) {
    const ctx = this.context;
    if (!this.volume || this.track === track) return;
    this.stop(this.hidden ? 0 : 0.48);
    this.report('loading');
    // Spectators can go through several phases while their tab is hidden.
    if (this.hidden) {
      this.pending = track;
      return;
    }
    this.track = track;
    if (this.media) {
      this.media.loop = music[track].loop;
      this.media.src = '/bgm/' + track + '.mp3';
      if (!this.hidden) this.playMedia(this.media);
      return;
    }
    if (!ctx) return;
    const request = new AbortController();
    this.request = request;
    this.load(ctx, track, request.signal).catch(() => {
      if (!request.signal.aborted) {
        this.track = undefined;
        this.report('error');
      }
    });
  }

  private playMedia(media: HTMLAudioElement) {
    const attempt = new AbortController();
    this.request?.abort();
    this.request = attempt;
    media.play().then(() => {
      if (!attempt.signal.aborted) this.report('playing');
    }).catch(() => {
      if (attempt.signal.aborted || this.hidden) return;
      this.track = undefined;
      this.report('error');
    });
  }

  private async load(ctx: AudioContext, track: Track, signal: AbortSignal) {
    let bytes = this.files.get(track);
    if (!bytes) {
      const response = await fetch('/bgm/' + track + '.mp3', { signal });
      if (!response.ok) throw new Error('BGM unavailable');
      bytes = await response.arrayBuffer();
      if (signal.aborted) return;
    }
    // decodeAudioData detaches its input. Cache only successfully decoded files.
    const buffer = await ctx.decodeAudioData(bytes.slice(0));
    // Decoding is not abortable. The match may have entered another phase.
    if (signal.aborted) return;
    this.files.set(track, bytes);

    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    source.loop = music[track].loop;
    source.connect(gain).connect(this.master!);
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + (source.loop ? 0.55 : 0.12));
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (this.voice?.source === source) {
        this.voice = undefined;
        this.track = undefined;
        this.report('ended');
      }
    };
    source.start();
    this.voice = { source, gain };
    if (ctx.state === 'running' && !this.hidden) this.report('playing');
  }

  private stop(seconds: number) {
    this.pending = undefined;
    this.media?.pause();
    this.request?.abort();
    this.request = undefined;
    this.track = undefined;
    if (!this.voice || !this.context) return;
    const { source, gain } = this.voice;
    const now = this.context.currentTime;
    const current = gain.gain.value;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(current, now);
    gain.gain.linearRampToValueAtTime(0, now + seconds);
    source.stop(now + seconds);
    this.voice = undefined;
  }

  dispose() {
    this.stop(0);
    this.files.clear();
    this.media?.removeAttribute('src');
    this.media = undefined;
    this.resume = undefined;
    this.volume = 0;
    void this.context?.close().catch(() => {});
    this.context = this.master = undefined;
  }
}
