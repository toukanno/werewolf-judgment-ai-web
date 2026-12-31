import { useRef, useCallback, useEffect, useLayoutEffect } from 'react';
import type { ChatMessage, Player, VoteRecord } from '../types';
import { reportedWolf } from '../game/accusations.ts';

// @ts-ignore
import { ROLES } from '../data/roles.js';

interface UseAIOptions {
  gameState: any;
  gameLogic: any;
  addMessage: (msg: ChatMessage) => void;
  setAiSpeaking: (speaking: boolean) => void;
  setSpeakerIndex: (index: number) => void;
  addSystemMessage: (content: string) => void;
}

export function useAI({
  gameState,
  gameLogic,
  addMessage,
  setAiSpeaking,
  setSpeakerIndex,
  addSystemMessage,
}: UseAIOptions) {
  // 昼ごとの番号。cancel で進むので、前の昼に始めた処理は番号が合わなくなり、遅れて返っても捨てられる
  const talkRef = useRef(0);
  const active = useRef(true);
  const isActive = useCallback(() => active.current, []);

  const makeMessage = (player: any, content: unknown, type: ChatMessage['type'] = 'statement'): ChatMessage => ({
    id: `msg_${Date.now()}_${Math.random()}`,
    sender: player.id,
    senderName: player.name,
    content: typeof content === 'string' && content.trim() ? content : '...（考え中）',
    isHuman: player.isHuman,
    avatarColor: player.avatarColor || '#aaa',
    avatarBg: player.avatarBg || '#333',
    initial: player.initial || player.name.charAt(0),
    type,
  });

  const runAiStatements = useCallback(async (startIndex = 0) => {
    if (!gameState || !gameLogic) return;
    const talk = talkRef.current;
    const isCurrent = () => talkRef.current === talk;
    setAiSpeaking(true);

    const alive = gameState.getAlive().filter((p: any) => !p.isHuman);

    setSpeakerIndex(startIndex);
    for (let i = startIndex; i < alive.length; i++) {
      if (!isCurrent()) break;
      const player = alive[i];

      try {
        const statement = await gameLogic.getAiStatement(player);
        if (!isCurrent()) break;
        addMessage(makeMessage(player, statement));
      } catch (e) {
        console.error('AI statement error:', e);
        if (!isCurrent()) break;
        addMessage(makeMessage(player, '...（考え中）'));
      }

      // 発言が確定した時点で、再読込後に次の話者から再開できるようにする。
      setSpeakerIndex(i + 1);

      // 1-2 second delay between speakers
      if (i < alive.length - 1 && isCurrent()) {
        await new Promise(r => setTimeout(r, 1000 + Math.random() * 1000));
      }
    }

    if (isCurrent()) setAiSpeaking(false);
  }, [gameState, gameLogic, addMessage, setAiSpeaking, setSpeakerIndex]);

  const getAiReactions = useCallback(async (humanMessage: string) => {
    if (!gameState || !gameLogic) return;
    const talk = talkRef.current;
    const isCurrent = () => talkRef.current === talk;
    setAiSpeaking(true);

    const alive = gameState.getAlive().filter((p: any) => !p.isHuman);
    // 1-3 random reactors
    const reactorCount = Math.min(alive.length, 1 + Math.floor(Math.random() * 3));
    // sort の比較関数を乱数にすると座席位置で選ばれやすさが偏るため、
    // Fisher-Yates で均等に混ぜる（#335 多人数村の発言偏り）
    const shuffled = [...alive];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const reactors = shuffled.slice(0, reactorCount);

    for (const player of reactors) {
      if (!isCurrent()) break;
      try {
        const reaction = await gameLogic.getAiReaction(player, humanMessage);
        if (!isCurrent()) break;
        addMessage(makeMessage(player, reaction));
      } catch (e) {
        console.error('AI reaction error:', e);
      }
      await new Promise(r => setTimeout(r, 800 + Math.random() * 700));
    }

    if (isCurrent()) setAiSpeaking(false);
  }, [gameState, gameLogic, addMessage, setAiSpeaking]);

  const getAiVotes = useCallback(async (candidateIds: string[] | null): Promise<VoteRecord> => {
    if (!gameState || !gameLogic) return {};
    // 発言と同じ世代番号で、cancel 後に遅れて届いた票を破棄する (#332)
    const talk = talkRef.current;
    const isCurrent = () => active.current && talkRef.current === talk;

    const aiPlayers: Player[] = gameState.getAlive().filter((player: Player) => !player.isHuman);
    const votes: VoteRecord = {};

    for (const player of aiPlayers) {
      if (!isCurrent()) return {};
      const targets: Player[] = gameLogic.getVoteTargets(player.id, candidateIds);
      if (targets.length === 0) continue;

      let choice: string | null = null;
      try {
        choice = await gameLogic.ai.getVote(player, targets, gameState);
      } catch (error) {
        console.error('AI vote error:', error);
      }

      if (!isCurrent()) return {};
      const eligible: Player[] = gameLogic.getVoteTargets(player.id, candidateIds);
      const selected = eligible.find(target => target.id === choice)
        ?? eligible[Math.floor(Math.random() * eligible.length)];
      if (selected) votes[player.id] = selected.id;
    }

    return votes;
  }, [gameState, gameLogic]);

  // オンラインAIが失敗して代わりのオフラインAIに切り替わったことを、1日に1回だけ知らせる
  const noticeDayRef = useRef(0);
  useEffect(() => {
    const ai = gameLogic?.ai;
    if (!ai) return;
    ai.onFailure = (reason: string) => {
      if (!active.current || noticeDayRef.current === gameState.day) return;
      noticeDayRef.current = gameState.day;
      addSystemMessage(`⚠ ${reason}ため、オフラインAIが代わりに進めます`);
    };
    return () => { ai.onFailure = null; };
  }, [gameState, gameLogic, addSystemMessage]);

  const getAiNightActions = useCallback(async (actors: Record<string, string> = {}): Promise<Record<string, string>> => {
    if (!gameState || !gameLogic) return {};
    // 発言と同じ世代番号で、cancel 後に遅れて届いた夜行動を破棄する (#332)
    const talk = talkRef.current;
    const isCurrent = () => active.current && talkRef.current === talk;

    const alive = gameState.getAlive();
    const actions: Record<string, string> = {};

    for (const player of alive) {
      if (!isCurrent()) return {};
      if (player.isHuman) continue;
      const role = ROLES[gameState.getEffectiveRole(player.id)];
      if (!role || !role.nightAction) continue;

      try {
        if (role.id === 'witch') {
          // A custom room shares one set of potions. Give a human witch the choice.
          if (actions.witchRevive || actions.witchPoison ||
              alive.some((p: Player) => p.isHuman && gameState.getEffectiveRole(p.id) === 'witch')) continue;
          const available = gameLogic.getWitchActions();
          if (!available.length) continue;
          const suspect = reportedWolf(gameState.log, gameState.day, gameLogic.getNightTargets(player.id), gameState.players);
          if (suspect && available.includes('witchPoison')) {
            actions.witchPoison = suspect;
            actors.witchPoison = player.id;
          } else if (available.includes('witchRevive')) {
            const target = await gameLogic.getAiNightAction(player);
            if (!isCurrent()) return {};
            if (target) {
              actions.witchRevive = target;
              actors.witchRevive = player.id;
            }
          }
          continue;
        }
        const targetId = await gameLogic.getAiNightAction(player);
        if (!isCurrent()) return {};
        if (targetId) {
          actions[role.ability] = targetId;
          actors[role.ability] = player.id;
        }
      } catch (e) {
        console.error('AI night action error:', e);
      }
    }

    return actions;
  }, [gameState, gameLogic]);

  const cancel = useCallback(() => {
    talkRef.current += 1;
    setAiSpeaking(false);
  }, [setAiSpeaking]);

  // 画面を離れた村の応答は、親の状態やセーブデータを更新しない。
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      talkRef.current += 1;
    };
  }, []);

  return {
    runAiStatements,
    getAiReactions,
    getAiVotes,
    getAiNightActions,
    isActive,
    cancel,
  };
}
