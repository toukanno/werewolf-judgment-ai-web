/**
 * Multi-provider AI Integration
 * Supports Groq, OpenRouter, OpenAI via unified interface
 */

const AI_REQUEST_TIMEOUT_MS = 5000;

/** 失敗の理由を、対戦中の画面に出す短い文にする */
function describeFailure(error) {
  if (error.name === "TimeoutError") return "オンラインAIから時間内に返事がなかった";
  if (error.status === 401 || error.status === 403) return "APIキーが使えない";
  if (error.status === 429) return "オンラインAIの利用上限に達した";
  if (error.status === 404 || /model_(decommissioned|not_found)/.test(error.message)) return "オンラインAIのモデルが使えない";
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

/** AIが答えた名前を候補の一人に対応させる。読み取れない答えは例外にし、呼び出し側で代わりのAIに選ばせる。 */
function resolveTarget(targets, name) {
  const matches = targets.filter(target => target.name === name);
  if (matches.length !== 1) throw new Error(`[AI] 対象を特定できません: ${JSON.stringify(name)}`);
  return matches[0].id;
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
        const body = await res.text().catch(() => "");
        console.error(`[AI] testConnection failed (${res.status}):`, body);
        return "failed";
      }
      const models = await res.json();
      // 一覧に続きがあるときは、載っていなくても終了とは言い切れない
      const isComplete = Array.isArray(models?.data) && !models.has_more;
      return isComplete && !models.data.some(m => m.id === cfg.model) ? "model-unavailable" : "ok";
    } catch (err) {
      console.error("[AI] testConnection error:", err);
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
      this.onFailure?.(describeFailure(error));
      throw error;
    }
  }

  async _send(messages) {
    const cfg = AI_PROVIDER_CONFIGS[this.apiType] || AI_PROVIDER_CONFIGS.openrouter;
    const headers = this._getHeaders(this.apiKey);

    const body = cfg.transformRequest
      ? JSON.stringify(cfg.transformRequest(messages, this.model, 0.8, 300))
      : JSON.stringify({ model: this.model, messages, temperature: 0.8, max_tokens: 300 });

    console.log(`[AI:${this.apiType}] request →`, this.model);

    const res = await fetch(this.baseUrl, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      const msg = `[AI:${this.apiType}] HTTP ${res.status}: ${errBody}`;
      console.error(msg);
      throw Object.assign(new Error(msg), { status: res.status });
    }
    const data = await res.json();

    const content = cfg.transformResponse
      ? cfg.transformResponse(data)
      : data.choices?.[0]?.message?.content;

    if (!content) {
      const msg = `[AI:${this.apiType}] Empty response: ${JSON.stringify(data)}`;
      console.error(msg);
      throw new Error(msg);
    }
    return content;
  }

  /**
   * Build prompt for AI player
   */
  _buildPrompt(player, state, task) {
    const alive = state.getAlive().map(p => p.name).join("、");
    const recentLog = state.getPublicLog().slice(-20).map(l => {
      const sender = l.sender || "システム";
      return `${sender}: ${l.content}`;
    }).join("\n");

    const effectiveRole = state.getEffectiveRole(player.id);
    const role = ROLES[effectiveRole];
    const roleInfo = role ? `${role.name} (${role.team})` : effectiveRole;

    let roleContext = `あなたは人狼ゲームのプレイヤーです。
名前: ${player.name}
役職: ${roleInfo}
性格: ${player.personality || "中立的"}
生存者: ${alive}

最近の議論:
${recentLog || "(まだ発言はありません)"}

タスク: ${task}

JSON形式で応答してください: {"statement": "...", "reasoning": "..."}`;

    // Add role-specific context
    const allies = state.getKnownWerewolves(player.id).map(p => p.name).join("、");
    if (allies) {
      roleContext = `あなたは人狼ゲームのプレイヤーです。
名前: ${player.name}
役職: ${roleInfo}
性格: ${player.personality || "中立的"}
人狼仲間: ${allies || "(なし)"}
生存者: ${alive}

最近の議論:
${recentLog || "(まだ発言はありません)"}

タスク: ${task}

JSON形式で応答してください: {"statement": "...", "reasoning": "..."}`;
    }

    if (effectiveRole === "seer") {
      const divined = Object.entries(state.divinedPlayers).map(([id, result]) => {
        const p = state.getPlayerById(id);
        return `${p?.name}: ${result === "werewolf" ? "人狼" : "村人"}`;
      }).join("、");

      roleContext = `あなたは人狼ゲームのプレイヤーです。
名前: ${player.name}
役職: ${roleInfo}
性格: ${player.personality || "中立的"}
占い結果: ${divined || "(なし)"}
生存者: ${alive}

最近の議論:
${recentLog || "(まだ発言はありません)"}

タスク: ${task}

JSON形式で応答してください: {"statement": "...", "reasoning": "..."}`;
    }

    return roleContext;
  }

  /**
   * Get AI statement for day phase
   */
  async getStatement(player, state) {
    try {
      const prompt = this._buildPrompt(
        player,
        state,
        "昼間の議論で自然な発言をしてください。statement に発言内容を入れてください。"
      );

      const raw = await this._request([{ role: "user", content: prompt }]);
      const parsed = JSON.parse(raw);
      return parsed.statement || raw;
    } catch (error) {
      console.error("OpenRouter getStatement error:", error);
      const mock = new MockAI();
      return mock.getStatement(player, state);
    }
  }

  /**
   * Get AI vote
   */
  async getVote(player, targets, state) {
    try {
      const targetList = targets.map(t => t.name).join("、");
      const prompt = this._buildPrompt(
        player,
        state,
        `投票する相手を決めてください。投票対象: ${targetList}。JSON形式で {"target": "対象者の名前", "reasoning": "理由"} として応答してください。`
      );

      const raw = await this._request([{ role: "user", content: prompt }]);
      const parsed = JSON.parse(raw);

      return resolveTarget(targets, parsed.target);
    } catch (error) {
      console.error("OpenRouter getVote error:", error);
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
        `${humanName}が「${humanMessage}」と発言しました。この発言に対して自然に反応してください（同意・反論・質問など1〜2文）。statement に反応内容を入れてください。`
      );
      const raw = await this._request([{ role: "user", content: prompt }]);
      const parsed = JSON.parse(raw);
      return parsed.statement || raw;
    } catch (error) {
      console.error("OpenRouter getReaction error:", error);
      const mock = new MockAI();
      return mock.getReaction(player, humanMessage, state);
    }
  }

  /**
   * Get AI night action
   */
  async getNightAction(player, targets, state) {
    try {
      const effectiveRoleId = state ? state.getEffectiveRole(player.id) : player.role;
      const role = ROLES[effectiveRoleId];
      if (!role || !role.nightAction) return null;

      const availableTargets = Array.isArray(targets)
        ? targets
        : (state ? state.getAlive().filter(p => p.id !== player.id) : []);
      if (availableTargets.length === 0) return null;

      const targetList = availableTargets.map(p => p.name).join("、");
      const ability = role.ability;

      let actionName = "";
      if (ability === "divine") actionName = "占い";
      else if (ability === "guard") actionName = "護衛";
      else if (ability === "attack") actionName = "襲撃";
      else if (ability === "heal") actionName = "治癒";
      else if (ability === "poison") actionName = "毒殺";
      else actionName = role.name;

      const prompt = this._buildPrompt(
        player,
        state,
        `夜間に${actionName}する対象を選んでください。候補: ${targetList}。JSON形式で {"target": "対象者の名前", "reasoning": "理由"} として応答してください。`
      );

      const raw = await this._request([{ role: "user", content: prompt }]);
      const parsed = JSON.parse(raw);

      return resolveTarget(availableTargets, parsed.target);
    } catch (error) {
      console.error("OpenRouter getNightAction error:", error);
      const mock = new MockAI();
      return mock.getNightAction(player, targets, state);
    }
  }
}

export { AI_PROVIDER_CONFIGS, OpenRouterAI };
