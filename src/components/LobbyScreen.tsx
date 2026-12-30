import { Portrait } from './Portrait';
import { MusicButton } from './MusicButton';
import { useState, useCallback, useRef } from 'react';
import { OpenRouterAI } from '../ai/openrouter.js';
import type { GameConfig, ApiProvider, RoomRules } from '../types';
import { DEFAULT_ROOM_RULES } from '../game/rules.js';
// @ts-ignore
import { ROLES, DEFAULT_PRESETS, ROLE_CATEGORIES, TEAM_INFO, validateComposition, getCompositionText } from '../data/roles.js';

interface Props {
  onStartGame: (config: GameConfig) => void;
  onBack: () => void;
}

const tieBreakOptions = [
  { value: 'runoff', label: '決選投票', description: '最多得票者だけで1回再投票し、再び同票なら抽選します。' },
  { value: 'random', label: '抽選', description: '最多得票者の中から抽選で処刑します。' },
  { value: 'skip', label: '処刑なし', description: '同票なら誰も処刑せず、夜に進みます。' },
] as const;

const voteVisibilityOptions = [
  { value: 'public', label: '公開', description: '集計後に誰が誰に投票したかを表示します。' },
  { value: 'secret', label: '匿名', description: '集計後に候補ごとの得票数だけを表示します。' },
] as const;

export function LobbyScreen({ onStartGame, onBack }: Props) {
  const [playerName, setPlayerName] = useState('');
  const [playerCount, setPlayerCount] = useState(7);
  const [preset, setPreset] = useState<'standard' | 'advanced' | 'custom'>('standard');
  const [customComposition, setCustomComposition] = useState<Record<string, number>>(() => DEFAULT_PRESETS[playerCount].composition);
  const [apiProvider, setApiProvider] = useState<ApiProvider>('none');
  const [apiKey, setApiKey] = useState('');
  const [testStatus, setTestStatus] = useState<string>('');
  const testId = useRef(0);
  const [rules, setRules] = useState<RoomRules>(DEFAULT_ROOM_RULES);

  const getComposition = useCallback(() => {
    if (preset === 'custom') return customComposition;
    const base = DEFAULT_PRESETS[playerCount].composition;
    if (preset === 'standard') return base;
    const extraRole = playerCount === 5 ? 'knight' : base.fox ? 'madman' : 'fox';
    return { ...base, villager: base.villager - 1, [extraRole]: (base[extraRole] || 0) + 1 };
  }, [preset, playerCount, customComposition]);

  const handleCountChange = (count: number) => {
    setPlayerCount(count);
  };

  const handlePresetChange = (p: 'standard' | 'advanced' | 'custom') => {
    if (p === 'custom' && preset !== 'custom') setCustomComposition(getComposition());
    setPreset(p);
  };

  const handleRoleCountChange = (roleId: string, delta: number) => {
    setCustomComposition(prev => {
      const next = { ...prev };
      const current = next[roleId] || 0;
      const newVal = Math.max(0, current + delta);
      if (newVal === 0) {
        delete next[roleId];
      } else {
        next[roleId] = newVal;
      }
      return next;
    });
  };

  const handleTestApi = async () => {
    if (!apiKey || apiProvider === 'none') return;
    const id = ++testId.current;
    setTestStatus('テスト中...');
    try {
      const result = await OpenRouterAI.testConnection(apiKey, apiProvider);
      if (id !== testId.current) return;
      setTestStatus(result === 'ok' ? '✓ 接続成功'
        : result === 'model-unavailable' ? '✗ キーは使えますが、対戦に使うモデルが提供されていません'
        : '✗ 接続失敗');
    } catch {
      if (id === testId.current) setTestStatus('✗ エラー');
    }
  };

  const handleStart = () => {
    const name = playerName.trim() || 'プレイヤー';
    const comp = getComposition();
    const validation = checkComposition(comp);
    if (preset === 'custom' && !validation.isValid) {
      alert(validation.error || '構成が無効です');
      return;
    }
    onStartGame({
      playerName: name,
      playerCount,
      preset,
      composition: comp,
      apiProvider,
      apiKey,
      rules,
    });
  };

  function checkComposition(roles: Record<string, number>) {
    const result = validateComposition(roles);
    if (result.playerCount !== playerCount) {
      return { ...result, isValid: false, error: `参加人数の${playerCount}人に合わせてください` };
    }
    return result;
  }

  const comp = getComposition();
  const validation = preset === 'custom' ? checkComposition(comp) : { isValid: true, playerCount };

  // Group roles by category
  const rolesByCategory: Record<string, any[]> = {};
  ROLE_CATEGORIES.forEach((cat: string) => {
    const roles = Object.values(ROLES).filter((r: any) => r.category === cat);
    if (roles.length > 0) rolesByCategory[cat] = roles;
  });

  return (
    <div className="screen screen-lobby">
      <div className="lobby-container">
        <div className="lobby-header">
          <button className="btn btn-ghost" onClick={onBack}>&larr; 戻る</button>
          <h2>村の設定</h2>
          <MusicButton />
        </div>

        <div className="villagers" aria-hidden="true">
          {['ai_1','ai_2','ai_7','ai_10','ai_5','ai_8','ai_13'].map(id => <Portrait key={id} id={id} className="villager" />)}
        </div>
        <div className="lobby-section">
          <label className="lobby-label" htmlFor="player-name">プレイヤー名</label>
          <input
            id="player-name"
            type="text"
            className="input-field"
            value={playerName}
            onChange={e => setPlayerName(e.target.value)}
            placeholder="未入力なら「プレイヤー」"
            maxLength={10}
          />
        </div>

        <div className="lobby-section">
          <label className="lobby-label" htmlFor="player-count">参加人数: {playerCount}人</label>
          <input
            id="player-count"
            type="range"
            min={5}
            max={20}
            value={playerCount}
            onChange={e => handleCountChange(Number(e.target.value))}
            className="range-slider"
          />
          <div className="range-labels">
            <span>5人</span><span>20人</span>
          </div>
        </div>

        <div className="lobby-section">
          <label className="lobby-label">役職プリセット</label>
          <div className="preset-buttons">
            {(['standard', 'advanced', 'custom'] as const).map(p => (
              <button
                key={p}
                className={`preset-btn ${preset === p ? 'active' : ''}`}
                onClick={() => handlePresetChange(p)}
              >
                {p === 'standard' ? 'スタンダード' : p === 'advanced' ? '上級' : 'カスタム'}
              </button>
            ))}
          </div>
        </div>

        {preset !== 'custom' && (
          <div className="composition-preview">
            <span className="comp-label">構成: </span>
            <span className="comp-text">{getCompositionText(comp)}</span>
          </div>
        )}

        {preset === 'custom' && (
          <div className="role-selector">
            {Object.entries(rolesByCategory).map(([category, roles]) => (
              <div key={category} className="role-section">
                <h4 className="team-header">{category}</h4>
                <div className="role-cards">
                  {(roles as any[]).map(role => (
                    <div
                      key={role.id}
                      className="role-card"
                      style={{ borderColor: role.color }}
                    >
                      <span className="role-icon">{role.icon}</span>
                      <span className="role-name" style={{ color: role.color }}>{role.name}</span>
                      <div className="role-controls">
                        <button className="role-btn" onClick={() => handleRoleCountChange(role.id, -1)}>−</button>
                        <span className="role-count">{customComposition[role.id] || 0}</span>
                        <button className="role-btn" onClick={() => handleRoleCountChange(role.id, 1)}>+</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
            <div className="composition-summary">
              <span className={validation.isValid ? 'valid-icon' : 'invalid-icon'}>
                {validation.isValid ? '✓' : '✗'}
              </span>
              合計: {Object.values(customComposition).reduce((a: number, b: number) => a + b, 0)}人
              {!validation.isValid && <span className="error-text"> - {(validation as any).error}</span>}
            </div>
          </div>
        )}

        <section className="room-rules" aria-labelledby="room-rules-title">
          <h3 id="room-rules-title">投票・村のルール</h3>
          <fieldset className="room-rule" aria-describedby="tie-break-help">
            <legend>最多票が同じとき</legend>
            <div className="room-rule-options">
              {tieBreakOptions.map(option => (
                <label className="room-rule-option" key={option.value}>
                  <input
                    type="radio"
                    name="tie-break"
                    value={option.value}
                    checked={rules.tieBreak === option.value}
                    onChange={() => setRules(prev => ({ ...prev, tieBreak: option.value }))}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            <p className="room-rule-help" id="tie-break-help">
              {tieBreakOptions.find(option => option.value === rules.tieBreak)?.description}
            </p>
          </fieldset>
          <fieldset className="room-rule" aria-describedby="vote-visibility-help">
            <legend>投票先の公開</legend>
            <div className="room-rule-options">
              {voteVisibilityOptions.map(option => (
                <label className="room-rule-option" key={option.value}>
                  <input
                    type="radio"
                    name="vote-visibility"
                    value={option.value}
                    checked={rules.voteVisibility === option.value}
                    onChange={() => setRules(prev => ({ ...prev, voteVisibility: option.value }))}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
            <p className="room-rule-help" id="vote-visibility-help">
              {voteVisibilityOptions.find(option => option.value === rules.voteVisibility)?.description}
            </p>
          </fieldset>
          <fieldset className="room-rule" aria-describedby="guard-rule-help">
            <legend>狩人の連続護衛</legend>
            <div className="room-rule-options">
              {[false, true].map(allowed => (
                <label className="room-rule-option" key={String(allowed)}>
                  <input
                    type="radio"
                    name="consecutive-guard"
                    value={allowed ? 'allow' : 'deny'}
                    checked={rules.allowConsecutiveGuard === allowed}
                    onChange={() => setRules(prev => ({ ...prev, allowConsecutiveGuard: allowed }))}
                  />
                  <span>{allowed ? '許可' : '禁止'}</span>
                </label>
              ))}
            </div>
            <p className="room-rule-help" id="guard-rule-help">
              {rules.allowConsecutiveGuard
                ? '前の夜に護衛した相手を、続けて護衛できます。'
                : '前の夜に護衛した相手は、次の夜の候補から外れます。'}
            </p>
          </fieldset>
        </section>

        <div className="lobby-section">
          <label className="lobby-label" htmlFor="provider">AI設定</label>
          <select
            id="provider"
            className="input-field"
            value={apiProvider}
            onChange={e => {
              testId.current++;
              setTestStatus('');
              setApiKey('');
              setApiProvider(e.target.value as ApiProvider);
            }}
          >
            <option value="none">なし（パターンAI）</option>
            <option value="groq">Groq</option>
            <option value="openrouter">OpenRouter</option>
            <option value="openai">OpenAI</option>
            <option value="anthropic">Claude（Anthropic）</option>
          </select>
          {apiProvider !== 'none' && (
            <p className="room-rule-help">
              キーを入力すると、選んだAIサービスにプレイヤー名、公開発言、各AIが知る役職や行動結果を送ります。
              キーは保存しません。対戦の記録はこのブラウザに保存します。
            </p>
          )}
          {apiProvider !== 'none' && (
            <div className="api-key-row">
              <input
                type="password"
                aria-label="APIキー"
                autoComplete="off"
                className="input-field"
                value={apiKey}
                onChange={e => {
                  testId.current++;
                  setTestStatus('');
                  setApiKey(e.target.value);
                }}
                placeholder="APIキーを入力"
              />
              <button className="btn btn-small" onClick={handleTestApi} disabled={!apiKey || testStatus === 'テスト中...'}>テスト</button>
              {testStatus && <span className="test-status">{testStatus}</span>}
            </div>
          )}
        </div>

        <button
          className="btn btn-primary btn-large btn-start"
          onClick={handleStart}
          disabled={!validation.isValid}
        >
          ゲーム開始
        </button>
      </div>
    </div>
  );
}
