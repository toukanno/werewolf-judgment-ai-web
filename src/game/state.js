/**
 * 人狼ジャッジメント - Game State Manager
 * Manages all game state including players, phases, roles, and role-specific tracking
 */

import { normalizeRoomRules } from './rules.js';

// 同じ村を別タブで開き、盤面に変化がない場合も再開前と区別できるようにする。
const newSaveSession = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

class GameState {
  #savedSnapshot;
  #sessionId;

  constructor(rules) {
    this.reset(rules);
  }

  reset(rules = this.rules) {
    this.#savedSnapshot = undefined;
    this.#sessionId = undefined;
    this.saveConflict = false;
    this.rules = normalizeRoomRules(rules);
    this.players = [];
    this.day = 1;
    this.phase = "day";
    this.log = [];
    this.messages = [];
    this.runoffIds = null;
    this.currentSpeakerIndex = -1;
    this.voteHistory = [];
    this.executedToday = null;
    this.isGameOver = false;
    this.winner = null;

    // Role-specific state tracking
    this.divinedPlayers = {};
    this.mediumResults = [];
    this.lastGuardTarget = null;
    this.trapTarget = null;
    this.foxAlive = true;
    this.loversIds = [];
    this.zombieIds = [];
    this.elderUsedLife = false;
    this.witchPotions = { revive: true, poison: true };
    this.priestUsed = false;
    this.shrineUsed = false;
    this.assassinUsed = false;
    this.dictatorUsed = false;
    this.dictatorTarget = null;
    this.greedyWolfUsed = false;
    this.reviveWolfUsed = false;
    this.seerAlive = true;
    this.talkativeWolfWord = null;
    this.healTargets = {};
    this.roleOverrides = {};
    this.suspendedPlayers = [];
    this.framed = {};
    this.sickWolves = [];
  }

  initPlayers(playerName, playerCount, composition) {
    // Use provided composition or fall back to default preset
    const comp = composition || (DEFAULT_PRESETS[playerCount] && DEFAULT_PRESETS[playerCount].composition) || { villager: playerCount - 2, werewolf: 2 };
    if (!comp) throw new Error(`Invalid player count: ${playerCount}`);

    const roleList = [];
    for (const [roleId, count] of Object.entries(comp)) {
      for (let i = 0; i < count; i++) roleList.push(roleId);
    }

    // Fisher-Yates shuffle
    for (let i = roleList.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [roleList[i], roleList[j]] = [roleList[j], roleList[i]];
    }

    // sort の比較関数を乱数にすると先頭付近の AI が選ばれやすく偏るため Fisher-Yates で混ぜる
    const shuffledAI = [...AI_PLAYERS];
    for (let i = shuffledAI.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffledAI[i], shuffledAI[j]] = [shuffledAI[j], shuffledAI[i]];
    }
    const aiCount = playerCount - 1;

    this.players = [];

    // Human player
    this.players.push({
      id: "human",
      name: playerName,
      role: roleList[0],
      isHuman: true,
      isAlive: true,
      personality: null,
      style: null,
      avatarColor: "#ffd54f",
      avatarBg: "#ff6f00",
      initial: playerName.charAt(0) || "P"
    });

    // AI players
    for (let i = 0; i < aiCount; i++) {
      const ai = shuffledAI[i];
      this.players.push({
        id: ai.id,
        name: ai.name,
        role: roleList[i + 1],
        isHuman: false,
        isAlive: true,
        personality: ai.personality,
        style: ai.style,
        avatarColor: ai.avatarColor,
        avatarBg: ai.avatarBg,
        initial: ai.initial
      });
    }

    this.setupRolePairs();
    this.setupStartingAbilities();
  }

  setupRolePairs() {
    // Find lovers and setup their pair
    const lovers = this.players.filter(p => p.role === 'lover' || this.roleOverrides[p.id] === 'lover');
    if (lovers.length === 2) {
      this.loversIds = [lovers[0].id, lovers[1].id];
    }
  }

  setupStartingAbilities() {
    // Talkative wolf gets a word
    this.players.forEach(p => {
      if (this.getEffectiveRole(p.id) === 'talkativeWolf') {
        this.talkativeWolfWord = this.getRandomWord();
      }
    });
  }

  getRandomWord() {
    const words = ['月', '狼', '夜', '襲撃', '投票', '村人', '秘密', '勝利', '生存'];
    return words[Math.floor(Math.random() * words.length)];
  }

  getAlive() {
    return this.players.filter(p => p.isAlive && !this.suspendedPlayers.includes(p.id));
  }

  // Aliases for compatibility
  getAlivePlayers() { return this.getAlive(); }
  getAliveVillagers() { return this.getAliveVillageTeam(); }

  getAliveVillageTeam() {
    return this.getAlive().filter(p => {
      const role = ROLES[this.getEffectiveRole(p.id)];
      return role && role.team === "village";
    });
  }

  // (duplicate alias removed — see line 131)

  getAliveWerewolves() {
    // 勝敗・罠・反撃は襲撃する人狼だけで判定する。狂人を含む陣営全体は getAliveWerewolfTeam。
    return this.getAlive().filter(p => {
      const role = ROLES[this.getEffectiveRole(p.id)];
      return role?.team === "werewolf" && role.ability === "attack";
    });
  }

  getKnownWerewolves(playerId) {
    const roleId = this.getEffectiveRole(playerId);
    const role = ROLES[roleId];
    const mayKnowWolves = role?.ability === 'attack' && role.team === 'werewolf';
    if (!mayKnowWolves && roleId !== 'fanatic' && roleId !== 'whisperMad') return [];

    return this.getAliveWerewolves().filter(player =>
      player.id !== playerId && ROLES[this.getEffectiveRole(player.id)]?.ability === 'attack'
    );
  }

  getAliveWerewolfTeam() {
    return this.getAlive().filter(p => {
      const role = ROLES[this.getEffectiveRole(p.id)];
      return role && role.team === "werewolf";
    });
  }

  getAliveByRole(roleId) {
    return this.getAlive().filter(p => this.getEffectiveRole(p.id) === roleId);
  }

  getHuman() {
    return this.players.find(p => p.isHuman);
  }

  getPlayerById(id) {
    return this.players.find(p => p.id === id);
  }

  getEffectiveRole(playerId) {
    return this.roleOverrides[playerId] || this.getPlayerById(playerId)?.role;
  }

  getOriginalRole(playerId) {
    return this.getPlayerById(playerId)?.role;
  }

  isWerewolf(playerId) {
    const role = ROLES[this.getEffectiveRole(playerId)];
    return role && role.team === "werewolf";
  }

  appearsAsWerewolf(playerId) {
    if (this.framed[playerId]) return true;
    const role = ROLES[this.getEffectiveRole(playerId)];
    return role && role.appearAsWerewolf;
  }

  killPlayer(id, cause = 'unknown', rescue) {
    const p = this.getPlayerById(id);
    if (!p || !p.isAlive) return;

    // 蘇生薬は今夜の最初の致死効果だけを打ち消す。死亡の公開や継承、後追いも発生しない。
    if (rescue?.target === id && !rescue.used) {
      rescue.used = true;
      return;
    }
    p.isAlive = false;
    const roleId = this.getEffectiveRole(id);
    const role = ROLES[roleId];

    // Handle lover death
    if (this.loversIds.includes(id)) {
      const loverId = this.loversIds[0] === id ? this.loversIds[1] : this.loversIds[0];
      const lover = this.getPlayerById(loverId);
      if (lover && lover.isAlive) {
        this.killPlayer(loverId, 'lover_death', rescue);
      }
    }

    // Handle noble death (slave takes the hit)
    if (roleId === 'noble' && cause === 'attack') {
      const slave = this.players.find(s =>
        s.isAlive && this.getEffectiveRole(s.id) === 'slave'
      );
      if (slave) {
        p.isAlive = true;
        this.killPlayer(slave.id, 'slave_protection', rescue);
        return;
      }
    }

    // 身代わりで助かった人には死因を残さない。個人の勝敗に使うためプレイヤーと一緒に保存する。
    p.deathCause = cause;

    // Handle seer apprentice inheritance
    if (roleId === 'seer') {
      this.seerAlive = false;
      const apprentice = this.players.find(a =>
        a.isAlive && this.getEffectiveRole(a.id) === 'seerApprentice'
      );
      if (apprentice) {
        this.roleOverrides[apprentice.id] = 'seer';
      }
    }

    // Handle immoralist linked to fox
    if (roleId === 'fox') {
      this.foxAlive = this.getAliveByRole('fox').length > 0;
      const immoralist = this.players.find(im =>
        im.isAlive && this.getEffectiveRole(im.id) === 'immoralist'
      );
      if (immoralist) {
        this.killPlayer(immoralist.id, 'immoralist_bond', rescue);
      }
    }

    this.addLog('死亡', `${p.name}が死亡しました（${cause}）`, null,
      cause === 'execution' ? `${p.name}が処刑されました` : `${p.name}が死亡しました`);
  }

  revivePlayer(playerId) {
    const p = this.getPlayerById(playerId);
    if (p) {
      p.isAlive = true;
      delete p.deathCause;
      if (this.getEffectiveRole(playerId) === 'fox') this.foxAlive = true;
      this.suspendedPlayers = this.suspendedPlayers.filter(id => id !== playerId);
    }
  }

  convertToZombie(playerId) {
    const p = this.getPlayerById(playerId);
    if (p && this.getEffectiveRole(playerId) !== 'zombie') {
      this.roleOverrides[playerId] = 'zombie';
      this.zombieIds.push(playerId);
      this.addLog('変身', `${p.name}がゾンビになりました`, null);
    }
  }

  convertToWerewolf(playerId) {
    const p = this.getPlayerById(playerId);
    if (p) {
      this.roleOverrides[playerId] = 'werewolf';
      this.addLog('変身', `${p.name}が人狼に変わりました`, null);
    }
  }

  /**
   * content は死因や変身など内部の事実を含む。村の全員が知ってよい文だけを publicContent に渡す。
   */
  addLog(type, content, sender, publicContent = null) {
    this.log.push({
      type,
      content,
      publicContent,
      sender: sender || null,
      day: this.day,
      phase: this.phase,
      time: Date.now()
    });
  }

  /** AIへ渡す議論には、昼に生存者が全員へ送った発言（COを含む）だけを加える。 */
  recordStatement({ type, sender, content }) {
    if (this.phase !== 'day' || type !== 'statement' || typeof content !== 'string' || !content.trim()) return;
    const speaker = this.getAlive().find(player => player.id === sender);
    if (speaker) this.addLog('発言', content, speaker.name, content);
  }

  /** 全員が知っている出来事だけを返す。公開文の無い記録（前の版の保存データを含む）は出さない。 */
  getPublicLog() {
    return this.log
      .filter(entry => entry.publicContent)
      .map(entry => ({ sender: entry.sender, content: entry.publicContent }));
  }

  checkWinCondition() {
    const wolves = this.getAliveWerewolves().length;
    if (wolves === 0) {
      // 最後の人狼が倒れた時点で、仮死の赤ずきんは生存人数にも戻る。
      this.suspendedPlayers = this.suspendedPlayers.filter(id =>
        this.getEffectiveRole(id) !== 'redHood' || !this.getPlayerById(id)?.isAlive);
    }
    const alive = this.getAlive();
    const zombies = alive.filter(p => this.getEffectiveRole(p.id) === 'zombie').length;
    const villagers = alive.filter(p => {
      const role = ROLES[this.getEffectiveRole(p.id)];
      return role && role.team === "village";
    }).length;
    // 旧版では最初の妖狐が死んだ時点で foxAlive が false になっていた。再開時も実際の生存者を優先する。
    const foxAlive = alive.some(p => this.getEffectiveRole(p.id) === 'fox');
    this.foxAlive = foxAlive;

    // Lover win: only the two lovers remain (checked first — highest priority)
    if (this.loversIds.length === 2) {
      const l1 = this.getPlayerById(this.loversIds[0]);
      const l2 = this.getPlayerById(this.loversIds[1]);
      if (l1 && l2 && l1.isAlive && l2.isAlive &&
          alive.length === 2 && alive.every(p => this.loversIds.includes(p.id))) {
        this.isGameOver = true;
        this.winner = "lover";
        return "lover";
      }
    }

    // Zombie win condition
    if (zombies > 0 && zombies >= (villagers + wolves)) {
      this.isGameOver = true;
      this.winner = "zombie";
      return "zombie";
    }

    // Werewolf win condition — fox overrides if alive
    if (wolves > 0 && wolves >= villagers) {
      if (foxAlive) {
        this.isGameOver = true;
        this.winner = "fox";
        return "fox";
      }
      this.isGameOver = true;
      this.winner = "werewolf";
      return "werewolf";
    }

    // Village win condition — fox overrides if alive
    if (wolves === 0 && zombies === 0) {
      if (foxAlive) {
        this.isGameOver = true;
        this.winner = "fox";
        return "fox";
      }
      this.isGameOver = true;
      this.winner = "village";
      return "village";
    }

    return null;
  }

  /** 夜の結果を適用し終えたあとに呼ぶ。翌日の昼に進めてから保存し、同じ夜をやり直せないようにする。 */
  startNextDay() {
    this.day += 1;
    this.phase = 'day';
    this.executedToday = null;
    this.currentSpeakerIndex = -1;
    this.runoffIds = null;
    this.save();
  }

  // localStorage persistence
  static SAVE_KEY = "werewolf_game_save";
  static SAVE_VERSION = 3;

  save({ messages = this.messages, runoffIds = this.runoffIds, currentSpeakerIndex = this.currentSpeakerIndex } = {}) {
    try {
      this.saveConflict = false;
      if (typeof localStorage === "undefined") return false;
      if (this.isGameOver) {
        this.clearSave();
        return false;
      }
      // 新規開始時だけ既存の保存を引き継ぐ。容量不足で失敗しても比較元を変えない。
      if (this.#savedSnapshot === undefined) this.#savedSnapshot = localStorage.getItem(GameState.SAVE_KEY);
      // 画面に出た直近の発言と進行位置だけを追加する。AI本体や接続設定は含めない。
      this.messages = messages.slice(-500);
      this.runoffIds = this.phase === 'vote' ? runoffIds : null;
      this.currentSpeakerIndex = this.phase === 'day' ? currentSpeakerIndex : -1;
      const data = {
        version: GameState.SAVE_VERSION,
        sessionId: this.#sessionId ?? newSaveSession(),
        rules: this.rules,
        players: this.players,
        day: this.day,
        phase: this.phase,
        messages: this.messages,
        runoffIds: this.runoffIds,
        currentSpeakerIndex: this.currentSpeakerIndex,
        log: this.log.slice(-100),
        voteHistory: this.voteHistory,
        executedToday: this.executedToday,
        isGameOver: this.isGameOver,
        winner: this.winner,
        divinedPlayers: this.divinedPlayers,
        mediumResults: this.mediumResults,
        lastGuardTarget: this.lastGuardTarget,
        trapTarget: this.trapTarget,
        foxAlive: this.foxAlive,
        loversIds: this.loversIds,
        zombieIds: this.zombieIds,
        elderUsedLife: this.elderUsedLife,
        witchPotions: this.witchPotions,
        priestUsed: this.priestUsed,
        shrineUsed: this.shrineUsed,
        assassinUsed: this.assassinUsed,
        dictatorUsed: this.dictatorUsed,
        dictatorTarget: this.dictatorTarget,
        greedyWolfUsed: this.greedyWolfUsed,
        reviveWolfUsed: this.reviveWolfUsed,
        seerAlive: this.seerAlive,
        talkativeWolfWord: this.talkativeWolfWord,
        healTargets: this.healTargets,
        roleOverrides: this.roleOverrides,
        suspendedPlayers: this.suspendedPlayers,
        framed: this.framed,
        sickWolves: this.sickWolves
      };
      const next = JSON.stringify(data);
      if (localStorage.getItem(GameState.SAVE_KEY) !== this.#savedSnapshot) {
        this.saveConflict = true;
        return false;
      }
      localStorage.setItem(GameState.SAVE_KEY, next);
      this.#savedSnapshot = next;
      this.#sessionId = data.sessionId;
      return true;
    } catch {
      return false;
    }
  }

  load() {
    try {
      if (typeof localStorage === "undefined") return false;
      const raw = localStorage.getItem(GameState.SAVE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      // 旧版（version 1・2）は追加項目を下の既定値で補って復元する。未知の将来版は読まない。
      if (!data || !Number.isInteger(data.version) || data.version < 1 ||
          data.version > GameState.SAVE_VERSION || data.isGameOver ||
          !Number.isSafeInteger(data.day) || data.day < 1 || !['day', 'vote', 'night'].includes(data.phase) ||
          !Array.isArray(data.players) || data.players.length > 20 ||
          !data.players.every(p => typeof p?.id === 'string' && typeof p.name === 'string' &&
            typeof p.isAlive === 'boolean' && Object.hasOwn(ROLES, p.role)) ||
          data.players.filter(p => p.isHuman).length !== 1 ||
          new Set(data.players.map(p => p.id)).size !== data.players.length) return false;

      const messages = Array.isArray(data.messages) ? data.messages.slice(-500).filter(m =>
        typeof m?.id === 'string' && typeof m.content === 'string' && typeof m.sender === 'string' &&
        typeof m.senderName === 'string' && ['statement', 'vote', 'night', 'system'].includes(m.type)
      ) : [];
      const runoff = data.phase === 'vote' && Array.isArray(data.runoffIds)
        ? [...new Set(data.runoffIds.filter(id => data.players.some(p => p.id === id && p.isAlive)))] : [];
      const cursor = data.currentSpeakerIndex;
      Object.assign(this, {
        rules: normalizeRoomRules(data.rules),
        players: data.players,
        day: data.day,
        phase: data.phase,
        messages,
        runoffIds: runoff.length >= 2 ? runoff : null,
        currentSpeakerIndex: data.phase === 'day' && Number.isInteger(cursor) &&
          cursor >= 0 && cursor < data.players.length ? cursor : -1,
        log: Array.isArray(data.log) ? data.log : [],
        voteHistory: data.voteHistory || [],
        executedToday: data.executedToday || null,
        isGameOver: data.isGameOver || false,
        winner: data.winner || null,
        divinedPlayers: data.divinedPlayers || {},
        mediumResults: data.mediumResults || [],
        lastGuardTarget: data.lastGuardTarget || null,
        trapTarget: data.trapTarget || null,
        foxAlive: data.foxAlive !== false,
        loversIds: Array.isArray(data.loversIds) ? data.loversIds : [],
        zombieIds: Array.isArray(data.zombieIds) ? data.zombieIds : [],
        elderUsedLife: data.elderUsedLife || false,
        witchPotions: data.witchPotions || { revive: true, poison: true },
        priestUsed: data.priestUsed || false,
        shrineUsed: data.shrineUsed || false,
        assassinUsed: data.assassinUsed || false,
        dictatorUsed: data.dictatorUsed || false,
        dictatorTarget: data.dictatorTarget || null,
        greedyWolfUsed: data.greedyWolfUsed || false,
        reviveWolfUsed: data.reviveWolfUsed || false,
        seerAlive: data.seerAlive !== false,
        talkativeWolfWord: data.talkativeWolfWord || null,
        healTargets: data.healTargets || {},
        roleOverrides: data.roleOverrides || {},
        suspendedPlayers: Array.isArray(data.suspendedPlayers) ? data.suspendedPlayers : [],
        framed: data.framed || {},
        sickWolves: data.sickWolves || []
      });
      this.#savedSnapshot = raw;
      this.#sessionId = newSaveSession();
      this.saveConflict = false;
      return true;
    } catch {
      return false;
    }
  }

  clearSave() {
    try {
      // 自分の保存に成功しなかった村や、別のタブに引き継いだ村は削除しない。
      if (this.#sessionId && localStorage.getItem(GameState.SAVE_KEY) === this.#savedSnapshot) {
        localStorage.removeItem(GameState.SAVE_KEY);
      }
    } catch { }
  }

  static hasSavedGame() {
    return new GameState().load();
  }
}

export { GameState };
