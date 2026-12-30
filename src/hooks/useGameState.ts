import { useReducer, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { Player, ChatMessage, GamePhase, NightResult, VoteRecord, GameConfig } from '../types';

// Import from existing JS
// @ts-ignore
import { ROLES, DEFAULT_PRESETS, TEAM_INFO } from '../data/roles.js';
// @ts-ignore
import { AI_PLAYERS } from '../data/players.js';
// @ts-ignore
import { GameState } from '../game/state.js';
// @ts-ignore
import { GameLogic } from '../game/logic.js';
// @ts-ignore
import { MockAI } from '../ai/mock.js';
// @ts-ignore
import { OpenRouterAI } from '../ai/openrouter.js';

interface State {
  gameState: any; // GameState instance
  gameLogic: any; // GameLogic instance
  ai: any; // AI instance
  messages: ChatMessage[];
  phase: GamePhase;
  day: number;
  isGameOver: boolean;
  winner: string | null;
  humanRole: string | null;
  votes: VoteRecord;
  runoffIds: string[] | null;
  nightResult: NightResult | null;
  currentSpeakerIndex: number;
  isAiSpeaking: boolean;
  showRoleReveal: boolean;
  showDeathEffect: string | null;
}

type Action =
  | { type: 'INIT_GAME'; config: GameConfig }
  | { type: 'RESUME_GAME'; saved: GameState }
  | { type: 'SET_RUNOFF'; ids: string[] | null }
  | { type: 'ADD_MESSAGE'; message: ChatMessage }
  | { type: 'SET_PHASE'; phase: GamePhase }
  | { type: 'SET_DAY'; day: number }
  | { type: 'SET_AI_SPEAKING'; speaking: boolean }
  | { type: 'SET_SPEAKER_INDEX'; index: number }
  | { type: 'CAST_VOTE'; voterId: string; targetId: string }
  | { type: 'SET_NIGHT_RESULT'; result: NightResult }
  | { type: 'SET_GAME_OVER'; winner: string }
  | { type: 'SHOW_ROLE_REVEAL'; show: boolean }
  | { type: 'SHOW_DEATH_EFFECT'; playerId: string | null }
  | { type: 'RESET' };

const initialState: State = {
  gameState: null,
  gameLogic: null,
  ai: null,
  messages: [],
  phase: 'day',
  day: 1,
  isGameOver: false,
  winner: null,
  humanRole: null,
  votes: {},
  runoffIds: null,
  nightResult: null,
  currentSpeakerIndex: -1, // 昼の案内前。0以降は次に発言するAIの位置
  isAiSpeaking: false,
  showRoleReveal: false,
  showDeathEffect: null,
};

function loadSummary() {
  const saved = new GameState();
  return saved.load() ? { day: saved.day, phase: saved.phase, playerCount: saved.players.length } : null;
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'INIT_GAME':
    case 'RESUME_GAME': {
      const config = action.type === 'INIT_GAME' ? action.config : null;
      const gs = action.type === 'RESUME_GAME' ? action.saved : new GameState(action.config.rules);
      if (config) gs.initPlayers(config.playerName, config.playerCount, config.composition);

      let ai: any;
      if (config && config.apiProvider !== 'none' && config.apiKey) {
        ai = new OpenRouterAI(config.apiKey, config.apiProvider);
      } else {
        ai = new MockAI();
      }
      const logic = new GameLogic(gs, ai);
      const human = gs.getHuman();

      return {
        ...initialState,
        gameState: gs,
        gameLogic: logic,
        ai,
        phase: gs.phase,
        day: gs.day,
        messages: gs.messages,
        runoffIds: gs.runoffIds,
        currentSpeakerIndex: gs.currentSpeakerIndex,
        humanRole: gs.getEffectiveRole(human.id),
        showRoleReveal: action.type === 'INIT_GAME',
      };
    }
    case 'SET_RUNOFF':
      return { ...state, runoffIds: action.ids };
    case 'ADD_MESSAGE':
      return { ...state, messages: [...state.messages, action.message] };
    case 'SET_PHASE':
      return { ...state, phase: action.phase };
    case 'SET_DAY':
      return { ...state, day: action.day, currentSpeakerIndex: -1 };
    case 'SET_AI_SPEAKING':
      return { ...state, isAiSpeaking: action.speaking };
    case 'SET_SPEAKER_INDEX':
      return { ...state, currentSpeakerIndex: action.index };
    case 'CAST_VOTE':
      return { ...state, votes: { ...state.votes, [action.voterId]: action.targetId } };
    case 'SET_NIGHT_RESULT':
      return { ...state, nightResult: action.result };
    case 'SET_GAME_OVER':
      return { ...state, isGameOver: true, winner: action.winner };
    case 'SHOW_ROLE_REVEAL':
      return { ...state, showRoleReveal: action.show };
    case 'SHOW_DEATH_EFFECT':
      return { ...state, showDeathEffect: action.playerId };
    case 'RESET':
      return initialState;
    default:
      return state;
  }
}

export function useGameState() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [savedGame, setSavedGame] = useState(loadSummary);

  useEffect(() => {
    if (state.gameState) return;
    const refresh = () => setSavedGame(loadSummary());
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [state.gameState]);

  // 盤面の更新と同じ描画で確定した発言・決選候補をひとまとめに保存する。
  const { gameState, messages, runoffIds, currentSpeakerIndex, phase, day, isGameOver } = state;
  const saveProgress = useCallback(() => {
    if (!gameState || gameState.phase !== phase || gameState.day !== day) return false;
    return gameState.save({ messages, runoffIds, currentSpeakerIndex });
  }, [gameState, messages, runoffIds, currentSpeakerIndex, phase, day]);

  useLayoutEffect(() => { saveProgress(); }, [saveProgress, isGameOver]);

  const pauseGame = useCallback(() => {
    if (isGameOver || !saveProgress()) return false;
    setSavedGame({ day, phase, playerCount: gameState.players.length });
    dispatch({ type: 'RESET' });
    return true;
  }, [isGameOver, saveProgress, day, phase, gameState]);

  const initGame = useCallback((config: GameConfig) => {
    setSavedGame(null);
    dispatch({ type: 'INIT_GAME', config });
  }, []);

  const resumeGame = useCallback(() => {
    const saved = new GameState();
    setSavedGame(null);
    if (!saved.load()) return false;
    dispatch({ type: 'RESUME_GAME', saved });
    return true;
  }, []);

  const setRunoffIds = useCallback((ids: string[] | null) => {
    dispatch({ type: 'SET_RUNOFF', ids });
  }, []);

  const addMessage = useCallback((msg: ChatMessage) => {
    gameState?.recordStatement(msg);
    dispatch({ type: 'ADD_MESSAGE', message: msg });
  }, [gameState]);

  const addSystemMessage = useCallback((content: string) => {
    dispatch({
      type: 'ADD_MESSAGE',
      message: {
        id: `sys_${Date.now()}_${Math.random()}`,
        sender: 'system',
        senderName: 'システム',
        content,
        isHuman: false,
        avatarColor: '#d4a040',
        avatarBg: '#333',
        initial: '⚙',
        type: 'system',
      },
    });
  }, []);

  const setPhase = useCallback((phase: GamePhase) => {
    dispatch({ type: 'SET_PHASE', phase });
  }, []);

  const setDay = useCallback((day: number) => {
    dispatch({ type: 'SET_DAY', day });
  }, []);

  const setAiSpeaking = useCallback((speaking: boolean) => {
    dispatch({ type: 'SET_AI_SPEAKING', speaking });
  }, []);

  const setSpeakerIndex = useCallback((index: number) => {
    dispatch({ type: 'SET_SPEAKER_INDEX', index });
  }, []);

  const castVote = useCallback((voterId: string, targetId: string) => {
    dispatch({ type: 'CAST_VOTE', voterId, targetId });
  }, []);

  const setNightResult = useCallback((result: NightResult) => {
    dispatch({ type: 'SET_NIGHT_RESULT', result });
  }, []);

  const setGameOver = useCallback((winner: string) => {
    dispatch({ type: 'SET_GAME_OVER', winner });
  }, []);

  const showRoleReveal = useCallback((show: boolean) => {
    dispatch({ type: 'SHOW_ROLE_REVEAL', show });
  }, []);

  const showDeathEffect = useCallback((playerId: string | null) => {
    dispatch({ type: 'SHOW_DEATH_EFFECT', playerId });
  }, []);

  const reset = useCallback(() => {
    setSavedGame(loadSummary());
    dispatch({ type: 'RESET' });
  }, []);

  return {
    state,
    initGame,
    savedGame,
    resumeGame,
    pauseGame,
    setRunoffIds,
    addMessage,
    addSystemMessage,
    setPhase,
    setDay,
    setAiSpeaking,
    setSpeakerIndex,
    castVote,
    setNightResult,
    setGameOver,
    showRoleReveal,
    showDeathEffect,
    reset,
  };
}

export { ROLES, DEFAULT_PRESETS, TEAM_INFO, AI_PLAYERS };
