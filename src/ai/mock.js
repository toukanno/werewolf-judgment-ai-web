const INVESTIGATION_ABILITIES = new Set(['divine', 'sageDiv', 'investigate', 'paladinCheck']);

/**
 * テンプレート変数 {target} / {result} / {visitors} を未置換のまま残さない (#232)。
 * 差し込む名前自体が変数表記を含む場合は全角括弧に替えて、名前として表示する。
 * 値が無い変数は空文字にし、undefined を表示しない。
 */
function escapeTemplateTokens(value) {
  return String(value).replace(/\{(target|result|visitors)\}/g, '｛$1｝');
}

function fillTemplate(text, values) {
  return text.replace(/\{(target|result|visitors)\}/g, (_, key) => values[key] ?? '');
}

/**
 * 本人が過去に受け取った調査記録だけを知識範囲とする (#343)。
 * 難易度によらず、未来日付（まだ結果が出ていない夜）や対象が食い違う記録は使わない。
 * オンラインAI側の ownNightReport と同じ検証をオフラインAIにも適用する。
 */
function ownReading(player, state, targetId, type) {
  const reading = player.readings?.[targetId];
  if (reading?.type !== type || reading.target !== targetId ||
      !Number.isSafeInteger(reading.day) || reading.day < 1 || reading.day >= state.day) return null;
  return reading;
}

/**
 * 本人の調査で白と確定した相手のID。公開COの白は偽占いの可能性があるため含めない。
 * 難易度に依らず、他に投票先があるのに確定白へ投票しないための共通判定 (#341)。
 */
function confirmedWhiteIds(player, state) {
  const ability = ROLES[state.getEffectiveRole(player.id)]?.ability;
  if (!INVESTIGATION_ABILITIES.has(ability)) return new Set();
  const whites = new Set();
  for (const id of Object.keys(player.readings || {})) {
    const reading = ownReading(player, state, id, ability);
    if (!reading) continue;
    const isWhite = ability === 'divine' || ability === 'paladinCheck'
      ? reading.result === 'village'
      : ROLES[reading.result]?.team === 'village';
    if (isWhite) whites.add(id);
  }
  return whites;
}

/**
 * 公開COで報告された黒と白。非公開の記録や引用は知識範囲外として読まない。
 * 黒が1人だけで、別の占い視点の白報告と対立しない場合だけ投票先に使う (#339)。
 * 実際の役職は確認しない。報告は偽占いの可能性があるため、対立時は固定しない。
 */
function uncontestedReportedWolf(player, targets, state) {
  const black = new Set();
  const white = new Set();
  const roleByName = new Map(Object.values(ROLES).map(role => [role.name, role]));
  for (const entry of state.log || []) {
    if (entry.type !== '発言' || !entry.publicContent ||
        !Number.isSafeInteger(entry.day) || entry.day > state.day) continue;
    const text = entry.publicContent;
    if (!/^【(占い師?|賢者|名探偵)CO】/.test(text)) continue;
    const mentioned = state.players.filter(p => text.includes(p.name + 'さん'));
    if (mentioned.length !== 1) continue;
    const parts = text.split(mentioned[0].name + 'さん');
    if (parts.length !== 2 || parts[0].includes('】', parts[0].indexOf('】') + 1)) continue;
    const result = parts[1].match(
      /^(?:は|の役職は|を占った結果、|を占いました。結果は|→)【([^】]+)】(?:でした|です)?[！。!]?$/)?.[1];
    if (!result) continue;
    const reportedRole = roleByName.get(result);
    if (result === '人狼' || (reportedRole?.team === 'werewolf' && reportedRole.ability === 'attack')) {
      black.add(mentioned[0].id);
    } else if (result === '村人' || reportedRole?.team === 'village') {
      white.add(mentioned[0].id);
    }
  }
  if (black.size !== 1) return null;
  const [suspect] = black;
  if (white.has(suspect) || suspect === player.id ||
      !targets.some(target => target.id === suspect)) return null;
  if (confirmedWhiteIds(player, state).has(suspect)) return null;
  if (state.getKnownWerewolves(player.id).some(ally => ally.id === suspect)) return null;
  return suspect;
}

/**
 * 公開COした調査役のID。実際の役職は確認せず、公開発言だけを知識範囲とする。
 * 一手読みを勝利条件につなぐため、襲撃では情報源を優先し、護衛・治療では
 * 情報源を守ることを優先する (#340)。非公開記録や引用中のCOは使わない。
 */
function publicInvestigatorClaimants(player, candidates, state) {
  const candidateByName = new Map(candidates.map(c => [c.name, c.id]));
  const claimants = new Set();
  for (const entry of state.log || []) {
    if (entry.type !== '発言' || !entry.publicContent || entry.sender === player.name ||
        !Number.isSafeInteger(entry.day) || entry.day > state.day) continue;
    if (!/^【(占い師?|賢者|名探偵|聖騎士)CO】/.test(entry.publicContent)) continue;
    const id = candidateByName.get(entry.sender);
    if (id && id !== player.id) claimants.add(id);
  }
  return candidates.filter(c => claimants.has(c.id));
}

/**
 * MockAI - 性格に基づく日本語AI発言生成
 * APIキー不要で動作するダミーAI
 */
class MockAI {
  constructor() {
    this._buildDialogue();
  }

  _buildDialogue() {
    // Day 1 introductions by personality style
    this.intros = {
      analytical: [
        "おはようございます。まずは情報整理から始めましょう。占い師がいれば結果共有をお願いします。",
        "冷静に行きましょう。初日は情報が少ないので、発言の内容と態度をよく観察します。",
        "初日ですね。占いCOがあるかどうか、まずはそこから確認したいです。",
      ],
      aggressive: [
        "おはよう！初日から全力で行くよ！怪しい人いたらどんどん指摘して！",
        "さっさと人狼見つけようよ。黙ってる人は怪しいからね。",
        "占い師、早くCOして！情報がないと話にならないから！",
      ],
      cautious: [
        "おはようございます。初日は慎重に行きたいですね。まずは皆さんの意見を聞きましょう。",
        "焦って間違った人を吊ってしまわないよう、じっくり議論しましょう。",
        "皆さんの発言をしっかり聞いてから判断したいと思います。",
      ],
      social: [
        "おはようございます〜！楽しく、でも真剣に行きましょうね！",
        "みんなで協力して人狼を見つけましょう！占い師さん、お願いしますね♪",
        "初日って緊張しますよね〜。でも頑張りましょう！",
      ],
      observer: [
        "…おはよう。様子を見させてもらう。",
        "まずは聞く側に回る。何か気になったら言う。",
        "初日か。…まずは全員の反応を見てからだな。",
      ],
      emotional: [
        "おはよう！絶対に人狼を見つけ出してみせる！村を守るんだ！",
        "みんな、信じ合うことも大事だけど、騙されないようにしないとね！",
        "正義は必ず勝つ！みんなで力を合わせよう！",
      ],
      suspicious: [
        "…おはよう。正直、この中に人狼がいると思うと気が気じゃない。",
        "誰も信用できない状況だけど、少しずつ情報を集めよう。",
        "占い師が本物かどうかも疑わないとな…。",
      ],
      adaptive: [
        "おはようございます。状況を見て柔軟に対応していきますね。",
        "初日の流れ次第で動き方を決めます。まずは様子見。",
        "情報をしっかり集めてから方針を決めたいです。",
      ],
      facilitator: [
        "おはようございます！まず占い師のCOを聞いてから議論を進めましょう。",
        "はい、では順番に意見を出していきましょう。まず占い師から。",
        "効率よく議論を進めたいです。まずは情報共有から始めましょう。",
      ],
      careful: [
        "おはようございます。些細なことでも気になったら共有してくださいね。",
        "小さな矛盾が大きな手がかりになることもあります。丁寧に行きましょう。",
        "発言のニュアンスにも注目していきたいと思います。",
      ],
      logical: [
        "おはよう。確率論的に考えると、初日は情報が足りない。まずはデータ収集だ。",
        "論理的に整理しよう。まず人数構成から考えて、人狼の数は…",
        "感覚じゃなくて事実に基づいて判断しよう。",
      ],
      supportive: [
        "おはようございます。みなさん、一緒に頑張りましょうね。",
        "初日は不安ですけど、きっと大丈夫。冷静に行きましょう。",
        "誰かが困ってたらフォローしますので、安心して発言してください。",
      ],
      offensive: [
        "よっしゃ、始まったな！初日から攻めるぞ！",
        "黙ってる奴は怪しい。どんどん意見出していこう！",
        "さあ、人狼をあぶり出すぞ！遠慮はいらない！",
      ],
      latebloomer: [
        "……おはよう。まだ何も分からないから、聞いてる。",
        "今は静かにしてるけど…何か見えたら言う。",
        "初日はまだ早い。じっくり見てからにする。",
      ],
    };

    // Village team statements (non-Day1)
    // 村人以外の村側役職も使うため、役職の断定や未確認の事実への言及は入れない (#342)
    this.villageStatements = [
      "{target}さんの発言が気になります。少し矛盾を感じました。",
      "投票先の理由を整理しましょう。{target}さんは何が気になりましたか？",
      "疑うなら占ってもらえればいいです。",
      "冷静に考えて、{target}さんが一番怪しいと思います。",
      "ここで間違えると苦しくなります。慎重に選びましょう。",
      "{target}さん、今日の投票先は何を基準に決めますか？",
      "発言が少ない人も気になります。{target}さん、何か意見はありますか？",
      "人狼は必ずボロを出す。焦らず観察しましょう。",
      "{target}さんのラインが気になりますね。",
      "グレーの中で一番怪しいのは{target}さんだと思います。",
      "そろそろ候補を絞りましょう。{target}さんは誰を疑っていますか？",
      "{target}さんの立場は苦しいですね。",
    ];

    // Seer CO and report
    this.seerStatements = {
      co: [
        "{target}さんを占った結果、【{result}】でした！",
        "昨晩{target}さんを占いました。結果は【{result}】です。",
      ],
      general: [
        "占い結果を報告します。{target}さんは【{result}】でした。",
        "昨晩の占い結果：{target}さん→【{result}】。慎重に進めましょう。",
        "私の占い結果を信じてください。{target}さんは【{result}】です。",
      ]
    };

    // Medium statements
    this.mediumStatements = [
      "霊能結果を報告します。昨日処刑された方は【{result}】でした。",
      "処刑された人の判定は【{result}】です。",
      "昨日の処刑結果は【{result}】でした。参考にしてください。",
    ];

    // Knight hints
    this.knightStatements = [
      "昨晩の結果だけで、狩人が残っているかは判断できませんね。",
      "狩人がいるなら、重要な役職を守ってほしいですね。",
      "襲撃先を考えると、今夜の護衛先は慎重に選ぶべきです。",
    ];

    // Baker statements
    this.bakerStatements = [
      "今日もパンが焼けました！みんなで力を合わせましょう。",
      "パン屋は元気です。村の平和のために頑張りましょう。",
      "おはようございます。今日もおいしいパンが焼けましたよ。",
    ];

    // Werewolf statements (pretending to be village)
    this.wolfStatements = [
      "私は村人です。{target}さんの方が怪しくないですか？",
      "{target}さんに投票します。あの発言は明らかにおかしい。",
      "落ち着いて考えましょう。{target}さんの発言に違和感がありました。",
      "占い師の結果を信じるなら、{target}さんが怪しいですよね。",
      "ここは{target}さんを吊るべきだと思います。消去法で考えて。",
      "自分は村人側です。信じてほしい。{target}さんこそ怪しい。",
      "人狼を見つけないと。{target}さん、弁明はありますか？",
      "村のために発言してるのに疑われるのは辛いです…。",
      "{target}さんのさっきの発言、引っかかりました。人狼っぽくないですか？",
    ];

    // Madman/Fanatic statements
    this.madmanStatements = [
      "【占い師CO】{target}さんは【村人】でした！",
      "皆さん、{target}さんは怪しいですよ。投票しましょう。",
      "【占い師CO】対抗がいますが、私が本物です。",
      "情報が錯綜してますね…{target}さんに注目した方がいいかも。",
      "{target}さんを信じるのは危険だと思います。",
      "ちょっと待ってください。{target}さんの発言をもう一度考えましょう。",
    ];

    // Fox team statements
    this.foxStatements = [
      "皆さんの意見を聞いてから判断したいです。",
      "今は情報が少ないので、慎重にいきましょう。",
      "{target}さんの発言は気になりますが、確証はないですね。",
      "私は村人です。怪しいところがあれば指摘してください。",
      "バランスを見て投票先を決めたいと思います。",
    ];

    // Style modifiers
    this.styleModifiers = {
      analytical: { prefix: "", suffix: "" },
      aggressive: { prefix: "", suffix: "！" },
      cautious: { prefix: "うーん、", suffix: "" },
      social: { prefix: "", suffix: "ね〜" },
      observer: { prefix: "…", suffix: "" },
      emotional: { prefix: "", suffix: "！" },
      suspicious: { prefix: "正直、", suffix: "" },
      adaptive: { prefix: "", suffix: "" },
      facilitator: { prefix: "整理すると、", suffix: "" },
      careful: { prefix: "ちょっと気になるのが、", suffix: "" },
      logical: { prefix: "論理的に考えて、", suffix: "" },
      supportive: { prefix: "", suffix: "よね。" },
      offensive: { prefix: "", suffix: "ぞ！" },
      latebloomer: { prefix: "……", suffix: "" },
    };
  }

  _pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  _randomTarget(alive, excludeId) {
    const targets = alive.filter(p => p.id !== excludeId);
    return targets.length > 0 ? this._pick(targets) : null;
  }

  async getStatement(player, state) {
    const role = state.getEffectiveRole(player.id);
    const roleData = ROLES[role];
    const team = roleData ? roleData.team : "village";
    const isDay1 = state.day === 1;
    const alive = state.getAlive();
    // 陣営や現在の役職から逆算せず、本人が前夜に受け取った判定だけを報告する。
    const eventType = role === "medium" ? "medium" : roleData?.ability;
    const reading = Object.keys(player.readings || {})
      .map(id => ownReading(player, state, id, eventType))
      .find(entry => entry?.day === state.day - 1);
    const examined = reading && state.getPlayerById(reading.target);
    const target = examined || this._randomTarget(alive, player.id);
    const names = {
      target: escapeTemplateTokens(target ? target.name : "誰か"),
      visitors: "",
      result: reading && (role === "seer" || role === "fakeSeer" || role === "medium")
        ? (reading.result === "werewolf" ? "人狼" : "村人") : "",
    };

    let text;

    if (isDay1) {
      const styleIntros = this.intros[player.style] || this.intros.cautious;
      text = this._pick(styleIntros);
    } else if (examined && (role === "seer" || role === "fakeSeer")) {
      const lines = state.day === 2 ? this.seerStatements.co : this.seerStatements.general;
      text = `【占い師CO】${this._pick(lines)}`;
    } else if (examined && (role === "sage" || role === "detective") && ROLES[reading.result]) {
      text = `【${roleData.name}CO】昨晩調べた{target}さんの役職は【${ROLES[reading.result].name}】です。`;
    } else if (examined && role === "paladin") {
      const teamResult = reading.result === "werewolf" ? "人狼陣営" : "人狼陣営ではない";
      text = `【聖騎士CO】昨晩調べた{target}さんの判定は【${teamResult}】です。`;
    } else if (examined && role === "housekeeper" && Array.isArray(reading.visitors)) {
      names.visitors = reading.visitors.map(id => state.getPlayerById(id)?.name)
        .filter(Boolean).map(name => escapeTemplateTokens(name) + "さん").join("、");
      text = names.visitors
        ? "【家政婦CO】昨晩、{target}さんの家で見かけたのは{visitors}です。"
        : "【家政婦CO】昨晩、{target}さんの家では誰も見かけませんでした。";
    } else if (examined && role === "medium") {
      text = "【霊能者CO】" + this._pick(this.mediumStatements);
    } else if (role === "knight" || role === "trapper" || role === "doctor") {
      text = Math.random() > 0.5 ? this._pick(this.knightStatements) : this._pick(this.villageStatements);
    } else if (role === "baker") {
      text = state.day === 2 ? this._pick(this.bakerStatements) : this._pick(this.villageStatements);
    } else if (role === "madman" || role === "fanatic" || role === "whisperMad" || role === "sorcerer" || role === "wolfBoy") {
      const bluff = state.day === 2 && Math.random() > 0.4;
      text = this._pick(this.madmanStatements);
      if (bluff && !text.startsWith("【占い師CO】")) text = "【占い師CO】" + text;
    } else if (role === "fox" || role === "childFox" || role === "immoralist") {
      text = this._pick(this.foxStatements);
    } else if (team === "werewolf") {
      text = this._pick(this.wolfStatements);
    } else {
      text = this._pick(this.villageStatements);
    }

    text = fillTemplate(text, names);

    // 公開COは必ず先頭に置く。引用中のCOを本人の宣言と誤認させない。
    if (!isDay1 && Math.random() > 0.6 && !text.startsWith("【")) {
      const mod = this.styleModifiers[player.style] || {};
      if (mod.prefix && !text.startsWith(mod.prefix)) text = mod.prefix + text;
      if (mod.suffix) text = text.replace(/[。！？]?$/, mod.suffix);
    }

    await new Promise(r => setTimeout(r, 400 + Math.random() * 800));
    return text;
  }

  async getVote(player, targets, state) {
    await new Promise(r => setTimeout(r, 200 + Math.random() * 400));

    if (!targets || targets.length === 0) return null;

    // 本人の判定だけで候補を絞る。白しかいない決選でも必ず候補内に投票する。
    const ability = ROLES[state.getEffectiveRole(player.id)]?.ability;
    if (INVESTIGATION_ABILITIES.has(ability)) {
      const wolves = [], suspects = [], unknown = [];
      for (const target of targets) {
        const reading = ownReading(player, state, target.id, ability);
        if (!reading) {
          unknown.push(target);
        } else if (ability === 'divine' || ability === 'paladinCheck') {
          // 聖騎士の陽性には狂人なども含まれる。
          if (reading.result === 'werewolf') suspects.push(target);
        } else {
          const found = ROLES[reading.result];
          if (found?.ability === 'attack' && found.team === 'werewolf') wolves.push(target);
          else if (found?.team === 'werewolf' || found?.team === 'fox') suspects.push(target);
          else if (found?.team !== 'village') unknown.push(target);
        }
      }
      for (const group of [wolves, suspects, unknown]) {
        if (group.length) return this._pick(group).id;
      }
    }

    // 本人の判定が決め手にならない場合は、対抗のない公開黒報告に従う (#339)。
    const reported = uncontestedReportedWolf(player, targets, state);
    if (reported) return reported;

    const allies = new Set(state.getKnownWerewolves(player.id).map(ally => ally.id));
    const candidates = targets.filter(target => !allies.has(target.id));
    if (candidates.length > 0) return this._pick(candidates).id;
    return this._pick(targets).id;
  }

  async getReaction(player, humanMessage, state) {
    await new Promise(r => setTimeout(r, 200 + Math.random() * 300));

    const roleData = ROLES[state.getEffectiveRole(player.id)];
    const team = roleData ? roleData.team : "village";
    const human = state.getHuman();
    // 反応文にテンプレート変数はない。名前の変数表記だけ全角化し、引用文は書き換えない (#232)
    const humanName = escapeTemplateTokens(human ? human.name : "プレイヤー");
    const msgFragment = humanMessage.length > 15 ? humanMessage.substring(0, 15) + "…" : humanMessage;

    const agree = [
      `${humanName}さんの意見、なるほどと思いました。`,
      `確かに${humanName}さんの言う通りかもしれませんね。`,
      `「${msgFragment}」という点は私も気になっていました。`,
      `${humanName}さんに同意します。その線で考えましょう。`,
      `${humanName}さんの見方は鋭いですね。その線で考えましょう。`,
    ];
    const disagree = [
      `${humanName}さん、それは少し違うと思います。`,
      `「${msgFragment}」という発言、引っかかりますね。`,
      `${humanName}さんの意見は分かりますが、私は別の見方をしています。`,
      `ちょっと待ってください。${humanName}さんの発言には矛盾を感じます。`,
      `${humanName}さん、そう言えるのは人狼だからでは？`,
    ];
    const neutral = [
      `${humanName}さんの発言、参考になります。`,
      `なるほど…少し考えてみます。`,
      `${humanName}さん、もう少し詳しく聞かせてもらえますか？`,
      `その視点はありますね。ただ、私はまだ判断できていません。`,
    ];

    // #338: 人間の質問には、同意・反論の定型ではなくまず質問に答える形で返す。
    // 判断材料が足りない場合は、事実を捏造せずその旨を答える。
    const isQuestion = /[？?]\s*$|ですか|ますか|でしょうか|どう思いますか|なぜ|どうして/.test(humanMessage.trim());
    const answers = [
      `${humanName}さんの質問に答えると、私はまだ決めかねています。公開された発言をもう少し見てから判断します。`,
      `質問の件ですが、私の考えはまだ固まっていません。根拠になる公開情報が増えたら絞ります。`,
      `${humanName}さん、答えるとすれば現時点では判断材料が足りません。皆の発言を聞いてから決めます。`,
    ];

    let text;
    if (isQuestion) {
      text = this._pick(answers);
    } else if (team === "werewolf") {
      // Wolves lean toward suspicion of the human
      text = Math.random() < 0.65 ? this._pick(disagree) : this._pick(neutral);
    } else {
      const r = Math.random();
      if (r < 0.5) text = this._pick(agree);
      else if (r < 0.8) text = this._pick(disagree);
      else text = this._pick(neutral);
    }

    const mod = this.styleModifiers[player.style] || {};
    if (mod.prefix && Math.random() > 0.5 && !text.startsWith(mod.prefix)) text = mod.prefix + text;

    return text;
  }

  async getNightAction(player, targets, state) {
    await new Promise(r => setTimeout(r, 200 + Math.random() * 400));

    const role = state.getEffectiveRole(player.id);
    const roleData = ROLES[role];
    if (!roleData || !roleData.nightAction) return null;

    // 候補が空・未指定なら、能力によらず行動なしを返す。占い・罠・治療などは
    // 空配列から選ぼうとして例外になっていたため、襲撃・護衛と同じ扱いにそろえる。
    if (!Array.isArray(targets) || targets.length === 0) return null;

    const ability = roleData.ability;

    // Medium has no night choice — result is automatic from executedToday
    if (ability === "mediumDive") return null;

    if (ability === "attack") {
      const allies = new Set(state.getKnownWerewolves(player.id).map(ally => ally.id));
      const candidates = targets.filter(target => !allies.has(target.id));
      // 村の情報源である公開CO調査役を落とす一手を優先する (#340)
      const claimants = publicInvestigatorClaimants(player, candidates, state);
      if (claimants.length > 0) return this._pick(claimants).id;
      return candidates.length > 0 ? this._pick(candidates).id : null;
    }
    if (ability === "guard") {
      const guardable = targets.filter(t => state.rules.allowConsecutiveGuard || t.id !== state.lastGuardTarget);
      // 村の情報源である公開CO調査役を守る一手を優先する (#340)
      const claimants = publicInvestigatorClaimants(player, guardable, state);
      if (claimants.length > 0) return this._pick(claimants).id;
      return guardable.length > 0 ? this._pick(guardable).id : null;
    }
    // 前任者や同じ役職の別人が調べた相手は、本人にとっては未調査。
    if (INVESTIGATION_ABILITIES.has(ability)) {
      const unscanned = targets.filter(t => !ownReading(player, state, t.id, ability));
      return unscanned.length > 0 ? this._pick(unscanned).id : this._pick(targets).id;
    }
    if (ability === "trap") {
      return this._pick(targets).id;
    }
    if (ability === "heal") {
      const healable = targets.filter(t => !state.healTargets || state.healTargets[t.id] !== state.day - 1);
      const claimants = publicInvestigatorClaimants(player, healable, state);
      if (claimants.length > 0) return this._pick(claimants).id;
      // 治療可能な候補が残らない場合は行動なしにする (#401)。除外前の候補から
      // 選ぶと前夜治療済みの相手への連続治療になり、対象が死亡してしまう。
      // 連続護衛不可の騎士が候補を失った場合と同じ扱いにする。
      return healable.length > 0 ? this._pick(healable).id : null;
    }
    if (ability === "steal" || ability === "haunt" || ability === "matchmake" || ability === "watchdog") {
      return this._pick(targets).id;
    }
    if (ability === "bless") {
      if (state.priestUsed) return null;
      return this._pick(targets).id;
    }
    if (ability === "witch") {
      return this._pick(targets).id;
    }
    if (ability === "sorcery" || ability === "frame") {
      return this._pick(targets).id;
    }
    if (ability === "gift") {
      return this._pick(targets).id;
    }

    return this._pick(targets).id;
  }
}

export { MockAI, confirmedWhiteIds };
