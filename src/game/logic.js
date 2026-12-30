/**
 * 人狼ジャッジメント - Game Logic Engine
 * Handles vote tallying, night ability resolution, and complex role interactions
 */

/** resolveNight が処理できる能力。ここに無い能力は、対象を選んでも何も起きない。 */
const NIGHT_ABILITIES = new Set([
  'guard', 'trap', 'heal', 'bless', 'attack', 'divine', 'sageDiv', 'fakeDivine', 'weakDivine',
  'sorcery', 'investigate', 'paladinCheck', 'frame', 'flee', 'gift', 'witch', 'housekeep',
]);

class GameLogic {
  constructor(state, ai) {
    this.state = state;
    this.ai = ai;
  }

  assassinate(actorId, targetId) {
    const state = this.state;
    const alive = state.getAlive();
    const assassin = alive.find(p => p.id === actorId);
    if (state.phase !== 'day' || state.isGameOver || !assassin || assassin.usedAssassination ||
        state.getEffectiveRole(actorId) !== 'assassin' || actorId === targetId ||
        !alive.some(p => p.id === targetId)) return [];
    assassin.usedAssassination = true;
    state.assassinUsed = true;
    state.killPlayer(targetId, 'assassination');
    return alive.filter(p => !p.isAlive);
  }

  getVoteTargets(voterId, candidateIds = null) {
    const alive = this.state.getAlive();
    if (!alive.some(player => player.id === voterId)) return [];
    return alive.filter(player => player.id !== voterId && (
      candidateIds === null || candidateIds.includes(player.id)
    ));
  }

  /** Collect eligible ballots and apply the mayor's vote weight. */
  countVotes(ballots, candidateIds) {
    const votes = {};
    const counts = Object.create(null);
    for (const [voterId, targetId] of Object.entries(ballots)) {
      if (!this.getVoteTargets(voterId, candidateIds).some(player => player.id === targetId)) continue;
      votes[voterId] = targetId;
      const weight = this.state.getEffectiveRole(voterId) === 'mayor' ? 2 : 1;
      counts[targetId] = (counts[targetId] || 0) + weight;
    }

    const highest = Math.max(0, ...Object.values(counts));
    const leaders = Object.keys(counts).filter(id => counts[id] === highest);
    return { votes, counts, leaders };
  }

  tallyVotes(votes) {
    const { leaders } = this.countVotes(votes, null);
    const executed = leaders.length === 0 ? null : leaders[Math.floor(Math.random() * leaders.length)];
    this.state.executedToday = executed;
    return executed;
  }

  resolveVote(ballots, candidateIds = null) {
    const { votes, counts, leaders } = this.countVotes(ballots, candidateIds);
    const tieBreak = this.state.rules.tieBreak;
    const tied = leaders.length > 1;
    const runoffIds = tied && tieBreak === 'runoff' && candidateIds === null ? leaders : [];
    const executedId = leaders.length === 0 || runoffIds.length > 0 || (tied && tieBreak === 'skip')
      ? null
      : leaders.length === 1 ? leaders[0] : leaders[Math.floor(Math.random() * leaders.length)];
    this.state.executedToday = executedId;
    return { executedId, runoffIds, votes, counts };
  }

  /**
   * Handle execution and its side effects
   */
  handleExecution(playerId) {
    const p = this.state.getPlayerById(playerId);
    if (!p) return;

    const roleId = this.state.getEffectiveRole(playerId);
    const role = ROLES[roleId];

    // Black cat: random non-wolf dies
    if (roleId === 'blackCat') {
      const nonWolves = this.state.getAlive().filter(player =>
        player.id !== playerId && !this.state.isWerewolf(player.id)
      );
      if (nonWolves.length > 0) {
        const victim = nonWolves[Math.floor(Math.random() * nonWolves.length)];
        this.state.killPlayer(victim.id, 'blackCat');
        this.state.addLog('処刑', `黒猫の効果により${victim.name}が死亡しました`, null);
      }
    }

    // Nekomata: random player dies
    if (roleId === 'nekomata') {
      const others = this.state.getAlive().filter(player => player.id !== playerId);
      if (others.length > 0) {
        const victim = others[Math.floor(Math.random() * others.length)];
        this.state.killPlayer(victim.id, 'nekomata');
        this.state.addLog('処刑', `猫又の効果により${victim.name}が死亡しました`, null);
      }
    }

    // Straw doll: drag someone down on execution
    if (roleId === 'strawDoll') {
      const candidates = this.state.getAlive().filter(player => player.id !== playerId);
      if (candidates.length > 0) {
        // Select a random target (UI-driven selection for human players
        // can override this via strawDollTarget if set on state)
        const victim = this.state.strawDollTarget
          ? this.state.getPlayerById(this.state.strawDollTarget)
          : candidates[Math.floor(Math.random() * candidates.length)];
        if (victim && victim.isAlive) {
          this.state.killPlayer(victim.id, 'strawDoll');
          this.state.addLog('処刑', `わら人形の効果により${victim.name}が道連れになりました`, null);
        }
        this.state.strawDollTarget = null;
      }
    }

    // Kill the executed player first, then trigger side effects
    this.state.killPlayer(playerId, 'execution');

    // Queen: all non-wolf, non-fox die
    if (roleId === 'queen') {
      const toKill = this.state.getAlive().filter(player =>
        !this.state.isWerewolf(player.id) &&
        this.state.getEffectiveRole(player.id) !== 'fox'
      );
      toKill.forEach(victim => {
        this.state.killPlayer(victim.id, 'queen');
      });
      if (toKill.length > 0) {
        this.state.addLog('処刑', `女王の効果により${toKill.length}人が死亡しました`, null);
      }
    }
  }

  getWitchActions() {
    const actions = [];
    if (this.state.witchPotions.revive) actions.push('witchRevive');
    if (this.state.day >= 2 && this.state.witchPotions.poison) actions.push('witchPoison');
    return actions;
  }

  // 夜の開始時点で、最終的に採用された行動者と対象の組を確認する。
  // 旧来の行動者指定なしの入力も処理するが、訪問者の正体は推測しない。
  prepareNightActions(submitted, actors) {
    const actions = { ...submitted };
    const available = this.getWitchActions();
    const both = actions.witchRevive && actions.witchPoison;
    for (const key of ['witchRevive', 'witchPoison']) {
      if (both || !available.includes(key)) delete actions[key];
    }

    const visitors = new Set();
    let housekeeper;
    for (const [key, target] of Object.entries(actions)) {
      if (key === 'divine' && Array.isArray(target)) {
        const actorIds = Array.isArray(actors.divine) ? actors.divine : [];
        const seenActors = new Set();
        const pairs = [];
        target.forEach((divineTarget, index) => {
          const divineActorId = actorIds[index];
          if (!divineActorId || seenActors.has(divineActorId)) return;
          const divineActor = this.state.getPlayerById(divineActorId);
          if (!divineActor || ROLES[this.state.getEffectiveRole(divineActorId)]?.ability !== 'divine') return;
          if (!this.getNightTargets(divineActorId).some(player => player.id === divineTarget)) return;
          seenActors.add(divineActorId);
          pairs.push(divineTarget);
          if (divineTarget === actions.housekeep) visitors.add(divineActorId);
        });
        if (pairs.length) actions.divine = pairs;
        else delete actions.divine;
        continue;
      }
      let actorId = actors[key];
      if (!Object.hasOwn(actors, key)) {
        if (key !== 'housekeep') continue;
        const keepers = this.state.getAliveByRole('housekeeper');
        if (keepers.length === 1) actorId = keepers[0].id;
      }
      const ability = available.includes(key) ? 'witch' : key;
      const actor = this.state.getPlayerById(actorId);
      if (!actor || key === 'witch' || ROLES[this.state.getEffectiveRole(actorId)]?.ability !== ability) {
        delete actions[key];
        continue;
      }
      const targets = this.getNightTargets(actorId);
      const eligible = id => targets.some(player => player.id === id);
      if (key === 'attack' && Array.isArray(target)) {
        actions.attack = target.filter(eligible);
      } else if (!eligible(target)) {
        delete actions[key];
        continue;
      }
      if (key === 'housekeep') housekeeper = actor;
      else if (key === 'attack' && this.state.sickWolves.length) continue;
      else if ([].concat(actions[key]).includes(actions.housekeep)) visitors.add(actorId);
    }
    return { actions, housekeeper, visitors };
  }

  /**
   * Resolve all night actions in proper order
   */
  resolveNight(submitted, actors = {}) {
    const { actions, housekeeper, visitors } = this.prepareNightActions(submitted, actors);
    const rescue = { target: actions.witchRevive, used: false };
    const result = {
      killed: [],
      guarded: null,
      trapped: null,
      healed: [],
      blessed: null,
      divineResult: null,
      divineTarget: null,
      divineResults: [],
      sageResult: null,
      sageTarget: null,
      investigateResult: null,
      investigateTarget: null,
      paladinResult: null,
      paladinTarget: null,
      mediumResult: null,
      events: []
    };
    // 夜の開始時の生存者。連鎖死（恋人の後追い・背徳者など）も朝の告知に含めるため、最後に突き合わせる。
    const aliveAtDusk = this.state.players.filter(p => p.isAlive).map(p => p.id);
    // 襲撃で弟子が占い師を継ぐ場合も、今夜の結果は行動した本人だけに渡す。
    const readersAtDusk = {
      divine: this.state.getAliveByRole('seer'),
      fakeDivine: this.state.getAliveByRole('fakeSeer'),
      sageDiv: this.state.getAliveByRole('sage'),
      investigate: this.state.getAliveByRole('detective'),
      paladinCheck: this.state.getAliveByRole('paladin'),
      wiseWolf: this.state.getAliveByRole('wiseWolf'),
      housekeep: housekeeper ? [housekeeper] : [],
      medium: this.state.getAliveByRole('medium'),
    };

    // 1. Guard (knight)
    if (actions.guard && (this.state.rules.allowConsecutiveGuard || actions.guard !== this.state.lastGuardTarget)
        && this.state.getPlayerById(actions.guard)?.isAlive) {
      result.guarded = actions.guard;
      result.events.push({ type: 'guard', target: actions.guard });
    }
    this.state.lastGuardTarget = result.guarded;

    // 2. Trap (trapper) - 罠はその夜だけ有効
    this.state.trapTarget = actions.trap || null;
    if (actions.trap) {
      result.trapped = actions.trap;
      result.events.push({ type: 'trap', target: actions.trap });
    }

    // 3. Heal (doctor) - track consecutive healing
    if (actions.heal) {
      const lastDay = this.state.healTargets[actions.heal] || -2;
      const day = this.state.day;

      // Same person healed 2 nights in a row dies
      if (lastDay === day - 1) {
        this.state.killPlayer(actions.heal, 'overhealed', rescue);
        if (!this.state.getPlayerById(actions.heal)?.isAlive) result.events.push({ type: 'heal_death', target: actions.heal });
      } else {
        result.healed.push(actions.heal);
        this.state.healTargets[actions.heal] = day;
      }
    }

    // 4. Bless (priest - one time)
    if (actions.bless && !this.state.priestUsed) {
      this.state.priestUsed = true;
      result.blessed = actions.bless;
      result.events.push({ type: 'bless', target: actions.bless });
    }

    // 5. Resolve attack with all interactions
    // If wolves are sick from previous night, skip their attack entirely
    if (this.state.sickWolves.length > 0) {
      result.events.push({ type: 'sick_skip', targets: [...this.state.sickWolves] });
      this.state.sickWolves = [];
    } else {
      // Normalize attack to array (may be string from a single wolf)
      let attackTargets = actions.attack;
      if (attackTargets && !Array.isArray(attackTargets)) {
        attackTargets = [attackTargets];
      }
      if (attackTargets && attackTargets.length > 0) {
        const attackResult = this.resolveAttack(attackTargets, result, rescue);
        result.killed.push(...attackResult.killed);
        result.events.push(...attackResult.events);
      }
    }

    // 6. Divine (seer) — 占い師が複数いる編成では全員の占いを解決する（#263）。
    // 単一占いの divineTarget/divineResult は従来どおり先頭の結果を指す。
    for (const divineTargetId of [].concat(actions.divine || [])) {
      const target = this.state.getPlayerById(divineTargetId);
      if (!target) continue;
      const divineResult = this.state.appearsAsWerewolf(divineTargetId) ? "werewolf" : "village";
      if (result.divineTarget === null) {
        result.divineTarget = divineTargetId;
        result.divineResult = divineResult;
      }
      result.divineResults.push({ target: divineTargetId, result: divineResult });
      this.state.divinedPlayers[divineTargetId] = divineResult;

      // Fox dies if divined
      if (this.state.getEffectiveRole(divineTargetId) === 'fox') {
        this.state.killPlayer(divineTargetId, 'divined', rescue);
        if (!target.isAlive) result.events.push({ type: 'fox_death', target: divineTargetId });
      }

      result.events.push({ type: 'divine', target: divineTargetId, result: divineResult });
    }

    // 7. Sage divine (exact role)
    if (actions.sageDiv) {
      const target = this.state.getPlayerById(actions.sageDiv);
      if (target) {
        result.sageTarget = actions.sageDiv;
        result.sageResult = this.state.getEffectiveRole(actions.sageDiv);
        result.events.push({ type: 'sageDiv', target: actions.sageDiv, result: result.sageResult });
      }
    }

    // 8. Fake divine (always "not wolf")
    if (actions.fakeDivine) {
      result.events.push({ type: 'fakeDivine', target: actions.fakeDivine, result: "village" });
    }

    // 9. Weak divine (child fox - 50% accuracy)
    if (actions.weakDivine) {
      const accurate = Math.random() < 0.5;
      const target = this.state.getPlayerById(actions.weakDivine);
      let result_value = "village";
      if (accurate && target && this.state.appearsAsWerewolf(actions.weakDivine)) {
        result_value = "werewolf";
      }
      result.events.push({ type: 'weakDivine', target: actions.weakDivine, result: result_value, accurate });
    }

    // 10. Sorcery (exact role)
    if (actions.sorcery) {
      const target = this.state.getPlayerById(actions.sorcery);
      if (target) {
        result.events.push({ type: 'sorcery', target: actions.sorcery, result: this.state.getEffectiveRole(actions.sorcery) });
      }
    }

    // 10b. Investigate (detective - exact role, like sage divine)
    if (actions.investigate) {
      const target = this.state.getPlayerById(actions.investigate);
      if (target) {
        result.investigateTarget = actions.investigate;
        result.investigateResult = this.state.getEffectiveRole(actions.investigate);
        result.events.push({ type: 'investigate', target: actions.investigate, result: result.investigateResult });
      }
    }

    // 10c. Paladin check (werewolf team or not; framing does not apply)
    if (actions.paladinCheck) {
      const target = this.state.getPlayerById(actions.paladinCheck);
      if (target) {
        result.paladinTarget = actions.paladinCheck;
        result.paladinResult = this.state.isWerewolf(actions.paladinCheck) ? "werewolf" : "village";
        result.events.push({ type: 'paladinCheck', target: actions.paladinCheck, result: result.paladinResult });
      }
    }

    // 11. Frame (wolf boy)
    if (actions.frame) {
      this.state.framed[actions.frame] = true;
      result.events.push({ type: 'frame', target: actions.frame });
    }

    // 12. Witch potions
    if (actions.witchPoison && this.state.getAlive().some(p => p.id === actions.witchPoison)) {
      const targetId = actions.witchPoison;
      this.state.witchPotions.poison = false;
      this.state.killPlayer(targetId, 'witch_poison');
      result.events.push({ type: 'witch_poison', target: targetId });
    }

    // 13. Flee (fugitive) — actions.flee is the destination player's ID
    if (actions.flee) {
      if (this.state.isWerewolf(actions.flee)) {
        // Fled to a werewolf — fugitive dies
        const fugitive = this.state.players.find(p => this.state.getEffectiveRole(p.id) === 'fugitive' && p.isAlive);
        if (fugitive) {
          this.state.killPlayer(fugitive.id, 'flee', rescue);
          if (!fugitive.isAlive) result.events.push({ type: 'flee_death', target: fugitive.id });
        }
      }
    }

    if (rescue.used) {
      this.state.witchPotions.revive = false;
      result.events.push({ type: 'witch_revive', target: rescue.target });
    }
    // 朝の告知は、後追いや蘇生を含むすべての処理後に死亡している人だけ。
    result.killed = result.killed.filter(id => !this.state.getPlayerById(id).isAlive);
    for (const id of aliveAtDusk) {
      if (!this.state.getPlayerById(id).isAlive && !result.killed.includes(id)) result.killed.push(id);
    }

    // 14. Gift (santa) - handled separately, just log
    if (actions.gift) {
      result.events.push({ type: 'gift', target: actions.gift });
    }

    // 15. Medium check
    if (this.state.executedToday) {
      const executed = this.state.getPlayerById(this.state.executedToday);
      if (executed) {
        const medResult = this.state.appearsAsWerewolf(this.state.executedToday) ? "werewolf" : "village";
        result.mediumResult = {
          playerId: this.state.executedToday,
          name: executed.name,
          result: medResult
        };
        this.state.mediumResults.push(result.mediumResult);
        result.events.push({ type: 'medium', target: this.state.executedToday, result: medResult });
      }
    }

    if (housekeeper) {
      // 行動順から能力を推測できないように席順で返す。
      const ids = this.state.players.filter(p => visitors.has(p.id)).map(p => p.id);
      result.events.push({ type: 'housekeep', target: actions.housekeep, visitors: ids });
    }

    // 行動者を特定できないときは別の人の調査結果を渡さない。
    // 霊能者は処刑結果、賢狼は共通の襲撃先の役職を全員が知る。
    for (const event of result.events) {
      const readers = readersAtDusk[event.type];
      if (!readers) continue;
      for (const player of readers) {
        if (readers.length > 1 && event.type !== 'medium' && event.type !== 'wiseWolf' &&
            actors[event.type] !== player.id) continue;
        player.readings ??= {};
        player.readings[event.target] = { day: this.state.day, ...event };
      }
    }

    return result;
  }

  /**
   * Resolve werewolf attack with all interactions
   */
  resolveAttack(attackTargets, result, rescue) {
    const killed = [];
    const events = [];
    const hasWiseWolf = this.state.getAliveByRole('wiseWolf').length > 0;

    for (const targetId of new Set(attackTargets)) {
      // 先の処理で死亡した人と、仮死中の人は襲撃できない
      const target = this.state.getAlive().find(player => player.id === targetId);
      if (!target) continue;

      // 護衛の成否にかかわらず、襲撃によって変身する前の役職を知る。
      if (hasWiseWolf) {
        events.push({ type: 'wiseWolf', target: targetId, result: this.state.getEffectiveRole(targetId) });
      }

      // Guard blocks attack
      if (targetId === result.guarded) {
        events.push({ type: 'guard_success', target: targetId });
        continue;
      }

      // Doctor's heal blocks attack
      if (result.healed && result.healed.includes(targetId)) {
        events.push({ type: 'heal_success', target: targetId });
        continue;
      }

      // Priest's one-time bless blocks attack
      if (targetId === result.blessed) {
        events.push({ type: 'bless_success', target: targetId });
        continue;
      }

      // Trap kills attacking wolves
      if (targetId === this.state.trapTarget) {
        const attackingWolves = this.state.getAliveWerewolves();
        for (const wolf of attackingWolves) {
          this.state.killPlayer(wolf.id, 'trap', rescue);
          if (wolf.isAlive) continue;
          killed.push(wolf.id);
          events.push({ type: 'trap_kill_wolf', target: wolf.id });
        }
        events.push({ type: 'trap_triggered', target: targetId });
        continue;
      }

      // Elder survives first attack
      if (this.state.getEffectiveRole(targetId) === 'elder' && !this.state.elderUsedLife) {
        this.state.elderUsedLife = true;
        events.push({ type: 'elder_survives', target: targetId });
        continue;
      }

      // 銀色の影は護衛などで防げなかった襲撃に一度だけ耐える。複数人でも個別に記録する。
      if (this.state.getEffectiveRole(targetId) === 'silverShadow' && !target.silverShadowUsed) {
        target.silverShadowUsed = true;
        events.push({ type: 'silverShadow_survives', target: targetId });
        continue;
      }

      // Red hood enters suspended animation
      if (this.state.getEffectiveRole(targetId) === 'redHood') {
        this.state.suspendedPlayers.push(targetId);
        events.push({ type: 'redHood_suspended', target: targetId });
        continue;
      }

      // Cursed becomes wolf
      if (this.state.getEffectiveRole(targetId) === 'cursed') {
        this.state.convertToWerewolf(targetId);
        events.push({ type: 'cursed_convert', target: targetId });
        continue;
      }

      // Fox is immune
      if (this.state.getEffectiveRole(targetId) === 'fox') {
        events.push({ type: 'fox_immune', target: targetId });
        continue;
      }

      // zombieIds は途中で感染した人の履歴。初期配役と死亡を含めて今の生存者から判定する。
      if (this.state.getAliveByRole('zombie').length > 0) {
        this.state.convertToZombie(targetId);
        events.push({ type: 'zombie_convert', target: targetId });
        continue;
      }

      // Wolf killer kills back — attacking wolves die
      if (this.state.getEffectiveRole(targetId) === 'wolfKiller') {
        const attackingWolves = this.state.getAliveWerewolves();
        for (const wolf of attackingWolves) {
          this.state.killPlayer(wolf.id, 'wolfKiller_retaliate', rescue);
          if (wolf.isAlive) continue;
          killed.push(wolf.id);
          events.push({ type: 'wolfKiller_kill', target: wolf.id });
        }
        events.push({ type: 'wolfKiller_retaliate', target: targetId });
        // wolfKiller also dies from the attack
      }

      // Sick prevents next night wolf action — store the attacking wolves' IDs
      if (this.state.getEffectiveRole(targetId) === 'sick') {
        const attackingWolves = this.state.getAliveWerewolves();
        for (const wolf of attackingWolves) {
          if (!this.state.sickWolves.includes(wolf.id)) {
            this.state.sickWolves.push(wolf.id);
          }
        }
        events.push({ type: 'sick_effect', target: targetId });
      }

      // Slave dies instead of noble
      if (this.state.getEffectiveRole(targetId) === 'noble') {
        const slave = this.state.players.find(s =>
          s.isAlive && this.state.getEffectiveRole(s.id) === 'slave'
        );
        if (slave) {
          this.state.killPlayer(slave.id, 'slave_protection', rescue);
          if (!slave.isAlive) killed.push(slave.id);
          events.push({ type: 'noble_protected', target: targetId, actualVictim: slave.id });
          continue;
        }
      }

      // Standard kill
      this.state.killPlayer(targetId, 'attack', rescue);
      if (target.isAlive) continue;
      killed.push(targetId);
      events.push({ type: 'killed', target: targetId });

      // Nekomata kills random wolf on death
      if (this.state.getEffectiveRole(targetId) === 'nekomata') {
        const wolves = this.state.getAliveWerewolves();
        if (wolves.length > 0) {
          const wolf = wolves[Math.floor(Math.random() * wolves.length)];
          this.state.killPlayer(wolf.id, 'nekomata_retaliate', rescue);
          if (wolf.isAlive) continue;
          killed.push(wolf.id);
          events.push({ type: 'nekomata_kill', target: wolf.id });
        }
      }
    }

    return { killed, events };
  }

  getNightTargets(playerId) {
    const alive = this.state.getAlive();
    if (!alive.some(player => player.id === playerId)) return [];
    const roleId = this.state.getEffectiveRole(playerId);
    const role = ROLES[roleId];
    if (!role?.nightAction || !NIGHT_ABILITIES.has(role.ability)) return [];
    // 弟子は占い師の死後に役職が seer へ変わる。それまでは占えない
    if (roleId === 'seerApprentice') return [];
    if (role.ability === 'bless' && this.state.priestUsed) return [];
    if (role.ability === 'witch' && !this.getWitchActions().length) return [];

    const excluded = new Set([playerId]);
    if (role.ability === 'guard' && !this.state.rules.allowConsecutiveGuard) excluded.add(this.state.lastGuardTarget);
    if (role.ability === 'attack') this.state.getKnownWerewolves(playerId).forEach(ally => excluded.add(ally.id));
    return alive.filter(target => !excluded.has(target.id));
  }

  async getAiNightAction(player) {
    const targets = this.getNightTargets(player.id);
    if (targets.length === 0) return null;

    const targetId = await this.ai.getNightAction(player, targets, this.state);
    return targets.some(target => target.id === targetId) ? targetId : null;
  }

  /**
   * Get AI statement
   */
  async getAiStatement(player) {
    return await this.ai.getStatement(player, this.state);
  }

  /**
   * Get AI reaction to human player's message
   */
  async getAiReaction(player, humanMessage) {
    return await this.ai.getReaction(player, humanMessage, this.state);
  }
}

export { GameLogic, NIGHT_ABILITIES };
