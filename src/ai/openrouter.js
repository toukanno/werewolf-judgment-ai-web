/**
 * Multi-provider AI Integration
 * Supports Groq, OpenRouter, OpenAI via unified interface
 */

const AI_REQUEST_TIMEOUT_MS = 5000;

/** 失敗の理由を、対戦中の画面に出す短い文にする */
function describeFailure(error) {
  if (error?.name === "TimeoutError") return "オンラインAIから時間内に返事がなかった";
  if (error?.truncated) return "オンラインAIの返事が途中で切れた";
  if (error?.status === 401 || error?.status === 403) return "APIキーが使えない";
  if (error?.status === 429) return "オンラインAIの利用上限に達した";
  if (error?.status === 404 || error?.modelUnavailable) return "オンラインAIのモデルが使えない";
  return "オンラインAIにつながらない";
}

const AI_PROVIDER_CONFIGS = {
  groq: {
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "openai/gpt-oss-120b",
    testUrl: "https://api.groq.com/openai/v1/models",
    headers: (key) => ({
      "Content-Type": "application/json",
      "Authorization": `Bearer ${key}`
    }),
    // 推論モデルなので、考える分で返事が途切れないように推論を軽くし、上限に余裕を持たせる
    transformRequest: (messages, model, temperature, maxTokens) => ({
      model,
      messages,
      temperature,
      max_completion_tokens: maxTokens * 2,
      reasoning_effort: "low",
      include_reasoning: false,
      response_format: { type: "json_object" }
    })
  },
  openrouter: {
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "meta-llama/llama-3.1-70b-instruct",
    testUrl: "https://openrouter.ai/api/v1/models",
    headers: (key) => ({
      "Content-Type": "application/json",
      "Authorization": `Bearer ${key}`,
      "HTTP-Referer": (typeof location !== "undefined" ? location.origin : ""),
      "X-Title": "Werewolf Judgment AI"
    })
  },
  openai: {
    url: "https://api.openai.com/v1/chat/completions",
    model: "gpt-3.5-turbo",
    testUrl: "https://api.openai.com/v1/models",
    headers: (key) => ({
      "Content-Type": "application/json",
      "Authorization": `Bearer ${key}`
    })
  },
  anthropic: {
    url: "https://api.anthropic.com/v1/messages",
    model: "claude-sonnet-4-20250514",
    testUrl: "https://api.anthropic.com/v1/models",
    headers: (key) => ({
      "Content-Type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    }),
    transformRequest: (messages, model, temperature, maxTokens) => ({
      model,
      max_tokens: maxTokens,
      messages: messages.map(m => ({ role: m.role === "user" ? "user" : "assistant", content: m.content })),
      temperature
    }),
    transformResponse: (data) => data.content?.[0]?.text || null
  }
};

// ゼロ幅文字は trim では消えず、空白だけの応答が空表示になる (#241)。
// 見える文字があるかは、空白とゼロ幅文字を取り除いて判定する。
const INVISIBLE_CHARS = /[​‌‍⁠﻿]/gu;
function visibleText(value) {
  return typeof value === "string" ? value.replace(INVISIBLE_CHARS, "").trim() : "";
}

/** AIが答えた名前を候補の一人に対応させる。読み取れない答えは例外にし、呼び出し側で代わりのAIに選ばせる。 */
function resolveTarget(targets, name) {
  const exact = targets.filter(target => target.name === name);
  if (exact.length === 1) return exact[0].id;
  // 全角空白と半角空白の差や前後の空白だけでは別人とみなさない (#245)。
  // 正規化後に複数候補へ当たる場合は特定できないものとして扱う。
  if (typeof name !== "string") throw new Error("[AI] 対象を特定できません");
  const normalize = value => visibleText(value).replace(/[\s\u3000]+/gu, " ").trim();
  const normalized = normalize(name);
  const matches = targets.filter(target =>
    typeof target.name === "string" && normalize(target.name) === normalized);
  if (matches.length === 1) return matches[0].id;
  if (matches.length > 1) throw new Error("[AI] 対象を特定できません");
  // ゲーム内の発言は「名前さん」形式が標準のため、末尾の敬称だけが余分な
  // 回答も同一人物として扱う (#395)。敬称を外して一意に当たる場合だけ
  // 採用し、複数候補へ当たる場合は特定できないものとして扱う。候補名
  // そのものが「さん」で終わる場合は、上の完全一致・正規化一致が優先される。
  const stripped = normalized.replace(/さん$/u, "");
  if (stripped && stripped !== normalized) {
    const honorificMatches = targets.filter(target =>
      typeof target.name === "string" && normalize(target.name) === stripped);
    if (honorificMatches.length === 1) return honorificMatches[0].id;
  }
  throw new Error("[AI] 対象を特定できません");
}

// JSON.parse の例外には返答の一部が含まれるので、本文をログや例外に残さない。
// コードフェンスや短い前置き・後置きで囲まれていても、中身がJSONオブジェクトなら
// 解釈する (#236)。壊れたJSONやオブジェクトでないものは従来どおり不採用。
// 一応答にJSONオブジェクトが複数ある場合や、同じキーが重複する場合は、
// 先頭・後勝ちで候補を一つに潰さず、曖昧な応答として不採用にする (#240)。
// 完全なオブジェクトの前後に途中切れの { が残る応答も、続きがあった可能性を
// 先頭だけで確定させず不採用にする (#249)。台詞の中の括弧は対象にしない。
function parseReply(raw) {
  if (typeof raw !== "string") return null;
  const tryParse = text => {
    try {
      const value = JSON.parse(text);
      return value && typeof value === "object" && !Array.isArray(value) ? value : null;
    } catch { return null; }
  };
  // { から、文字列内の括弧を数えずに釣り合う } までを候補にし、
  // 解釈できたオブジェクトは全て数える。二つ以上あれば不採用。
  const found = [];
  const unclosed = [];
  for (let start = raw.indexOf("{"); start !== -1; start = raw.indexOf("{", start + 1)) {
    let depth = 0, inString = false, escaped = false, closed = false;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        closed = true;
        const text = raw.slice(start, i + 1);
        const parsed = tryParse(text);
        if (parsed) {
          found.push({ text, parsed, start, end: i });
          start = i; // 採用候補の内側は数え直さず、後続のオブジェクトを探す
        }
        break;
      }
    }
    if (!closed) unclosed.push(start);
  }
  if (found.length !== 1) return null;
  if (unclosed.some(at => at < found[0].start || at > found[0].end)) return null;
  // JSON.parse は重複キーを後勝ちで潰すため、最上位のキーだけ走査して検出する。
  // 文字列内の括弧・コロンは数えず、入れ子のオブジェクトのキーは対象にしない。
  const { text, parsed } = found[0];
  const keys = new Set();
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') {
        if (text[end] === "\\") end++;
        end++;
      }
      if (depth === 1) {
        let next = end + 1;
        while (next < text.length && /\s/.test(text[next])) next++;
        if (text[next] === ":") {
          let key;
          try { key = JSON.parse(text.slice(i, end + 1)); } catch { return null; }
          if (keys.has(key)) return null;
          keys.add(key);
        }
      }
      i = end;
    }
  }
  return parsed;
}

/**
 * action / type で宣言された行動種別が、依頼内容と一致するか確かめる (#233)。
 * 依頼する形式は statement / target だけだが、別の行動を宣言した整形式の
 * 応答を、その宣言を無視して票・台詞・夜行動に読み替えない。宣言がある場合は
 * 依頼内容と一致する既知の種別だけを受け付け、未知・不一致・文字列でない
 * 種別は不採用にして呼び出し側で代わりのAIに切り替えさせる。
 */
function hasUnknownActionKind(parsed, expectedKinds) {
  return Object.entries(parsed).some(([key, value]) => {
    const field = key.toLowerCase();
    return (field === "action" || field === "type") &&
      (typeof value !== "string" || !expectedKinds.includes(visibleText(value)));
  });
}

/**
 * 投票先・夜行動先の回答を候補の一人に対応させる。
 * 名前だけの回答（JSONでない）は、候補に一意に当たる場合だけID化する (#238)。
 * 部分一致・複数名・「A以外」「AかB」・同名候補は候補名と一意に一致しないため
 * 不採用となり、呼び出し側で代わりのAIに選ばせる。target を欠いたJSONも
 * 名前として読み替えず、不採用のままにする。未知の行動種別を宣言したJSONも
 * 同様に不採用にする (#233)。理由が対象でない候補だけを名指しするJSONも
 * 不採用にする (#239)。
 */
/**
 * 理由が投票先でない候補だけを名指ししている応答を検出する (#239)。
 * target と理由で別人を示す応答は、どちらが意図か判断できないため採用しない。
 * 理由が投票先を含む場合や、候補を名指ししない場合は矛盾とみなさない。
 * 名前の照合は resolveTarget と同じく空白の表記ゆれを寄せて行う。
 */
function hasConflictingReason(parsed, targets, resolvedId) {
  const normalize = value => visibleText(value).replace(/[\s\u3000]+/gu, " ").trim();
  for (const [key, value] of Object.entries(parsed)) {
    const field = key.toLowerCase();
    if (field !== "reason" && field !== "rationale" && key !== "理由") continue;
    if (typeof value !== "string") continue;
    const text = normalize(value);
    if (!text) continue;
    const mentioned = new Set();
    for (const target of targets) {
      if (typeof target.name !== "string") continue;
      const name = normalize(target.name);
      if (name && text.includes(name)) mentioned.add(target.id);
    }
    if (mentioned.size > 0 && !mentioned.has(resolvedId)) return true;
  }
  return false;
}

function resolveTargetReply(targets, raw, expectedKinds) {
  const parsed = parseReply(raw);
  if (parsed) {
    if (hasUnknownActionKind(parsed, expectedKinds)) {
      throw new Error("[AI] 未知の行動種別です");
    }
    const resolvedId = resolveTarget(targets, parsed.target);
    if (hasConflictingReason(parsed, targets, resolvedId)) {
      throw new Error("[AI] 対象と理由が一致しません");
    }
    return resolvedId;
  }
  return resolveTarget(targets, visibleText(raw));
}

// 同じ能力でも判定の権限は役職によって異なる（例: 賢狼と通常の人狼）。
const NIGHT_REPORTS = new Map([
  ["seer", ["divine", "占い結果"]],
  ["medium", ["medium", "霊能結果"]],
  ["sage", ["sageDiv", "賢者の調査結果"]],
  ["detective", ["investigate", "名探偵の調査結果"]],
  ["paladin", ["paladinCheck", "聖騎士の判定"]],
  ["housekeeper", ["housekeep", "家ごとの訪問者"]],
  ["wiseWolf", ["wiseWolf", "襲撃時に知った役職"]],
]);

function ownNightReport(player, state, roleId) {
  const report = NIGHT_REPORTS.get(roleId);
  if (!report) return "";
  const [type, label] = report;
  const lines = [];
  for (const [id, reading] of Object.entries(player.readings || {})) {
    if (reading?.type !== type || reading.target !== id || !Number.isSafeInteger(reading.day) ||
        reading.day < 1 || reading.day >= state.day) continue;
    const target = state.getPlayerById(id);
    if (!target) continue;

    let value;
    if (type === "housekeep") {
      if (!Array.isArray(reading.visitors)) continue;
      const names = reading.visitors.map(visitor => state.getPlayerById(visitor)?.name);
      if (names.some(name => !name)) continue;
      value = names.join("・") || "訪問者なし";
    } else if (type === "divine" || type === "medium" || type === "paladinCheck") {
      if (reading.result !== "werewolf" && reading.result !== "village") continue;
      const positive = reading.result === "werewolf";
      value = type === "paladinCheck"
        ? (positive ? "人狼陣営" : "人狼陣営ではない")
        : (positive ? "人狼" : "村人");
    } else {
      // 変身後の役職を参照せず、調査当時に判明した役職だけを伝える。
      if (typeof reading.result !== "string" || !Object.hasOwn(ROLES, reading.result)) continue;
      value = ROLES[reading.result].name;
    }
    lines.push({ day: reading.day, id, text: `${target.name}: ${value}（${reading.day}日目の夜）` });
  }
  // 観測情報の提示順を記録の登録順に依存させない (#331)。
  // 最終日でも同じ観測は同じ順序で渡るよう、調査した夜の順にそろえる。
  lines.sort((a, b) => a.day - b.day || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return `${label}: ${lines.map(line => line.text).join("、") || "(なし)"}\n`;
}

class OpenRouterAI {
  constructor(apiKey, apiType = "openrouter") {
    this.apiKey = apiKey;
    this.apiType = apiType;
    const cfg = AI_PROVIDER_CONFIGS[apiType] || AI_PROVIDER_CONFIGS.openrouter;
    this.model = cfg.model;
    this.baseUrl = cfg.url;
    this._getHeaders = cfg.headers;
  }

  /**
   * Test the API key, and that the model used in games is still offered.
   * @returns {Promise<"ok" | "failed" | "model-unavailable">}
   */
  static async testConnection(apiKey, apiType = "openrouter") {
    try {
      const cfg = AI_PROVIDER_CONFIGS[apiType] || AI_PROVIDER_CONFIGS.openrouter;
      const res = await fetch(cfg.testUrl, {
        headers: cfg.headers(apiKey),
        signal: AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS)
      });
      if (!res.ok) {
        console.error(`[AI] testConnection failed (HTTP ${res.status})`);
        return "failed";
      }
      const models = await res.json();
      // 一覧に続きがあるときは、載っていなくても終了とは言い切れない
      const isComplete = Array.isArray(models?.data) && !models.has_more;
      return isComplete && !models.data.some(m => m.id === cfg.model) ? "model-unavailable" : "ok";
    } catch (err) {
      console.error("[AI] testConnection error:", describeFailure(err));
      return "failed";
    }
  }

  /**
   * Internal API request — reports the reason to onFailure, then throws so the caller falls back
   */
  async _request(messages) {
    try {
      return await this._send(messages);
    } catch (error) {
      const reason = describeFailure(error);
      this.onFailure?.(reason);
      // fetch の例外にもヘッダー値などが含まれる場合がある。呼び出し元には分類だけを渡す。
      const status = Number.isInteger(error?.status) ? error.status : undefined;
      const message = status ? `HTTP ${status}: ${reason}` : reason;
      console.error("[AI]", message);
      throw Object.assign(new Error(message), { status });
    }
  }

  async _send(messages) {
    const cfg = AI_PROVIDER_CONFIGS[this.apiType] || AI_PROVIDER_CONFIGS.openrouter;
    const headers = this._getHeaders(this.apiKey);

    const body = cfg.transformRequest
      ? JSON.stringify(cfg.transformRequest(messages, this.model, 0.8, 300))
      : JSON.stringify({ model: this.model, messages, temperature: 0.8, max_tokens: 300 });

    const res = await fetch(this.baseUrl, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw Object.assign(new Error(`HTTP ${res.status}`), {
        status: res.status,
        modelUnavailable: /model_(decommissioned|not_found)/.test(errBody),
      });
    }
    const data = await res.json().catch(() => null);

    // 上限で切れた返事は、解釈できる形でも確定した票・台詞にしない (#249)。
    // 続きに別の候補や訂正があった可能性を残したまま先頭だけ採用しない。
    if (data?.choices?.[0]?.finish_reason === "length" || data?.stop_reason === "max_tokens") {
      throw Object.assign(new Error("[AI] 応答が途中で切れました"), { truncated: true });
    }

    const content = data && (cfg.transformResponse
      ? cfg.transformResponse(data)
      : data.choices?.[0]?.message?.content);

    if (!visibleText(content)) throw new Error("[AI] 応答が空です");
    return content;
  }

  /** 内部の判断や返答全体を村へ流さず、公開用の発言だけを返す。 */
  async _requestStatement(prompt, expectedKinds = ["statement"]) {
    const raw = await this._request([{ role: "user", content: prompt }]);
    const parsed = parseReply(raw);
    // 未知の行動種別を宣言した発言は確定台詞にしない (#233)。
    const statement = parsed && !hasUnknownActionKind(parsed, expectedKinds)
      ? parsed.statement
      : undefined;
    // 議論の強さと台詞の長さに依存関係を作らない (#347)。
    // 長い台詞ほど強く見えないよう、誰の発言も同じ上限で受け付け、
    // 超えた場合は切り詰めずにオフラインAIの短い発言へ切り替える。
    const visible = visibleText(statement);
    if (visible && [...visible].length <= 140) return visible;
    this.onFailure?.("オンラインAIの発言を読み取れなかった");
    return null;
  }

  /**
   * Build prompt for AI player
   */
  _buildPrompt(player, state, task, responseField = "statement") {
    const alive = state.getAlive().map(p => p.name).join("、");
    const recentLog = state.getPublicLog().slice(-20).map(l => {
      const sender = l.sender || "システム";
      return `${sender}: ${l.content}`;
    }).join("\n");

    const effectiveRole = state.getEffectiveRole(player.id);
    const role = ROLES[effectiveRole];
    const roleInfo = role ? `${role.name} (${role.team})` : effectiveRole;

    // 公開された議論と、本人だけが知る情報を分ける。弟子は前任者の占い結果を引き継がない。
    let privateInfo = "";
    const allies = state.getKnownWerewolves(player.id).map(p => p.name).join("、");
    if (allies) privateInfo = `人狼仲間: ${allies}\n`;
    privateInfo += ownNightReport(player, state, effectiveRole);
    if (effectiveRole === "wiseWolf") {
      privateInfo += "自分が賢狼であること、人狼の仲間、襲撃先とその役職は秘密です。発言で公開しないでください。\n";
    }

    // 終盤ほど根拠の深さが要る (#346)。生存者数は公開情報なので、
    // 残り人数と「あと何回間違えられるか」を全員同じ形で渡し、
    // 難易度や台詞の長さではなく盤面の根拠で判断させる。
    const aliveCount = state.getAlive().length;
    const endgame = aliveCount <= 5
      ? `終盤です（生存者${aliveCount}人）。投票や夜行動の前に、公開COの対立、本人の調査結果、処刑と襲撃の履歴を照合し、候補を一人に絞る根拠を述べてください。根拠のない断定はしないでください。\n`
      : "";
    return `あなたは人狼ゲームのプレイヤーです。
名前: ${player.name}
役職: ${roleInfo}
性格: ${player.personality || "中立的"}
${privateInfo}生存者: ${alive}（${aliveCount}人）
${endgame}
最近の議論:
${recentLog || "(まだ発言はありません)"}

タスク: ${task}

JSON形式で応答してください: {"${responseField}": "..."}`;
  }

  /**
   * Get AI statement for day phase
   */
  async getStatement(player, state) {
    try {
      const prompt = this._buildPrompt(
        player,
        state,
        "昼間の議論で自然な発言を1〜2文でしてください。長さで説得力を演出せず、根拠は短く述べてください。statement に発言内容を入れてください。"
      );

      const statement = await this._requestStatement(prompt);
      if (statement) return statement;
    } catch { /* オフラインAIの発言に切り替える */ }
    return new MockAI().getStatement(player, state);
  }

  /**
   * Get AI vote
   */
  async getVote(player, targets, state) {
    // 候補が空・未指定なら選ぶ相手がいない。夜行動と同じくAPIを呼ばず
    // 行動なしを返し、無駄な通信と失敗通知を出さない。
    if (!Array.isArray(targets) || targets.length === 0) return null;
    try {
      const targetList = targets.map(t => t.name).join("、");
      const prompt = this._buildPrompt(
        player,
        state,
        `投票する相手を決めてください。投票対象: ${targetList}。target に対象者の名前を入れてください。`,
        "target"
      );

      const raw = await this._request([{ role: "user", content: prompt }]);
      const picked = resolveTargetReply(targets, raw, ["vote"]);
      // 本人の調査で確定した白へは、他に投票先がある限り投票しない (#341)。
      // 白しかいない決選では候補内投票を優先し、そのまま採用する。
      const whites = confirmedWhiteIds(player, state);
      if (whites.has(picked) && targets.some(target => !whites.has(target.id))) {
        throw new Error("[AI] 確定白への投票を避ける");
      }
      return picked;
    } catch {
      const mock = new MockAI();
      return mock.getVote(player, targets, state);
    }
  }

  /**
   * Get AI reaction to human player's statement
   */
  async getReaction(player, humanMessage, state) {
    try {
      const human = state.getHuman();
      const humanName = human ? human.name : "プレイヤー";
      const prompt = this._buildPrompt(
        player,
        state,
        `${humanName}が「${humanMessage}」と発言しました。この発言に対して自然に反応してください（同意・反論・質問など1〜2文）。発言が質問の形なら、まずその質問に答えてください。statement に反応内容を入れてください。`
      );
      const statement = await this._requestStatement(prompt, ["statement", "reaction"]);
      if (statement) return statement;
    } catch { /* オフラインAIの返事に切り替える */ }
    return new MockAI().getReaction(player, humanMessage, state);
  }

  /**
   * Get AI night action
   */
  async getNightAction(player, targets, state) {
    // 候補未指定の場合は生存者から導出した候補をフォールバックにも使う。
    // 元の引数をそのまま渡すと、オフラインAIは候補なしとして行動なしを
    // 返してしまい、オンライン失敗時に夜行動が丸ごと抜け落ちる。
    let fallbackTargets = targets;
    try {
      const effectiveRoleId = state ? state.getEffectiveRole(player.id) : player.role;
      const role = ROLES[effectiveRoleId];
      if (!role || !role.nightAction) return null;

      const availableTargets = Array.isArray(targets)
        ? targets
        : (state ? state.getAlive().filter(p => p.id !== player.id) : []);
      if (availableTargets.length === 0) return null;
      fallbackTargets = availableTargets;

      const targetList = availableTargets.map(p => p.name).join("、");
      const ability = role.ability;

      const choice = {
        divine: "占う相手",
        guard: "護衛する相手",
        attack: "襲撃する相手",
        heal: "治療する相手",
        poison: "毒を使う相手",
        witch: "倒れた場合に蘇生薬で助ける相手",
        housekeep: "訪問者を調べる家",
        investigate: "役職を調べる相手",
        sageDiv: "役職を調べる相手",
        paladinCheck: "人狼陣営かどうか調べる相手",
      }[ability] || `${role.name}の能力を使う対象`;

      const prompt = this._buildPrompt(
        player,
        state,
        `今夜、${choice}を選んでください。候補: ${targetList}。target に対象者の名前を入れてください。`,
        "target"
      );

      const raw = await this._request([{ role: "user", content: prompt }]);
      const picked = resolveTargetReply(availableTargets, raw, [ability, "nightAction"].filter(kind => typeof kind === "string"));
      // 前夜に治療した相手への連続治療は対象を死なせてしまうため採用しない。
      // オフラインAIは治療可能な候補だけから選び直し、残らなければ行動なし
      // を返す (#401 はオフライン側のみで、オンライン側に同じ穴が残っていた)。
      if (ability === "heal" && state?.healTargets?.[picked] === state.day - 1) {
        throw new Error("[AI] 連続治療になる対象を避ける");
      }
      // 連続護衛不可の設定で前夜の護衛先を採用すると、エンジンが護衛を
      // 無効化して騎士の夜行動が丸ごと無駄になるため採用しない。
      // オフラインAIは護衛可能な候補だけから選び直し、残らなければ
      // 行動なしを返す (#60 はエンジン候補とオフライン側のみで、
      // オンライン側に同じ穴が残っていた)。
      if (ability === "guard" && state?.rules?.allowConsecutiveGuard !== true
          && picked != null && picked === state?.lastGuardTarget) {
        throw new Error("[AI] 連続護衛になる対象を避ける");
      }
      // 襲撃で人狼仲間を採用すると、エンジンが候補外として襲撃を取り除き
      // その夜の襲撃が丸ごと無駄になるため採用しない。オフラインAIは
      // 仲間を除外して選び直し、残らなければ行動なしを返す（エンジン候補と
      // オフライン側は除外済みだが、オンライン側に同じ判定がなかった）。
      if (ability === "attack" && picked != null && typeof state?.getKnownWerewolves === "function"
          && state.getKnownWerewolves(player.id).some(ally => ally.id === picked)) {
        throw new Error("[AI] 人狼仲間への襲撃を避ける");
      }
      // 祝福は一度だけ使える能力で、使用済み（priestUsed）の場合は
      // 採用しない。オフラインAIは使用済みなら行動なしを返す
      // （エンジン候補とオフライン側は使用済みを除外済みだが、
      // オンライン側に同じ判定がなかった）。
      if (ability === "bless" && state?.priestUsed) {
        throw new Error("[AI] 使用済みの祝福を避ける");
      }
      return picked;
    } catch {
      const mock = new MockAI();
      return mock.getNightAction(player, fallbackTargets, state);
    }
  }
}

export { AI_PROVIDER_CONFIGS, OpenRouterAI };
