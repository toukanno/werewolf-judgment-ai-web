import { Portrait } from './Portrait';
import { useState, useEffect, useRef, useCallback } from 'react';
import type { ChatMessage, NightEvent, Player, VoteResolution } from '../types';
import { useAI } from '../hooks/useAI';
import { ChatMessageBubble } from './ChatMessage';
import { VoteGrid } from './VoteGrid';
import { NightAction } from './NightAction';
import { RoleReveal } from './RoleReveal';
// @ts-ignore
import { ROLES, TEAM_INFO } from '../data/roles.js';

interface Props {
  game: any;
  onGameEnd: () => void;
}

export function GameScreen({ game, onGameEnd }: Props) {
  const { state, addMessage, addSystemMessage, setPhase, setDay, setAiSpeaking, setSpeakerIndex, setGameOver, showRoleReveal, showDeathEffect } = game;
  const { gameState, gameLogic } = state;

  const [filter, setFilter] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [humanSpoken, setHumanSpoken] = useState(false);
  const [voteTarget, setVoteTarget] = useState<string | null>(null);
  const [runoffIds, setRunoffIds] = useState<string[] | null>(null);
  const [nightTarget, setNightTarget] = useState<string | null>(null);
  const [aiStatementsStarted, setAiStatementsStarted] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const coDialog = useRef<HTMLDialogElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);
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

  // Auto-scroll on new messages
  useEffect(() => {
    if (!filter) messagesEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [state.messages, filter]);

  useEffect(() => { setFilter(null); }, [state.phase]);

  // Start AI statements when day phase begins
  useEffect(() => {
    if (state.phase === 'day' && !aiStatementsStarted && !state.isGameOver && gameState) {
      setAiStatementsStarted(true);
      addSystemMessage(`【${state.day}日目 - 昼】議論の時間です`);
      aiRef.current.runAiStatements();
    }
  }, [state.phase, state.day, aiStatementsStarted, state.isGameOver, gameState, addSystemMessage]);

  // Is the human player alive?
  const human = gameState?.getHuman();
  const humanAlive = human?.isAlive ?? false;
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
    if (!h || !h.isAlive) return;

    const msg: ChatMessage = {
      id: `msg_${Date.now()}`,
      sender: h.id,
      senderName: h.name,
      content: inputText.trim(),
      isHuman: true,
      avatarColor: h.avatarColor,
      avatarBg: h.avatarBg,
      initial: h.initial,
      type: 'statement',
    };
    setFilter(null);
    addMessage(msg);
    const text = inputText.trim();
    setInputText('');
    setHumanSpoken(true);

    await aiRef.current.getAiReactions(text);
  }, [inputText, gameState, addMessage]);

  const handleCO = useCallback(async (type: string) => {
    if (!gameState) return;
    const h = gameState.getHuman();
    if (!h || !h.isAlive) return;
    const role = ROLES[h.role];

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
    addMessage(msg);
    setHumanSpoken(true);
    await aiRef.current.getAiReactions(coText);
  }, [gameState, addMessage]);

  const handleAdvanceToVote = useCallback(() => {
    aiRef.current.cancel();
    if (gameState) gameState.phase = 'vote';
    setPhase('vote');
    setVoteTarget(null);
    setRunoffIds(null);
    addSystemMessage('【投票フェーズ】処刑する人を選んでください');
  }, [gameState, setPhase, addSystemMessage]);

  const resolveVoteRound = useCallback(async (selectedId: string | null) => {
    if (!gameState || !gameLogic || isResolvingVote.current) return;

    const humanPlayer = gameState.getHuman();
    const eligible: Player[] = gameLogic.getVoteTargets(humanPlayer.id, runoffIds);
    if (eligible.length > 0 && !eligible.some(target => target.id === selectedId)) return;

    isResolvingVote.current = true;
    setIsProcessing(true);

    try {
      const ballots = await aiRef.current.getAiVotes(runoffIds);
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
        gameState.save();
        setTimeout(onGameEnd, 1500);
        return;
      }

      gameState.phase = 'night';
      gameState.save();
      setRunoffIds(null);
      setPhase('night');
      setNightTarget(null);
      addSystemMessage('【夜】能力を使用してください');
    } catch (error) {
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
  }, [gameState, gameLogic, runoffIds, addMessage, addSystemMessage, setPhase, setGameOver, onGameEnd]);

  const shouldAutoVote = state.phase === 'vote' && voteTargets.length === 0;
  useEffect(() => {
    if (!gameState || state.isGameOver || isProcessing || !shouldAutoVote) return;
    void resolveVoteRound(null);
  }, [gameState, state.isGameOver, isProcessing, shouldAutoVote, resolveVoteRound]);

  const handleNightConfirm = useCallback(async () => {
    if (!gameState || !gameLogic) return;
    // Guard against double-confirm (button mashing / auto-advance effect
    // racing a manual click): resolveNight must run once per night.
    // isProcessing state alone is not synchronous enough for this.
    if (nightProcessingRef.current) return;
    nightProcessingRef.current = true;
    setIsProcessing(true);

    try {
      const h = gameState.getHuman();
      const humanRole = ROLES[gameState.getEffectiveRole(h.id)];

      const actions: Record<string, string> = await aiRef.current.getAiNightActions();

      // Add human action only if alive and has ability
      const eligible: Player[] = gameLogic.getNightTargets(h.id);
      if (humanRole && nightTarget && eligible.some(target => target.id === nightTarget)) {
        actions[humanRole.ability] = nightTarget;
      }

      const result = gameLogic.resolveNight(actions);

      // Show results to human
      if (h.isAlive && result.divineTarget && humanRole?.ability === 'divine') {
        const targetPlayer = gameState.getPlayerById(result.divineTarget);
        addSystemMessage(`占い結果: ${targetPlayer?.name || '???'}は【${result.divineResult === 'werewolf' ? '人狼' : '村人'}】`);
      }

      if (h.isAlive && result.sageTarget && humanRole?.ability === 'sageDiv') {
        const targetPlayer = gameState.getPlayerById(result.sageTarget);
        const targetRole = ROLES[result.sageResult];
        addSystemMessage(`調査結果: ${targetPlayer?.name || '???'}の役職は【${targetRole?.name || '???'}】`);
      }

      if (h.isAlive && result.investigateTarget && humanRole?.ability === 'investigate') {
        const targetPlayer = gameState.getPlayerById(result.investigateTarget);
        const targetRole = ROLES[result.investigateResult];
        addSystemMessage(`調査結果: ${targetPlayer?.name || '???'}の役職は【${targetRole?.name || '???'}】`);
      }

      if (h.isAlive && result.paladinTarget && humanRole?.ability === 'paladinCheck') {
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
        }
      }

      if (h.isAlive && result.mediumResult && humanRole?.ability === 'mediumDive') {
        addSystemMessage(`霊能結果: ${result.mediumResult.name}は【${result.mediumResult.result === 'werewolf' ? '人狼' : '村人'}】`);
      }

      if (result.killed.length > 0) {
        result.killed.forEach((id: string) => {
          const p = gameState.getPlayerById(id);
          addSystemMessage(`${p?.name || '???'}が無残な姿で発見されました...`);
        });
      } else {
        addSystemMessage('昨晩は誰も襲撃されませんでした');
      }

      gameState.save();

      const winner = gameState.checkWinCondition();
      if (winner) {
        setGameOver(winner);
        setTimeout(onGameEnd, 1500);
        setIsProcessing(false);
        return;
      }

      // Advance to next day
      gameState.day += 1;
      gameState.phase = 'day';
      gameState.executedToday = null;
      setDay(gameState.day);
      setPhase('day');
      setAiStatementsStarted(false);
      setHumanSpoken(false);
    } catch (e) {
      console.error('Night error:', e);
      addSystemMessage('夜フェーズでエラーが発生しました。次の日に進みます。');
      gameState.day += 1;
      gameState.phase = 'day';
      gameState.executedToday = null;
      setDay(gameState.day);
      setPhase('day');
      setAiStatementsStarted(false);
      setHumanSpoken(false);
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
      {state.showRoleReveal && state.humanRole && (
        <RoleReveal roleId={state.humanRole} allowConsecutiveGuard={gameState.rules.allowConsecutiveGuard} onClose={() => showRoleReveal(false)} />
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
          <button onClick={() => showRoleReveal(true)} className="role-badge" style={{ color: humanRole?.color }}>
            {humanRole?.icon} {humanRole?.name}
          </button>
        </div>
      </div>

      {/* Player List */}
      <div className="player-bar">
        {gameState.players.map((p: any) => (
          <button type="button"
            aria-pressed={filter === p.id}
            aria-label={p.name + 'の発言'}
            onClick={() => setFilter(filter === p.id ? null : p.id)}
            key={p.id}
            className={`player-mini ${!p.isAlive ? 'dead' : ''} ${p.isHuman ? 'is-human' : ''}`}
            title={p.name}
          >
            <Portrait className="mini-avatar" id={p.id} />
            <span className="mini-name">{p.isAlive ? (p.isHuman ? "あなた" : p.name) : "死亡"}</span>
          </button>
        ))}
      </div>

      {filter && <div className="log-filter">
        <strong>{gameState.getPlayerById(filter)?.name} の発言</strong>
        <button onClick={() => setFilter(null)}>全員に戻る ×</button>
      </div>}
      <div className="chat-area" ref={chatContainerRef}>
        {filter && !state.messages.some((m: ChatMessage) => m.sender === filter) &&
          <div className="chat-system"><span className="system-text">まだ発言がありません</span></div>}
        {state.messages.filter((m: ChatMessage) => !filter || m.sender === filter).map((msg: ChatMessage) => (
          <ChatMessageBubble key={msg.id} {...msg} />
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Action Area */}
      <div className="action-area">
        {state.phase === 'day' && !state.isGameOver && humanAlive && (
          <>
            <div className="input-row">
              <input
                type="text"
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
              <button className="btn btn-primary" onClick={handleNightConfirm} disabled={isProcessing}>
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
