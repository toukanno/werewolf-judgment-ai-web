import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { MusicPlayer, music, readVolume, saveVolume } from '../audio/music';
import type { Playback, Track } from '../audio/music';

export function useMusic(track: Track) {
  const [volume, setVolume] = useState(readVolume);
  const lastVolume = useRef(volume || 45);
  const [status, setStatus] = useState<Playback>('idle');
  const [player] = useState(() => new MusicPlayer(setStatus));

  useEffect(() => {
    const update = () => player.setHidden(document.hidden);
    const pause = () => player.setHidden(true);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pagehide', pause);
    window.addEventListener('pageshow', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('pageshow', update);
      player.dispose();
    };
  }, [player]);

  useEffect(() => player.select(track), [player, track]);

  function changeVolume(value: number) {
    if (value) lastVolume.current = value;
    setVolume(value);
    saveVolume(value);
    if (value && (status === 'idle' || status === 'error')) player.start(track, value);
    else player.setVolume(value);
  }

  return {
    volume, status, track, changeVolume,
    start: (initial = track) => player.start(initial, volume),
    toggle: () => changeVolume(volume ? 0 : lastVolume.current),
  };
}

export const MusicContext = createContext<ReturnType<typeof useMusic> | null>(null);

export function MusicButton({ onPause }: { onPause?: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sound = useContext(MusicContext)!;
  const { volume, status, track } = sound;
  const retry = status === 'error';
  const stateLabel = !volume ? '消音中' : {
    idle: 'ゲーム開始時に再生', loading: '読み込み中', playing: '再生中',
    ended: '再生終了', error: '再生できませんでした',
  }[status];
  return (
    <>
      <button type="button" className="music-button"
        aria-label={(onPause ? 'BGM・中断' : 'BGM設定') + '（' + stateLabel + '）'}
        aria-haspopup="dialog" title={onPause ? 'BGM・中断' : 'BGM設定'}
        onClick={() => dialog.current?.showModal()}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 9h4l5-4v14l-5-4H3z" />
          {volume ? <path d="M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" />
            : <path d="m16 9 6 6m0-6-6 6" />}
        </svg>
        <span>BGM</span>{retry && <b>!</b>}
      </button>
      <dialog className="music-panel" ref={dialog} aria-labelledby="music-title"
        onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
        <div>
          <header>
            <h2 id="music-title">BGM設定</h2>
            <button type="button" className="music-close" aria-label="閉じる" onClick={() => dialog.current?.close()}>×</button>
          </header>
          <div className="music-current">
            <span>{music[track].title}</span>
            <small role="status">{stateLabel}</small>
          </div>
          <div className="music-level">
            <label htmlFor="music-volume">音量</label>
            <input id="music-volume" type="range" min="0" max="100" value={volume}
              aria-valuetext={volume + '%'} onChange={event => sound.changeVolume(event.target.valueAsNumber)} />
            <span>{volume}%</span>
          </div>
          <div className="music-actions">
            <button type="button" className="btn" onClick={sound.toggle}>
              {volume ? '消音する' : '消音を解除'}
            </button>
            {volume > 0 && (status === 'idle' || retry || status === 'ended') && (
              <button type="button" className="btn btn-primary" onClick={() => sound.start()}>
                {retry ? '再試行' : status === 'ended' ? 'もう一度聴く' : '試聴する'}
              </button>
            )}
          </div>
          {onPause && (
            <div className="music-pause">
              <button type="button" className="btn" onClick={onPause}>保存してタイトルへ</button>
              <small>再開後はオフラインAIで対戦します</small>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}
