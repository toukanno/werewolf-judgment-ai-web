import { Portrait } from './Portrait';
import { MusicButton } from './MusicButton';
import { useState, useEffect, useRef, useCallback, useMemo, useLayoutEffect } from 'react';
import type { ChatMessage, NightEvent, Player, VoteResolution } from '../types';
import { useAI } from '../hooks/useAI';
import { ChatMessageBubble, publicClaims } from './ChatMessage';
import { VoteGrid } from './VoteGrid';
import { NightAction } from './NightAction';
import { RoleReveal } from './RoleReveal';
import { privatePartners, startingRoster } from '../game/outcome';
import { AssassinAction } from './AssassinAction';
import { reportedWolf } from '../game/accusations';
// @ts-ignore
import { ROLES } from '../data/roles.js';

interface Props {
  game: any;
  onGameEnd: () => void;
  onPause: () => void;
}

export function GameScreen({ game, onGameEnd, onPause }: Props) {
  const { state, addMessage, addSystemMessage, setPhase, setDay, setAiSpeaking, setSpeakerIndex, setGameOver, showRoleReveal } = game;
  const { gameState, gameLogic, runoffIds } = state;
  const { setRunoffIds } = game;

  const [filter, setFilter] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [reply, setReply] = useState('');
  const claims = useMemo(() => publicClaims(state.messages), [state.messages]);
  const chatInput = useRef<HTMLInputElement>(null);
  const [voteTarget, setVoteTarget] = useState<string | null>(null);
  const [nightTarget, setNightTarget] = useState<string | null>(null);
  const [aiStatementsStarted, setAiStatementsStarted] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const coDialog = useRef<HTMLDialogElement>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const followChat = useRef(true);
  const [showLatest, setShowLatest] = useState(false);
  const aiRef = useRef<any>(null);
  const isResolvingVote = useRef(false);
  const nightProcessingRef = useRef(false);

  const ai = useAI({
    gameState,
    gameLogic,
    addMessage,
    setAiSpeaking,
    setSpeakerIndex,
    addSystemMessage,
  });
  aiRef.current = ai;

  const scrollLatest = useCallback(() => {
    const chat = chatContainerRef.current;
    if (chat) chat.scrollTop = chat.scrollHeight;
    followChat.current = true;
    setShowLatest(false);
  }, []);

  // Don't pull readers away from earlier statements as each AI speaks.
  useLayoutEffect(scrollLatest, [filter, state.phase, scrollLatest]);
  useLayoutEffect(() => {
    if (followChat.current) scrollLatest();
  }, [state.messages, reply, scrollLatest]);

  useEffect(() => { setFilter(null); }, [state.phase]);

  // 開発時の StrictMode の再マウントで、案内や最初のAPI呼び出しを重複させない。
  useEffect(() => {
    if (state.phase !== 'day' || aiStatementsStarted || state.isGameOver || !gameState) return;
    const timer = setTimeout(() => {
      if (gameState.phase !== 'day') return;
      setAiStatementsStarted(true);
      if (state.currentSpeakerIndex < 0) addSystemMessage(`【${state.day}日目 - 昼】議論の時間です`);
      aiRef.current.runAiStatements(Math.max(0, state.currentSpeakerIndex));
    }, 0);
    return () => clearTimeout(timer);
  }, [state.phase, state.day, state.currentSpeakerIndex, aiStatementsStarted, state.isGameOver, gameState, addSystemMessage]);

  // 仮死中の赤ずきんも、投票・夜行動と同じく観戦扱い。
  const human = gameState?.getHuman();
  const humanAlive = gameState?.getAlive().includes(human) ?? false;
  const voteTargets: Player[] = state.phase === 'vote' && humanAlive
    ? gameLogic.getVoteTargets(human.id, runoffIds)
    : [];

  // Auto-advance when human is dead
  useEffect(() => {
    if (!gameState || state.isGameOver || humanAlive) return;

    if (state.phase === 'day' && !isProcessing) {
      // Dead human: auto-advance to vote after AI statements finish
      if (!state.isAiSpeaking && aiStatementsStarted) {
        const timer = setTimeout(() => {
          handleAdvanceToVote();
        }, 2000);
        return () => clearTimeout(timer);
      }
    }
  }, [state.phase, humanAlive, state.isAiSpeaking, aiStatementsStarted, isProcessing, state.isGameOver]);

  useEffect(() => {
    if (!gameState || state.isGameOver || humanAlive) return;

    if (state.phase === 'night' && !isProcessing) {
      // Dead human: auto-advance night
      handleNightConfirm();
    }
  }, [state.phase, humanAlive, isProcessing, state.isGameOver]);

  const handleSendMessage = useCallback(async () => {
    if (!inputText.trim() || !gameState) return;
    const h = gameState.getHuman();
    if (!h || !humanAlive) return;

    const msg: ChatMessage = {
      id: `msg_${Date.now()}`,
      sender: h.id,
      senderName: h.name,
      content: reply ? reply + '\n' + inputText.trim() : inputText.trim(),
      isHuman: true,
      avatarColor: h.avatarColor,
      avatarBg: h.avatarBg,
      initial: h.initial,
      type: 'statement',
    };
    setFilter(null);
    followChat.current = true;
    addMessage(msg);
    setInputText('');
    setReply('');

    await aiRef.current.getAiReactions(msg.content);
  }, [inputText, reply, gameState, humanAlive, addMessage]);

  const handleCO = useCallback(async (type: string) => {
    if (!gameState) return;
    const h = gameState.getHuman();
    if (!h || !humanAlive) return;
    const role = ROLES[gameState.getEffectiveRole(h.id)];

    let coText = '';
    if (type === 'role') {
      coText = `【CO】${role?.name || '???'}です！`;
    } else if (type === 'seer') {
      coText = '【占いCO】占い師です！';
    } else if (type === 'medium') {
      coText = '【霊能CO】霊能者です！';
    }

    const msg: ChatMessage = {
      id: `msg_${Date.now()}`,
      sender: h.id,
      senderName: h.name,
      content: coText,
      isHuman: true,
      avatarColor: h.avatarColor,
      avatarBg: h.avatarBg,
      initial: h.initial,
      type: 'statement',
    };
    setFilter(null);
    followChat.current = true;
    addMessage(msg);
    await aiRef.current.getAiReactions(coText);
  }, [gameState, humanAlive, addMessage]);

  const assassinate = useCallback((actor: Player, targetId: string) => {
    const before = gameState.getAlive().filter((p: Player) => !p.isHuman);
    const victims: Player[] = gameLogic.assassinate(actor.id, targetId);
    if (!victims.length) return;
    aiRef.current.cancel();
    for (const victim of victims) {
      addSystemMessage(victim.id === targetId
        ? `${victim.name}が暗殺されました`
        : `${victim.name}も死亡しました`);
    }
    const winner = gameState.checkWinCondition();
    if (winner) {
      setGameOver(winner);
      setTimeout(onGameEnd, 1500);
    } else if (actor.isHuman) {
      // A victim's pending line is discarded. Continue from the next living speaker.
      const spoken = before.slice(0, Math.max(0, state.currentSpeakerIndex));
      setSpeakerIndex(spoken.filter((p: Player) => p.isAlive).length);
      setAiStatementsStarted(false);
    }
  }, [gameState, gameLogic, state.currentSpeakerIndex, setSpeakerIndex, addSystemMessage, setGameOver, onGameEnd]);

  const handleAdvanceToVote = useCallback(() => {
    if (gameState?.phase !== 'day' || gameState.isGameOver) return;
    aiRef.current.cancel();
    const assassin = gameState.getAliveByRole('assassin').find((p: Player & { usedAssassination?: boolean }) =>
      !p.isHuman && !p.usedAssassination);
    if (assassin && gameState.day >= 2) {
      const target = reportedWolf(gameState.log, gameState.day, gameLogic.getVoteTargets(assassin.id), gameState.players);
      if (target) assassinate(assassin, target);
      if (gameState.isGameOver) return;
    }
    gameState.phase = 'vote';
    setReply('');
    setInputText('');
    setPhase('vote');
    setVoteTarget(null);
    setRunoffIds(null);
    addSystemMessage('【投票フェーズ】処刑する人を選んでください');
  }, [gameState, gameLogic, assassinate, setPhase, setRunoffIds, addSystemMessage]);

  const resolveVoteRound = useCallback(async (selectedId: string | null) => {
    if (gameState?.phase !== 'vote' || !gameLogic || isResolvingVote.current) return;

    const humanPlayer = gameState.getHuman();
    const eligible: Player[] = gameLogic.getVoteTargets(humanPlayer.id, runoffIds);
    if (eligible.length > 0 && !eligible.some(target => target.id === selectedId)) return;

    isResolvingVote.current = true;
    setIsProcessing(true);

    try {
      const ballots = await aiRef.current.getAiVotes(runoffIds);
      if (!aiRef.current.isActive()) return;
      if (selectedId) ballots[humanPlayer.id] = selectedId;
      const result: VoteResolution = gameLogic.resolveVote(ballots, runoffIds);
      const nameOf = (id: string) => gameState.getPlayerById(id)?.name ?? id;

      if (gameState.rules.voteVisibility === 'public') {
        for (const [voterId, targetId] of Object.entries(result.votes)) {
          const voter: Player = gameState.getPlayerById(voterId);
          addMessage({
            id: `vote_${gameState.day}_${runoffIds ? 'runoff' : 'first'}_${voterId}`,
            sender: voterId,
            senderName: voter.name,
            content: `${nameOf(targetId)}に投票しました`,
            isHuman: voter.isHuman,
            avatarColor: voter.avatarColor,
            avatarBg: voter.avatarBg,
            initial: voter.initial,
            type: 'vote',
          });
        }
      }
      const totals = Object.entries(result.counts)
        .sort((left, right) => right[1] - left[1])
        .map(([id, total]) => `${nameOf(id)} ${total}票`);
      addSystemMessage(totals.length > 0 ? `【得票数】${totals.join(' ／ ')}` : '有効な票はありませんでした');

      if (result.runoffIds.length > 0) {
        setRunoffIds(result.runoffIds);
        setVoteTarget(null);
        addSystemMessage(`同票のため、${result.runoffIds.map(nameOf).join('・')}で決選投票を行います`);
        return;
      }

      if (result.executedId) {
        const highest = result.counts[result.executedId];
        if (Object.values(result.counts).filter(total => total === highest).length > 1) {
          addSystemMessage('最多得票が同数のため、抽選で処刑先を決めました');
        }
        addSystemMessage(`投票の結果、${nameOf(result.executedId)}が処刑されました`);
        gameLogic.handleExecution(result.executedId);
      } else {
        addSystemMessage('処刑なしで夜に進みます');
      }

      const winner = gameState.checkWinCondition();
      if (winner) {
        setGameOver(winner);
        setTimeout(onGameEnd, 1500);
        return;
      }

      gameState.phase = 'night';
      setRunoffIds(null);
      setPhase('night');
      setNightTarget(null);
      addSystemMessage('【夜】能力を使用してください');
    } catch (error) {
      if (!aiRef.current.isActive()) return;
      console.error('Vote error:', error);
      addSystemMessage('投票処理でエラーが発生しました。夜に進みます。');
      gameState.phase = 'night';
      setRunoffIds(null);
      setPhase('night');
      setNightTarget(null);
    } finally {
      isResolvingVote.current = false;
      setIsProcessing(false);
    }
  }, [gameState, gameLogic, runoffIds, setRunoffIds, addMessage, addSystemMessage, setPhase, setGameOver, onGameEnd]);

  const shouldAutoVote = state.phase === 'vote' && voteTargets.length === 0;
  useEffect(() => {
    if (!gameState || state.isGameOver || isProcessing || !shouldAutoVote) return;
    void resolveVoteRound(null);
  }, [gameState, state.isGameOver, isProcessing, shouldAutoVote, resolveVoteRound]);

  const handleNightConfirm = useCallback(async (potion?: 'witchRevive' | 'witchPoison') => {
    if (gameState?.phase !== 'night' || !gameLogic) return;
    // Guard against double-confirm (button mashing / auto-advance effect
    // racing a manual click): resolveNight must run once per night.
    // isProcessing state alone is not synchronous enough for this.
    if (nightProcessingRef.current) return;
    nightProcessingRef.current = true;
    setIsProcessing(true);

    try {
      const h = gameState.getHuman();
      const humanRole = ROLES[gameState.getEffectiveRole(h.id)];

      const actors: Record<string, string> = {};
      const actions: Record<string, string> = await aiRef.current.getAiNightActions(actors);
      if (!aiRef.current.isActive()) return;

      // Add human action only if alive and has ability
      const eligible: Player[] = gameLogic.getNightTargets(h.id);
      const ability = humanRole?.ability === 'witch' ? potion : humanRole?.ability;
      if (ability && nightTarget && eligible.some(target => target.id === nightTarget)) {
        actions[ability] = nightTarget;
        actors[ability] = h.id;
      }

      const result = gameLogic.resolveNight(actions, actors);

      // Show results to human
      if (h.isAlive && result.divineTarget && actors.divine === h.id) {
        const targetPlayer = gameState.getPlayerById(result.divineTarget);
        addSystemMessage(`占い結果: ${targetPlayer?.name || '???'}は【${result.divineResult === 'werewolf' ? '人狼' : '村人'}】`);
      }

      if (h.isAlive && result.sageTarget && actors.sageDiv === h.id) {
        const targetPlayer = gameState.getPlayerById(result.sageTarget);
        const targetRole = ROLES[result.sageResult];
        addSystemMessage(`調査結果: ${targetPlayer?.name || '???'}の役職は【${targetRole?.name || '???'}】`);
      }

      if (h.isAlive && result.investigateTarget && actors.investigate === h.id) {
        const targetPlayer = gameState.getPlayerById(result.investigateTarget);
        const targetRole = ROLES[result.investigateResult];
        addSystemMessage(`調査結果: ${targetPlayer?.name || '???'}の役職は【${targetRole?.name || '???'}】`);
      }

      if (h.isAlive && result.paladinTarget && actors.paladinCheck === h.id) {
        const targetPlayer = gameState.getPlayerById(result.paladinTarget);
        addSystemMessage(`聖騎士の判定: ${targetPlayer?.name || '???'}は【${result.paladinResult === 'werewolf' ? '人狼陣営' : '人狼陣営ではない'}】`);
      }

      // 専用の結果欄を持たない調査役は、自分が選んだ相手の記録から結果を出す
      const reading = result.events.find((event: NightEvent) =>
        event.type === humanRole?.ability && event.target === nightTarget);
      if (h.isAlive && reading) {
        const name = gameState.getPlayerById(reading.target)?.name || '???';
        if (reading.type === 'sorcery') {
          addSystemMessage(`調査結果: ${name}の役職は【${ROLES[reading.result!]?.name || '???'}】`);
        } else if (reading.type === 'fakeDivine' || reading.type === 'weakDivine') {
          addSystemMessage(`占い結果: ${name}は【${reading.result === 'werewolf' ? '人狼' : '村人'}】`);
        } else if (reading.type === 'housekeep' && actors.housekeep === h.id) {
          const names = reading.visitors.map((id: string) => gameState.getPlayerById(id)?.name);
          addSystemMessage(`家政婦の報告　${name}の家を訪れた人　${names.join('、') || 'なし'}`);
        }
      }

      if (h.isAlive && humanRole?.id === 'wiseWolf') {
        const seen = result.events.find((event: NightEvent) => event.type === 'wiseWolf');
        if (seen) addSystemMessage(`賢狼の調査　${gameState.getPlayerById(seen.target)?.name}の役職は【${ROLES[seen.result]?.name}】`);
      }
      if (h.isAlive && humanRole?.id === 'witch' && potion === 'witchRevive') {
        const used = result.events.some((event: NightEvent) => event.type === 'witch_revive' && event.target === nightTarget);
        addSystemMessage(used ? `蘇生薬で${gameState.getPlayerById(nightTarget)?.name}が復活しました` : '蘇生薬は消費しませんでした');
      }

      if (h.isAlive && result.mediumResult && humanRole?.ability === 'mediumDive') {
        addSystemMessage(`霊能結果: ${result.mediumResult.name}は【${result.mediumResult.result === 'werewolf' ? '人狼' : '村人'}】`);
      }

      // 仮死の正体は伏せ、参加者欄と同じく朝の不在者として伝える。
      const absent = new Set<string>(result.killed);
      for (const event of result.events) {
        if (event.type === 'redHood_suspended') absent.add(event.target);
      }
      if (absent.size > 0) {
        absent.forEach((id: string) => {
          const p = gameState.getPlayerById(id);
          addSystemMessage(`${p?.name || '???'}が無残な姿で発見されました...`);
        });
      } else {
        addSystemMessage('昨晩の犠牲者はいませんでした');
      }

      const winner = gameState.checkWinCondition();
      if (winner) {
        setGameOver(winner);
        setTimeout(onGameEnd, 1500);
        setIsProcessing(false);
        return;
      }

      // Advance to next day
      gameState.startNextDay();
      setDay(gameState.day);
      setPhase('day');
      setAiStatementsStarted(false);
    } catch (e) {
      if (!aiRef.current.isActive()) return;
      console.error('Night error:', e);
      addSystemMessage('夜フェーズでエラーが発生しました。次の日に進みます。');
      gameState.startNextDay();
      setDay(gameState.day);
      setPhase('day');
      setAiStatementsStarted(false);
    } finally {
      nightProcessingRef.current = false;
      setIsProcessing(false);
    }
  }, [gameState, gameLogic, nightTarget, addSystemMessage, setPhase, setDay, setGameOver, onGameEnd]);

  if (!gameState) return null;

  const humanRole = ROLES[gameState.getEffectiveRole(human?.id)];
  const alive = gameState.getAlive();
  const isNightPhase = state.phase === 'night';
  const nightTargets: Player[] = isNightPhase && humanAlive ? gameLogic.getNightTargets(human.id) : [];

  return (
    <div className={`screen screen-game ${isNightPhase ? 'night' : ''}`}>
      {/* Role Reveal Overlay */}
      {state.showRoleReveal && humanRole && (
        <RoleReveal roleId={gameState.getEffectiveRole(human.id)}
          rules={gameState.rules} roster={startingRoster(gameState.players)}
          allies={privatePartners(humanRole.id, gameState.players.filter((p: Player) => !p.isHuman),
            gameState.getKnownWerewolves(human.id).map((ally: Player) => ally.name))}
          onClose={() => showRoleReveal(false)} />
      )}

      {/* Header */}
      <div className="game-header">
        <div className="header-left">
          <span className="day-badge">{state.day}日目</span>
          <span className={`phase-badge ${state.phase}`}>
            {state.phase === 'day' ? '☀ 昼' : state.phase === 'vote' ? '🗳 投票' : '🌙 夜'}
          </span>
        </div>
        <span className="alive-count">生存 {alive.length} / {gameState.players.length}</span>
        <div className="header-right">
          {!humanAlive && <span className="dead-badge">💀 観戦中</span>}
          <button onClick={() => showRoleReveal(true)} className="role-badge" style={{ color: `color-mix(in srgb, ${humanRole?.color}, white 42%)` }}
            aria-haspopup="dialog" aria-label={`${humanRole?.name}・役職と村の編成を確認`}>
            {humanRole?.icon} {humanRole?.name}
          </button>
          <MusicButton onPause={isProcessing || state.isGameOver ? undefined : onPause} />
        </div>
      </div>

      {/* Player List */}
      <div className="player-bar">
        {gameState.players.map((p: Player) => (
          <button type="button"
            aria-pressed={filter === p.id}
            aria-label={p.name + 'の発言' + (claims.has(p.id) ? '・' + claims.get(p.id) + 'CO' : '')}
            onClick={() => setFilter(filter === p.id ? null : p.id)}
            key={p.id}
            className={`player-mini ${!alive.includes(p) ? 'dead' : ''} ${p.isHuman ? 'is-human' : ''}`}
            title={p.name}
          >
            <Portrait className="mini-avatar" id={p.id} />
            {!alive.includes(p) ? <span className="mini-status">死亡</span>
              : claims.has(p.id) && <span className="mini-status claim">{claims.get(p.id)}CO</span>}
            <span className="mini-name">{p.isHuman ? "あなた" : p.name}</span>
          </button>
        ))}
      </div>

      {filter && <div className="log-filter">
        <strong>{gameState.getPlayerById(filter)?.name} の発言</strong>
        <button onClick={() => setFilter(null)}>全員に戻る ×</button>
      </div>}
      <div className="chat-area" ref={chatContainerRef} onScroll={event => {
        const area = event.currentTarget;
        followChat.current = area.scrollHeight - area.clientHeight - area.scrollTop < 40;
        setShowLatest(!followChat.current);
      }}>
        {filter && !state.messages.some((m: ChatMessage) => m.sender === filter) &&
          <div className="chat-system"><span className="system-text">まだ発言がありません</span></div>}
        {state.messages.filter((m: ChatMessage) => !filter || m.sender === filter).map((msg: ChatMessage) => (
          <ChatMessageBubble key={msg.id} {...msg} onReply={
            state.phase === 'day' && humanAlive && !state.isGameOver && !msg.isHuman && msg.type === 'statement'
              ? () => {
                const chars = Array.from(msg.content.replace(/\s+/g, ' '));
                const excerpt = chars.slice(0, 60).join('') + (chars.length > 60 ? '…' : '');
                setReply(`↪ ${msg.senderName}「${excerpt}」`);
                chatInput.current?.focus();
              }
              : undefined
          } />
        ))}
      </div>

      {showLatest && (
        <div className="latest-anchor">
          <button className="latest-button" onClick={scrollLatest}>最新の発言へ ↓</button>
        </div>
      )}
      {/* Action Area */}
      <div className="action-area">
        {state.phase === 'day' && !state.isGameOver && humanAlive && (
          <>
            {reply && (
              <div className="reply-preview">
                <span>{reply}</span>
                <button type="button" aria-label="返信を取り消す" onClick={() => setReply('')}>×</button>
              </div>
            )}
            <div className="input-row">
              <input
                ref={chatInput}
                type="text"
                aria-label="みんなに発言する"
                className="chat-input"
                value={inputText}
                onChange={e => setInputText(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && !e.nativeEvent.isComposing && handleSendMessage()}
                placeholder="みんなに発言する"
                disabled={isProcessing}
              />
              <button className="btn btn-send" onClick={handleSendMessage} disabled={isProcessing || !inputText.trim()}>
                送信
              </button>
            </div>
            <div className="action-buttons">
              <button className="btn btn-co" onClick={() => coDialog.current?.showModal()} disabled={isProcessing}>
                役職CO
              </button>
              <dialog ref={coDialog} className="co-menu">
                <form method="dialog">
                  <h3>みんなに宣言する役職</h3>
                  <button className="btn" onClick={() => handleCO('role')}>自分の役職（{humanRole?.name}）</button>
                  {humanRole?.id !== 'seer' && <button className="btn" onClick={() => handleCO('seer')}>占い師</button>}
                  {humanRole?.id !== 'medium' && <button className="btn" onClick={() => handleCO('medium')}>霊能者</button>}
                  <button className="btn btn-ghost">キャンセル</button>
                </form>
              </dialog>
              {humanRole?.id === 'assassin' && !human.usedAssassination && (
                <AssassinAction targets={gameLogic.getVoteTargets(human.id)}
                  onConfirm={id => assassinate(human, id)} />
              )}
              <button className="btn btn-advance" onClick={handleAdvanceToVote} disabled={isProcessing}>
                投票に進む →
              </button>
            </div>
          </>
        )}

        {state.phase === 'day' && !state.isGameOver && !humanAlive && (
          <div className="night-skip">
            <p>あなたは死亡しています。観戦中...</p>
          </div>
        )}

        {state.phase === 'vote' && !state.isGameOver && (
          voteTargets.length > 0 ? (
            <VoteGrid
              targets={voteTargets}
              selectedId={voteTarget}
              onSelect={setVoteTarget}
              onConfirm={() => void resolveVoteRound(voteTarget)}
              disabled={isProcessing}
              isRunoff={runoffIds !== null}
              revealBallots={gameState.rules.voteVisibility === 'public'}
            />
          ) : (
            <div className="night-skip" role="status">
              <p>{runoffIds ? '決選投票を集計中…' : '投票を集計中…'}</p>
            </div>
          )
        )}

        {state.phase === 'night' && !state.isGameOver && humanAlive && (
          nightTargets.length > 0 ? (
            <NightAction
              role={gameState.getEffectiveRole(human.id)}
              day={state.day}
              potions={gameState.witchPotions}
              targets={nightTargets}
              allies={gameState.getKnownWerewolves(human.id).map((ally: Player) => ally.name)}
              disabled={isProcessing}
              selectedId={nightTarget}
              onSelect={setNightTarget}
              onConfirm={handleNightConfirm}
            />
          ) : (
            <div className="night-skip">
              <p>この夜に選べる行動はありません</p>
              <button className="btn btn-primary" onClick={() => handleNightConfirm()} disabled={isProcessing}>
                朝を待つ
              </button>
            </div>
          )
        )}

        {state.phase === 'night' && !state.isGameOver && !humanAlive && (
          <div className="night-skip">
            <p>夜が明けるのを待っています...</p>
          </div>
        )}
      </div>
    </div>
  );
}
