// ヘッドレスゲームロジックテスト
// ブラウザなしで GameState + GameLogic + MockAI の動作を検証

// --- モジュールをインライン読み込み (グローバルスコープに注入) ---
const fs = require("fs");
const files = [
  "src/data/roles.js", "src/data/players.js", "src/game/rules.js",
  "src/game/state.js", "src/game/logic.js", "src/ai/mock.js", "src/ai/openrouter.js"
];
const combined = files.map(f => fs.readFileSync(f, "utf8")).join("\n")
  .replace(/^import\s*\{\s*normalizeRoomRules\s*\}\s*from\s*['"]\.\/rules\.js['"];?\s*$/gm, '')
  .replace(/^export\s*\{[^}]*\};?\s*$/gm, '');  // Strip ES module export lines
new Function(combined + "\n" + "Object.assign(globalThis, {ROLES, DEFAULT_PRESETS, AI_PLAYERS, GameState, GameLogic, MockAI, OpenRouterAI, getCompositionText});")();

let passed = 0;
let failed = 0;

function assert(condition, msg) {
  if (condition) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

async function testRoomRules() {
  console.log("\n=== 村のルール設定テスト ===");

  const createFixture = rules => {
    const state = new GameState(rules);
    state.players = [
      { id: "a", name: "A", role: "villager", isAlive: true, isHuman: true },
      { id: "b", name: "B", role: "villager", isAlive: true },
      { id: "c", name: "C", role: "knight", isAlive: true },
      { id: "d", name: "D", role: "villager", isAlive: true },
      { id: "e", name: "E", role: "villager", isAlive: true },
      { id: "dead", name: "死亡者", role: "villager", isAlive: false },
      { id: "paused", name: "行動停止者", role: "villager", isAlive: true },
    ];
    state.suspendedPlayers = ["paused"];
    return state;
  };

  const defaultRules = new GameState().rules;
  const invalidRules = new GameState({
    tieBreak: "invalid",
    voteVisibility: "invalid",
    allowConsecutiveGuard: "true",
  }).rules;
  assert(defaultRules.tieBreak === "runoff" && defaultRules.voteVisibility === "public" &&
    defaultRules.allowConsecutiveGuard === false, "未指定の設定には村の既定値を使う");
  assert(invalidRules.tieBreak === defaultRules.tieBreak &&
    invalidRules.voteVisibility === defaultRules.voteVisibility &&
    invalidRules.allowConsecutiveGuard === defaultRules.allowConsecutiveGuard, "不正な設定値には既定値を使う");

  // #344/#345: 難易度・プリセット相当の余分な入力でルールは変わらず、試合中も書き換えられない
  const configLike = {
    tieBreak: "skip", voteVisibility: "secret", allowConsecutiveGuard: true,
    difficulty: "hard", preset: "advanced",
  };
  const fromConfig = new GameState(configLike);
  assert(Object.keys(fromConfig.rules).sort().join() === "allowConsecutiveGuard,tieBreak,voteVisibility" &&
    !("difficulty" in fromConfig.rules) && !("preset" in fromConfig.rules),
    "難易度・プリセット指定があっても村のルール項目は増えない");
  configLike.tieBreak = "random";
  assert(fromConfig.rules.tieBreak === "skip", "開始後に設定オブジェクトを変えても試合中のルールは変わらない");
  assert(Object.isFrozen(fromConfig.rules), "試合中のルールは凍結され書き換えられない");
  try { fromConfig.rules.tieBreak = "random"; } catch { /* 凍結時は例外になる場合がある */ }
  assert(fromConfig.rules.tieBreak === "skip", "試合中にルールを直接書き換えても反映されない");
  const sameCompA = new GameState({ tieBreak: "skip" });
  sameCompA.initPlayers("A", 7, { villager: 4, werewolf: 2, seer: 1 });
  const sameCompB = new GameState({ tieBreak: "skip", difficulty: "easy", preset: "standard" });
  sameCompB.initPlayers("B", 7, { villager: 4, werewolf: 2, seer: 1 });
  const roleCounts = s => s.players.map(p => p.role).sort().join();
  assert(roleCounts(sameCompA) === roleCounts(sameCompB) &&
    JSON.stringify(sameCompA.rules) === JSON.stringify(sameCompB.rules),
    "編成が同じなら難易度・プリセット相当の指定でルールと役職構成が変わらない");

  const state = createFixture();
  const logic = new GameLogic(state, new MockAI());
  const tiedBallot = { a: "b", b: "a", c: "a", d: "b", e: "c", dead: "b", paused: "a", unknown: "b" };
  const first = logic.resolveVote(tiedBallot);
  assert(first.executedId === null && first.runoffIds.length === 2 &&
    first.runoffIds.includes("a") && first.runoffIds.includes("b"), "初回の同票は最多得票者だけで再投票");
  assert(first.counts.a === 2 && first.counts.b === 2 && first.counts.c === 1 &&
    Object.keys(first.votes).length === 5, "無資格者の票を除外して有効票だけ集計する");
  assert(state.executedToday === null, "再投票前には処刑対象が決まらない");

  const forA = logic.getVoteTargets("a", [...first.runoffIds, "dead", "paused", "unknown"]);
  assert(forA.length === 1 && forA[0].id === "b", "再投票では自分・無資格・存在しない対象を選べない");
  assert(["dead", "paused", "unknown"].every(id => logic.getVoteTargets(id).length === 0), "無資格のプレイヤーに投票先は出ない");
  const invalidRunoff = logic.resolveVote({ a: "a", b: "c", c: "dead", d: "unknown" }, first.runoffIds);
  assert(invalidRunoff.executedId === null && Object.keys(invalidRunoff.votes).length === 0, "再投票の範囲外の票では処刑しない");

  const second = logic.resolveVote(tiedBallot, first.runoffIds);
  assert(first.runoffIds.includes(second.executedId) && (second.runoffIds?.length ?? 0) === 0,
    "再投票も同票なら候補内から選び、投票を終了する");

  const skipLogic = new GameLogic(createFixture({ tieBreak: "skip" }), new MockAI());
  const skipped = skipLogic.resolveVote(tiedBallot);
  assert(skipped.executedId === null && (skipped.runoffIds?.length ?? 0) === 0, "処刑なし設定の同票は処刑と再投票を行わない");

  const randomLogic = new GameLogic(createFixture({ tieBreak: "random" }), new MockAI());
  const selected = randomLogic.resolveVote(tiedBallot);
  assert(["a", "b"].includes(selected.executedId) && (selected.runoffIds?.length ?? 0) === 0,
    "抽選設定では最多得票者だけから初回で処刑対象を決める");

  state.players.find(player => player.id === "d").role = "mayor";
  const mayorVote = logic.resolveVote(tiedBallot);
  assert(mayorVote.executedId === "b" && mayorVote.counts.b === 3, "市長の票は重みを2として集計する");

  const repeatState = createFixture({ allowConsecutiveGuard: true });
  const repeatLogic = new GameLogic(repeatState, new MockAI());
  repeatLogic.resolveNight({ guard: "b" });
  repeatState.day++;
  assert(await repeatLogic.ai.getNightAction(repeatState.getPlayerById("c"), [repeatState.getPlayerById("b")], repeatState) === "b",
    "連続護衛を許可するとオフラインAIが前夜の護衛先を選べる");
  assert(repeatLogic.resolveNight({ guard: "b", attack: "b" }).guarded === "b" &&
    repeatState.getPlayerById("b").isAlive, "護衛を許可すると連夜の護衛が適用される");

  const storage = new Map();
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  });
  try {
    const custom = createFixture({ tieBreak: "skip", voteVisibility: "secret", allowConsecutiveGuard: true });
    custom.save();
    const restored = new GameState();
    assert(restored.load() && restored.rules.tieBreak === "skip" && restored.rules.voteVisibility === "secret" &&
      restored.rules.allowConsecutiveGuard === true, "保存した対戦にルール設定が復元される");

    const legacy = JSON.parse(storage.get(GameState.SAVE_KEY));
    delete legacy.rules;
    storage.set(GameState.SAVE_KEY, JSON.stringify(legacy));
    const restoredLegacy = new GameState();
    assert(restoredLegacy.load() && restoredLegacy.rules.tieBreak === defaultRules.tieBreak &&
      restoredLegacy.rules.voteVisibility === defaultRules.voteVisibility &&
      restoredLegacy.rules.allowConsecutiveGuard === defaultRules.allowConsecutiveGuard,
      "設定を含まない既存セーブを既定値で復元できる");
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else delete globalThis.localStorage;
  }
}

async function testOnlineAi() {
  console.log("\n=== オンラインAIの接続テスト ===");

  const realFetch = global.fetch;
  const realError = console.error;
  const state = new GameState();
  state.initPlayers("接続", 5);
  const voter = state.players[1];
  const targets = state.getAlive().filter(p => p.id !== voter.id);
  const respond = (status, body) => { global.fetch = async () => new Response(JSON.stringify(body), { status }); };
  console.error = () => {};
  try {
    let sent;
    global.fetch = async (_url, { body }) => {
      sent = JSON.parse(body);
      return Response.json({ choices: [{ message: { content: JSON.stringify({ target: targets[1].name }) } }] });
    };
    const reasons = [];
    const groq = new OpenRouterAI("fixture", "groq");
    groq.onFailure = reason => reasons.push(reason);
    const picked = await groq.getVote(voter, targets, state);
    assert(picked === targets[1].id && reasons.length === 0, "Groqの返事を投票に使い、失敗を知らせない");
    assert(sent.model === "openai/gpt-oss-120b", "Groqは提供中のモデルを使う");
    assert(sent.response_format.type === "json_object" && sent.max_completion_tokens > 300 && !("max_tokens" in sent),
      "Groqの推論モデルに合わせた形で送る");

    // #347: 議論の強さと台詞の長さに依存関係を作らない。
    // 長すぎるオンライン発言は採用せず、短いオフライン発言へ切り替える。
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ statement: "あ".repeat(300) }) } }] });
    const longStatement = await groq.getStatement(voter, state);
    assert([...longStatement].length <= 140, "#347 長すぎる台詞は採用されず短い発言になる");
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ statement: "根拠は発言の矛盾です。投票先を絞りましょう。" }) } }] });
    assert(await groq.getStatement(voter, state) === "根拠は発言の矛盾です。投票先を絞りましょう。",
      "#347 短く根拠のある台詞はそのまま使われる");

    // #236: JSONの前後にコードフェンスや短い前置きがあっても、
    // 中身が許可形式（statement/target）なら解釈する。
    for (const content of [
      "```json\n" + JSON.stringify({ statement: "フェンス付きの発言です。" }) + "\n```",
      "了解しました。\n" + JSON.stringify({ statement: "前置き付きの発言です。" }),
      JSON.stringify({ statement: "後置き付きの発言です。" }) + "\n以上です。",
    ]) {
      global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
      const expected = JSON.parse(content.match(/\{[^}]*\}/)[0]).statement;
      assert(await groq.getStatement(voter, state) === expected,
        "#236 囲い付きJSONの発言を解釈する: " + content.slice(0, 20));
    }
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: "```json\n" + JSON.stringify({ target: targets[0].name }) + "\n```" } }] });
    assert(await groq.getVote(voter, targets, state) === targets[0].id,
      "#236 フェンス付きJSONの投票先を解釈する");
    // 壊れたJSONや対象外の形式は従来どおり採用しない（オフラインへ切り替え）。
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: "```json\n{statement: 壊れたJSON}\n```" } }] });
    const fallback236 = await groq.getStatement(voter, state);
    assert(typeof fallback236 === "string" && fallback236.length > 0 &&
      !fallback236.includes("壊れたJSON"), "#236 壊れたJSONは採用しない");

    // #245: 全角空白と半角空白の差や前後の空白で、既知の名前を
    // 別人のように扱って投票先を落とさない。完全一致があればそちらを優先する。
    const spacedTargets = [
      ...Array.from({ length: 18 }, (_, i) => ({ id: "fw_other_" + i, name: "候補" + i })),
      { id: "fw_tanaka", name: "田中 太郎" },
      { id: "fw_sato", name: "佐藤 花" },
    ];
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ target: "田中　太郎" }) } }] });
    assert(await groq.getVote(voter, spacedTargets, state) === "fw_tanaka",
      "#245 全角空白で書かれた名前も同じ候補として投票する");
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ target: "　佐藤 花　" }) } }] });
    assert(await groq.getVote(voter, spacedTargets, state) === "fw_sato",
      "#245 前後の全角空白は名前の差として扱わない");
    const exactTargets = [
      { id: "fw_half", name: "田中 太郎" },
      { id: "fw_full", name: "田中　太郎" },
    ];
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ target: "田中　太郎" }) } }] });
    assert(await groq.getVote(voter, exactTargets, state) === "fw_full",
      "#245 空白の種類だけ違う候補がいても完全一致を優先する");

    // #395: ゲーム内の発言は「名前さん」形式が標準のため、末尾の敬称だけが
    // 余分な回答も同一人物として解決する。候補名そのものが「さん」で終わる
    // 場合は完全一致を優先し、敬称を外した後に複数候補へ当たる場合は
    // 特定できないものとしてオフラインAIへ切り替える。
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ target: "田中 太郎さん" }) } }] });
    assert(await groq.getVote(voter, spacedTargets, state) === "fw_tanaka",
      "#395 敬称付きのJSON投票先も同じ候補として投票する");
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: "佐藤 花さん" } }] });
    assert(await groq.getVote(voter, spacedTargets, state) === "fw_sato",
      "#395 敬称付きの名前だけの回答も同じ候補として投票する");
    const sanTargets = [
      { id: "san_base", name: "田中 太郎" },
      { id: "san_full", name: "田中 太郎さん" },
    ];
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ target: "田中 太郎さん" }) } }] });
    assert(await groq.getVote(voter, sanTargets, state) === "san_full",
      "#395 候補名そのものが「さん」で終わる場合は完全一致を優先する");
    const realRandom395 = Math.random;
    Math.random = () => 0;
    try {
      const ambiguousSanTargets = [
        { id: "san_first", name: "先頭候補395" },
        { id: "san_a", name: "田中 太郎" },
        { id: "san_b", name: "田中　太郎" },
      ];
      global.fetch = async () => Response.json({ choices: [{ message: {
        content: JSON.stringify({ target: "田中 太郎さん" }) } }] });
      assert(await groq.getVote(voter, ambiguousSanTargets, state) === "san_first",
        "#395 敬称を外した後に複数候補へ当たる場合は特定しない");
    } finally {
      Math.random = realRandom395;
    }

    // #241: 空白だけの応答で会話を止めない。生の空白、空白だけの
    // statement、ゼロ幅文字だけの statement（trim では消えない）は
    // いずれも採用せず、見える発言へ切り替える。
    for (const content of ["   ", "　", JSON.stringify({ statement: " 　" }),
        JSON.stringify({ statement: "​‌‍" })]) {
      global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
      const blankFallback = await groq.getStatement(voter, state);
      assert(typeof blankFallback === "string" &&
        blankFallback.replace(/[\s　​‌‍⁠﻿]/gu, "").length > 0,
        "#241 空白だけの応答でも見える発言になる: " + JSON.stringify(content));
    }
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ statement: "​" }) } }] });
    const blankReaction = await groq.getReaction(voter, "どう思いますか？", state);
    assert(blankReaction.replace(/[\s　​‌‍⁠﻿]/gu, "").length > 0,
      "#241 空白だけの反応でも見える返事になる");
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ target: "　​" }) } }] });
    const blankVote = await groq.getVote(voter, targets, state);
    assert(targets.some(t => t.id === blankVote),
      "#241 空白だけの投票先でも候補内の票になる");
    // 見える文字に混ざったゼロ幅文字は取り除いて発言として使う。
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ statement: "根拠​は矛盾です。" }) } }] });
    assert(await groq.getStatement(voter, state) === "根拠は矛盾です。",
      "#241 ゼロ幅文字を取り除いた発言を使う");

    // #238: 名前だけの回答は、候補に一意に当たる場合だけID化する。
    // JSON形式でなくても投票先・夜行動先として使えるようにし、
    // 部分一致・複数名・否定や選択の表現・同名候補は勝手に特定しない。
    const nameOnlyTargets = [
      ...Array.from({ length: 18 }, (_, i) => ({ id: "name_other_" + i, name: "候補" + i })),
      { id: "name_tanaka", name: "田中 太郎" },
      { id: "name_sato", name: "佐藤 花" },
    ];
    for (const [content, expected] of [
      ["田中 太郎", "name_tanaka"],
      ["　佐藤 花　", "name_sato"],
      ["田中　太郎", "name_tanaka"],
    ]) {
      global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
      assert(await groq.getVote(voter, nameOnlyTargets, state) === expected,
        "#238 名前だけの投票回答を一意に解決する: " + JSON.stringify(content));
    }
    // 特定できない回答は採用せず、オフラインAIの候補内選択へ切り替える。
    // 乱数を固定し、切り替え先が先頭候補になることで「特定しなかった」ことを確かめる。
    const realRandom238 = Math.random;
    Math.random = () => 0;
    try {
      const ambiguousTargets = [
        { id: "name_first", name: "先頭候補" },
        { id: "name_dup_a", name: "同名さん" },
        { id: "name_dup_b", name: "同名さん" },
        { id: "name_tanaka2", name: "田中 太郎" },
        { id: "name_sato2", name: "佐藤 花" },
      ];
      for (const content of [
        "同名さん",           // 同名候補が複数いて一意でない
        "田中",               // 部分一致
        "田中 太郎、佐藤 花", // 複数名
        "田中 太郎以外",      // 否定
        "田中 太郎か佐藤 花", // 選択
        JSON.stringify({ statement: "田中 太郎" }), // target欠落のJSONは名前として扱わない
      ]) {
        global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
        assert(await groq.getVote(voter, ambiguousTargets, state) === "name_first",
          "#238 特定できない名前回答はID化しない: " + content);
      }
    } finally {
      Math.random = realRandom238;
    }
    // 夜行動でも名前だけの回答を同じ規則で解決する。
    const nightState238 = new GameState();
    nightState238.day = 2;
    nightState238.players = [
      { id: "seer238", name: "占い238", role: "seer", isAlive: true, readings: {} },
      { id: "a238", name: "甲238", role: "villager", isAlive: true },
      { id: "b238", name: "乙238", role: "werewolf", isAlive: true },
      { id: "human238", name: "人間238", role: "villager", isAlive: true, isHuman: true },
    ];
    global.fetch = async () => Response.json({ choices: [{ message: { content: "乙238" } }] });
    assert(await groq.getNightAction(
      nightState238.players[0],
      nightState238.players.filter(p => p.id !== "seer238"),
      nightState238) === "b238",
      "#238 名前だけの夜行動回答を一意に解決する");

    // #240: 一応答に複数の票候補があっても勝手に票を作らない。
    // target キーの重複は JSON.parse が後勝ちで一つに潰し、JSONオブジェクトが
    // 二つ並ぶと先頭だけが採用されていたため、どちらも曖昧な応答として
    // オフラインAIの候補内選択へ切り替える。配列・targets 形式も採用しない。
    const multiTargets = [
      { id: "multi_first", name: "先頭候補240" },
      { id: "multi_tanaka", name: "田中 太郎" },
      { id: "multi_sato", name: "佐藤 花" },
    ];
    const realRandom240 = Math.random;
    Math.random = () => 0;
    try {
      for (const content of [
        '{"target":"田中 太郎","target":"佐藤 花"}',
        '{"target":"田中 太郎"} {"target":"佐藤 花"}',
        JSON.stringify({ target: ["田中 太郎", "佐藤 花"] }),
        JSON.stringify({ targets: ["田中 太郎", "佐藤 花"] }),
      ]) {
        global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
        assert(await groq.getVote(voter, multiTargets, state) === "multi_first",
          "#240 複数候補の応答から勝手に票を作らない: " + content);
      }
      // 発言でも重複キーの後勝ちを採用しない。
      global.fetch = async () => Response.json({ choices: [{ message: {
        content: '{"statement":"一つ目の発言です。","statement":"二つ目の発言です。"}' } }] });
      const dupStatement = await groq.getStatement(voter, state);
      assert(dupStatement !== "二つ目の発言です。" && dupStatement.length > 0,
        "#240 重複キーの発言を後勝ちで採用しない");
    } finally {
      Math.random = realRandom240;
    }
    // 候補が一つの通常応答は従来どおり採用する。
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ target: "佐藤 花" }) } }] });
    assert(await groq.getVote(voter, multiTargets, state) === "multi_sato",
      "#240 候補一つの通常応答は採用する");

    // #239: 投票先と理由が別人の場合は、その票を採用しない。
    // 理由が候補のうち投票先でない人だけを名指ししている応答は、target と
    // 理由のどちらが意図か判断できないため、オフラインAIの候補内選択へ
    // 切り替える。理由が投票先を含む場合や候補を名指ししない場合は採用する。
    const realRandom239 = Math.random;
    Math.random = () => 0;
    try {
      for (const content of [
        JSON.stringify({ target: "田中 太郎", reason: "佐藤 花が一番怪しいから" }),
        JSON.stringify({ target: "田中 太郎", 理由: "佐藤 花に投票すべきだと思う" }),
        JSON.stringify({ target: "田中 太郎", rationale: "佐藤 花の発言が矛盾している" }),
      ]) {
        global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
        assert(await groq.getVote(voter, multiTargets, state) === "multi_first",
          "#239 理由が別人の票は採用しない: " + content);
      }
    } finally {
      Math.random = realRandom239;
    }
    for (const [content, expected] of [
      [JSON.stringify({ target: "田中 太郎", reason: "田中 太郎の発言が矛盾しているから" }), "multi_tanaka"],
      [JSON.stringify({ target: "田中 太郎", reason: "田中 太郎と佐藤 花で迷ったが田中 太郎が怪しい" }), "multi_tanaka"],
      [JSON.stringify({ target: "佐藤 花", reason: "発言が少なく情報が出ていないから" }), "multi_sato"],
      [JSON.stringify({ target: "佐藤 花", reason: 42 }), "multi_sato"],
    ]) {
      global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
      assert(await groq.getVote(voter, multiTargets, state) === expected,
        "#239 理由が投票先と矛盾しない票は採用する: " + content);
    }
    // 夜行動でも、理由が別人を名指しする応答は採用しない。
    const realRandom239n = Math.random;
    Math.random = () => 0;
    try {
      global.fetch = async () => Response.json({ choices: [{ message: {
        content: JSON.stringify({ target: "乙238", reason: "甲238を調べたい" }) } }] });
      assert(await groq.getNightAction(
        nightState238.players[0],
        nightState238.players.filter(p => p.id !== "seer238"),
        nightState238) === "a238",
        "#239 理由が別人の夜行動は採用しない");
    } finally {
      Math.random = realRandom239n;
    }

    // #249: 途中切れの応答を確定した票・台詞として残さない。
    // 完全なJSONの後に途中切れの二つ目が続く応答は、先頭だけを採用せず
    // オフラインAIへ切り替える。提供側が上限到達（finish_reason length /
    // stop_reason max_tokens）を知らせた場合も、解釈できる形でも採用しない。
    const realRandom249 = Math.random;
    Math.random = () => 0;
    try {
      for (const content of [
        '{"target":"田中 太郎"} {"target":"佐藤 花"',
        '{"target":"田中 太郎"} {',
      ]) {
        global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
        assert(await groq.getVote(voter, multiTargets, state) === "multi_first",
          "#249 途中切れが続く応答から票を作らない: " + content);
      }
      global.fetch = async () => Response.json({ choices: [{ message: {
        content: '{"statement":"一つ目の発言です。"} {"statement":"二つ目の発言' } }] });
      const truncatedStatement = await groq.getStatement(voter, state);
      assert(truncatedStatement !== "一つ目の発言です。" && truncatedStatement.length > 0,
        "#249 途中切れが続く発言を確定台詞にしない");
      // 提供側の上限到達表示がある応答は、完全なJSONでも採用しない。
      const reasonsBefore249 = reasons.length;
      global.fetch = async () => Response.json({ choices: [{ finish_reason: "length", message: {
        content: JSON.stringify({ target: "田中 太郎" }) } }] });
      assert(await groq.getVote(voter, multiTargets, state) === "multi_first",
        "#249 finish_reason length の票を採用しない");
      assert(reasons.slice(reasonsBefore249).some(reason => reason.includes("途中で切れた")),
        "#249 途中切れであることを失敗理由として知らせる");
      global.fetch = async () => Response.json({ choices: [{ finish_reason: "length", message: {
        content: JSON.stringify({ statement: "途中で切れた発言です。" }) } }] });
      const lengthStatement = await groq.getStatement(voter, state);
      assert(lengthStatement !== "途中で切れた発言です。" && lengthStatement.length > 0,
        "#249 finish_reason length の発言を採用しない");
      const anthropic249 = new OpenRouterAI("fixture", "anthropic");
      global.fetch = async () => Response.json({ stop_reason: "max_tokens",
        content: [{ type: "text", text: JSON.stringify({ statement: "上限で切れた発言です。" }) }] });
      const maxTokensStatement = await anthropic249.getStatement(voter, state);
      assert(maxTokensStatement !== "上限で切れた発言です。" && maxTokensStatement.length > 0,
        "#249 stop_reason max_tokens の発言を採用しない");
    } finally {
      Math.random = realRandom249;
    }
    // 通常終了の応答と、台詞の中に閉じていない括弧があるだけの応答は採用する。
    global.fetch = async () => Response.json({ choices: [{ finish_reason: "stop", message: {
      content: JSON.stringify({ target: "佐藤 花" }) } }] });
    assert(await groq.getVote(voter, multiTargets, state) === "multi_sato",
      "#249 通常終了の票は採用する");
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ statement: "メモ{未完のままです。" }) } }] });
    assert(await groq.getStatement(voter, state) === "メモ{未完のままです。",
      "#249 台詞の中の括弧だけでは途中切れとみなさない");

    // #233: 整形式でも未知の行動種別は拒否する。依頼した形式は
    // statement / target だけだが、action / type で別の行動を宣言した
    // 応答は、その宣言を無視して票・台詞・夜行動に読み替えない。
    // 依頼内容と一致する既知の種別だけは従来どおり採用する。
    const realRandom233 = Math.random;
    Math.random = () => 0;
    try {
      for (const content of [
        JSON.stringify({ action: "attack", target: "田中 太郎" }),
        JSON.stringify({ type: "skip", target: "田中 太郎" }),
        JSON.stringify({ action: "statement", target: "田中 太郎" }),
        JSON.stringify({ action: 233, target: "田中 太郎" }),
        JSON.stringify({ action: "vote", type: "attack", target: "田中 太郎" }),
      ]) {
        global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
        assert(await groq.getVote(voter, multiTargets, state) === "multi_first",
          "#233 未知・不一致の行動種別の票を採用しない: " + content);
      }
      for (const content of [
        JSON.stringify({ action: "vote", statement: "投票のつもりの発言です。" }),
        JSON.stringify({ type: "unknown233", statement: "未知種別の発言です。" }),
      ]) {
        global.fetch = async () => Response.json({ choices: [{ message: { content } }] });
        const unknownStatement = await groq.getStatement(voter, state);
        assert(!unknownStatement.includes("つもりの発言") &&
          !unknownStatement.includes("未知種別の発言") && unknownStatement.length > 0,
          "#233 未知・不一致の行動種別の発言を採用しない: " + content);
      }
      // 夜行動でも、占い師が襲撃を宣言した応答を占い先に読み替えない。
      global.fetch = async () => Response.json({ choices: [{ message: {
        content: JSON.stringify({ action: "attack", target: "乙238" }) } }] });
      assert(await groq.getNightAction(
        nightState238.players[0],
        nightState238.players.filter(p => p.id !== "seer238"),
        nightState238) === "a238",
        "#233 役職と不一致の夜行動種別を採用しない");
    } finally {
      Math.random = realRandom233;
    }
    // 依頼内容と一致する既知の種別は採用する。
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ action: "vote", target: "佐藤 花" }) } }] });
    assert(await groq.getVote(voter, multiTargets, state) === "multi_sato",
      "#233 投票と一致する行動種別の票は採用する");
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ type: "statement", statement: "種別が一致する発言です。" }) } }] });
    assert(await groq.getStatement(voter, state) === "種別が一致する発言です。",
      "#233 発言と一致する行動種別の発言は採用する");
    global.fetch = async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ action: "divine", target: "乙238" }) } }] });
    assert(await groq.getNightAction(
      nightState238.players[0],
      nightState238.players.filter(p => p.id !== "seer238"),
      nightState238) === "b238",
      "#233 能力と一致する夜行動種別は採用する");

    // #346: 終盤では生存者数と照合すべき根拠を全員同じ形で渡す
    const endgameState = new GameState();
    endgameState.day = 4;
    endgameState.players = [
      { id: "e346a", name: "終盤甲", role: "villager", isAlive: true },
      { id: "e346b", name: "終盤乙", role: "seer", isAlive: true },
      { id: "e346c", name: "終盤丙", role: "werewolf", isAlive: true },
      { id: "e346d", name: "終盤丁", role: "villager", isAlive: true },
    ];
    const endgamePrompt = groq._buildPrompt(endgameState.players[0], endgameState, "発言してください");
    assert(endgamePrompt.includes("生存者") && endgamePrompt.includes("4人") &&
      endgamePrompt.includes("終盤") && endgamePrompt.includes("公開COの対立"),
      "#346 終盤プロンプトに生存者数と照合すべき根拠が入る");
    const earlyState = new GameState(); earlyState.initPlayers("序盤", 9);
    const earlyPrompt = groq._buildPrompt(earlyState.players[1], earlyState, "発言してください");
    assert(!earlyPrompt.includes("終盤です"), "#346 序盤プロンプトに終盤指示は入らない");

    // #333: 初日から決着までのオフライン試合を自動完走する。
    // 固定シードの乱数で、投票→処刑→夜行動を繰り返し、勝者が決まるまで進める。
    const simState = new GameState();
    simState.initPlayers("完走", 8, { villager: 4, seer: 1, knight: 1, werewolf: 2 });
    const simLogic = new GameLogic(simState, new MockAI());
    const realSetTimeout = global.setTimeout;
    const realRandom333 = Math.random;
    let seed333 = 123456789;
    Math.random = () => {
      seed333 = (seed333 * 1103515245 + 12345) % 2147483648;
      return seed333 / 2147483648;
    };
    global.setTimeout = (fn) => realSetTimeout(fn, 0);
    let winner333 = null;
    try {
      for (let day = 1; day <= 20 && !winner333; day++) {
        simState.day = day;
        winner333 = simState.checkWinCondition();
        if (winner333) break;
        // 昼: 全員が合法な投票先へ投票する
        const ballots = {};
        for (const voter of simState.getAlive()) {
          const targets = simLogic.getVoteTargets(voter.id);
          if (targets.length) ballots[voter.id] = await simLogic.ai.getVote(voter, targets, simState);
        }
        let vote = simLogic.resolveVote(ballots);
        if (vote.runoffIds.length) {
          const runoffBallots = {};
          for (const voter of simState.getAlive()) {
            const targets = simLogic.getVoteTargets(voter.id, vote.runoffIds);
            if (targets.length) runoffBallots[voter.id] = await simLogic.ai.getVote(voter, targets, simState);
          }
          vote = simLogic.resolveVote(runoffBallots, vote.runoffIds);
        }
        if (vote.executedId) simLogic.handleExecution(vote.executedId);
        winner333 = simState.checkWinCondition();
        if (winner333) break;
        // 夜: 夜行動を持つ全員が合法な対象へ行動する
        const submitted = {}, actors = {};
        for (const actor of simState.getAlive()) {
          const ability = ROLES[simState.getEffectiveRole(actor.id)]?.ability;
          const targetId = await simLogic.getAiNightAction(actor);
          if (!ability || !targetId) continue;
          if (ability === "divine") {
            submitted.divine = [...(submitted.divine || []), targetId];
            actors.divine = [...(actors.divine || []), actor.id];
          } else if (!submitted[ability]) {
            submitted[ability] = targetId;
            actors[ability] = actor.id;
          }
        }
        simLogic.resolveNight(submitted, actors);
        winner333 = simState.checkWinCondition();
      }
    } finally {
      Math.random = realRandom333;
      global.setTimeout = realSetTimeout;
    }
    assert(["village", "werewolf", "fox", "lover", "zombie"].includes(winner333),
      "#333 オフライン試合が初日から決着まで自動完走する");

    // #334: 初心者でも合法手と公開事実を守る。難易度設定はないため、
    // 全員の投票・夜行動が合法な候補内であり、自分や死亡者を選ばないことを固定する。
    const legalState = new GameState();
    legalState.day = 2;
    legalState.initPlayers("合法", 9, { villager: 4, seer: 1, knight: 1, medium: 1, werewolf: 2 });
    legalState.players[8].isAlive = false;
    const legalLogic = new GameLogic(legalState, new MockAI());
    let legal334 = true;
    global.setTimeout = (fn) => realSetTimeout(fn, 0);
    try {
      for (const actor of legalState.getAlive()) {
        const voteTargets = legalLogic.getVoteTargets(actor.id);
        const vote = await legalLogic.ai.getVote(actor, voteTargets, legalState);
        legal334 &&= voteTargets.some(t => t.id === vote) && vote !== actor.id;
        const nightTargets = legalLogic.getNightTargets(actor.id);
        const night = await legalLogic.getAiNightAction(actor);
        legal334 &&= night === null || nightTargets.some(t => t.id === night);
        legal334 &&= voteTargets.every(t => t.isAlive) && nightTargets.every(t => t.isAlive);
      }
    } finally {
      global.setTimeout = realSetTimeout;
    }
    assert(legal334, "#334 全員の投票・夜行動が合法な候補内にある");

    // #341: オンラインAIが本人の占い白を選んでも、他に投票先があれば確定白へ投票しない
    const whiteState = new GameState();
    whiteState.day = 2;
    whiteState.players = [
      { id: "seer341", name: "占い手", role: "seer", isAlive: true,
        readings: { white341: { type: "divine", target: "white341", result: "village", day: 1 } } },
      { id: "white341", name: "白確", role: "villager", isAlive: true },
      { id: "gray341", name: "グレー", role: "werewolf", isAlive: true },
    ];
    global.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ target: "白確" }) } }] });
    const whiteTargets = whiteState.players.slice(1);
    assert(await groq.getVote(whiteState.players[0], whiteTargets, whiteState) === "gray341",
      "#341 占い白への投票は代替AIで回避される");
    assert(await new MockAI().getVote(whiteState.players[0], whiteTargets, whiteState) === "gray341",
      "#341 オフラインAIも占い白へ投票しない");
    assert(await groq.getVote(whiteState.players[0], [whiteState.players[1]], whiteState) === "white341",
      "#341 白しかいない決選では候補内へ投票する");
    // 賢者の調査で村人陣営と分かった相手も確定白として扱う
    whiteState.players[0].role = "sage";
    whiteState.players[0].readings = { white341: { type: "sageDiv", target: "white341", result: "knight", day: 1 } };
    assert(await groq.getVote(whiteState.players[0], whiteTargets, whiteState) === "gray341",
      "#341 賢者の調査で白確定した相手へも投票しない");

    // #339: 公開COの黒報告は、対抗する白報告など別の占い視点と比較してから投票に使う
    const claimState = new GameState();
    claimState.day = 2;
    claimState.players = [
      { id: "voter339", name: "投票者", role: "villager", isAlive: true },
      { id: "seer339a", name: "占い甲", role: "seer", isAlive: true },
      { id: "seer339b", name: "占い乙", role: "madman", isAlive: true },
      { id: "suspect339", name: "黒疑い", role: "werewolf", isAlive: true },
      { id: "gray339", name: "グレー339", role: "villager", isAlive: true },
    ];
    const claimTargets = claimState.players.slice(1);
    const mock339 = new MockAI();
    claimState.recordStatement({ type: "statement", sender: "seer339a",
      content: "【占い師CO】黒疑いさんは【人狼】でした！" });
    let uncontested = true;
    for (let i = 0; i < 12; i++) {
      uncontested &&= await mock339.getVote(claimState.players[0], claimTargets, claimState) === "suspect339";
    }
    assert(uncontested, "#339 対抗のない公開黒報告へ投票する");
    // 別の占い視点が同じ相手を白と報告したら、黒報告だけで決めず候補内から選ぶ
    claimState.recordStatement({ type: "statement", sender: "seer339b",
      content: "【占い師CO】黒疑いさんは【村人】でした！" });
    const contestedVotes = new Set();
    for (let i = 0; i < 15; i++) {
      contestedVotes.add(await mock339.getVote(claimState.players[0], claimTargets, claimState));
    }
    assert(contestedVotes.size > 1 && [...contestedVotes].every(id => claimTargets.some(t => t.id === id)),
      "#339 黒と白の占い視点が対立したら黒報告だけで固定しない");
    // 非公開の記録にある黒報告は知識範囲外なので投票に使わない
    const privateClaimState = new GameState();
    privateClaimState.day = 2;
    privateClaimState.players = claimState.players.map(p => ({ ...p }));
    privateClaimState.addLog("内部", "【占い師CO】黒疑いさんは【人狼】でした！", "占い甲");
    const privateVotes = new Set();
    for (let i = 0; i < 15; i++) {
      privateVotes.add(await mock339.getVote(privateClaimState.players[0], claimTargets, privateClaimState));
    }
    assert(privateVotes.size > 1, "#339 非公開記録の黒報告では投票先を固定しない");

    // #340: 一手読みは勝利条件につなぐ。公開COした調査役は村の情報源なので、
    // 襲撃では優先して落とし、護衛では優先して守る。非公開記録のCOは使わない。
    const oneMoveState = new GameState();
    oneMoveState.day = 2;
    oneMoveState.players = [
      { id: "wolf340", name: "狼340", role: "werewolf", isAlive: true },
      { id: "knight340", name: "狩人340", role: "knight", isAlive: true },
      { id: "seer340", name: "占い340", role: "seer", isAlive: true },
      { id: "gray340a", name: "グレー340甲", role: "villager", isAlive: true },
      { id: "gray340b", name: "グレー340乙", role: "villager", isAlive: true },
    ];
    const nightTargets340 = oneMoveState.players.slice(2);
    let attack340 = true, guard340 = true;
    // 公開CO前は襲撃先が固定されない
    const preClaimAttacks = new Set();
    for (let i = 0; i < 20; i++) {
      preClaimAttacks.add(await mock339.getNightAction(oneMoveState.players[0], nightTargets340, oneMoveState));
    }
    assert(preClaimAttacks.size > 1, "#340 公開CO前は襲撃先を固定しない");
    oneMoveState.recordStatement({ type: "statement", sender: "seer340",
      content: "【占い師CO】グレー340甲さんは【村人】でした！" });
    for (let i = 0; i < 12; i++) {
      attack340 &&= await mock339.getNightAction(oneMoveState.players[0], nightTargets340, oneMoveState) === "seer340";
      guard340 &&= await mock339.getNightAction(oneMoveState.players[1], nightTargets340, oneMoveState) === "seer340";
    }
    assert(attack340, "#340 襲撃は公開COした調査役を優先する");
    assert(guard340, "#340 護衛は公開COした調査役を優先して守る");

    // #343: 難易度によらず、本人が過去に受け取った調査記録だけが知識範囲。
    // 未来日付や対象が食い違う記録は、投票・夜行動・発言のどれにも使わない。
    const knowledgeState = new GameState();
    knowledgeState.day = 2;
    knowledgeState.players = [
      { id: "seer343", name: "占い手343", role: "seer", isAlive: true, readings: {} },
      { id: "white343", name: "白343", role: "villager", isAlive: true },
      { id: "gray343", name: "グレー343", role: "werewolf", isAlive: true },
    ];
    const seer343 = knowledgeState.players[0];
    const targets343 = knowledgeState.players.slice(1);
    const realRandom = Math.random;
    Math.random = () => 0;
    try {
      // 当日（まだ結果が出ていない夜）の白記録では投票先から外れない
      seer343.readings = { white343: { type: "divine", target: "white343", result: "village", day: 2 } };
      assert(await mock339.getVote(seer343, targets343, knowledgeState) === "white343",
        "#343 未来日付の白記録は確定白として使わない");
      // 記録の対象がキーと食い違う黒記録では投票先を固定しない
      seer343.readings = { gray343: { type: "divine", target: "white343", result: "werewolf", day: 1 } };
      assert(await mock339.getVote(seer343, targets343, knowledgeState) === "white343",
        "#343 対象が食い違う黒記録は投票に使わない");
      // 未来日付の調査記録は「調査済み」として夜行動の候補から外さない
      seer343.readings = { white343: { type: "divine", target: "white343", result: "village", day: 2 } };
      assert(await mock339.getNightAction(seer343, targets343, knowledgeState) === "white343",
        "#343 未来日付の記録は調査済みとして扱わない");
      // 対象が食い違う記録を本人の占い結果として発言しない
      seer343.readings = { white343: { type: "divine", target: "gray343", result: "werewolf", day: 1 } };
      const statement343 = await mock339.getStatement(seer343, knowledgeState);
      assert(!statement343.includes("占い師CO") && !statement343.includes("【人狼】"),
        "#343 対象が食い違う記録を占い結果として発言しない");
    } finally {
      Math.random = realRandom;
    }

    // #342: 難易度差をランダムな誤情報で演出しない。村側AIの定型発言は、
    // 自分の役職の断定や、存在が確認できない占い結果・得票・夜の結果への言及を含まない。
    // 人狼・狂人・妖狐の騙りは役職上の戦略なので対象外。
    const mock342 = new MockAI();
    const falseFact = /私は村人です|占い結果と合わせて|昨日の得票数|昨日の夜の結果|村は終わりです/;
    assert(mock342.villageStatements.every(line => !falseFact.test(line)),
      "#342 村側の定型発言に役職断定や未確認の事実への言及がない");
    assert(mock342.knightStatements.every(line => !falseFact.test(line)),
      "#342 狩人の定型発言にも未確認の事実への言及がない");
    // 反応でも、ランダムに選んだ相手を前から疑っていたとは言わない
    const reactionState = new GameState();
    reactionState.day = 2;
    reactionState.players = [
      { id: "human342", name: "人間342", role: "villager", isAlive: true, isHuman: true },
      { id: "village342", name: "村側342", role: "knight", isAlive: true },
      { id: "other342", name: "他人342", role: "villager", isAlive: true },
    ];
    const realRandom342 = Math.random;
    try {
      Math.random = () => 0;
      mock342._pick = arr => arr[3] || arr[0];
      const agree342 = await mock342.getReaction(
        reactionState.players[1], "意見です", reactionState);
      assert(!agree342.includes("怪しいと思っていました"),
        "#342 同意の反応でランダムな相手への既存の疑いを捏造しない");
      Math.random = () => 0.6;
      mock342._pick = arr => arr[2] || arr[0];
      const disagree342 = await mock342.getReaction(
        reactionState.players[1], "意見です", reactionState);
      assert(!/さんが気になります/.test(disagree342),
        "#342 反論の反応でランダムな相手への疑いを捏造しない");
    } finally {
      Math.random = realRandom342;
    }

    // #338: 人間の質問に返す割合を固定台本で測る。
    // 質問形式の発言には陣営によらず「質問に答える」形で返し、通常の意見には強制しない。
    const questionState = new GameState();
    questionState.day = 2;
    questionState.players = [
      { id: "human338", name: "人間338", role: "villager", isAlive: true, isHuman: true },
      { id: "village338", name: "村側338", role: "villager", isAlive: true },
      { id: "wolf338", name: "狼338", role: "werewolf", isAlive: true },
    ];
    const questions338 = [
      "誰が怪しいと思いますか？", "なぜそう思うのですか？", "どう思いますか",
      "投票先は決めましたか？", "占い結果をどう見ますか？",
    ];
    const answerMark338 = /質問に答える|質問の件|答えるとすれば/;
    let answered338 = 0, asked338 = 0;
    for (const question of questions338) {
      for (const player of questionState.players.slice(1)) {
        asked338++;
        if (answerMark338.test(await mock342.getReaction(player, question, questionState))) answered338++;
      }
    }
    assert(answered338 === asked338,
      `#338 人間の質問に答える割合が固定台本で ${answered338}/${asked338}`);
    assert(!answerMark338.test(await mock342.getReaction(
      questionState.players[1], "意見です", questionState)),
      "#338 質問でない意見には回答形式を強制しない");
    let sent338;
    global.fetch = async (_url, { body }) => {
      sent338 = JSON.parse(body);
      return Response.json({ choices: [{ message: {
        content: JSON.stringify({ statement: "質問に答えると、まだ決めかねています。" }) } }] });
    };
    await groq.getReaction(questionState.players[1], questions338[0], questionState);
    assert(JSON.stringify(sent338).includes("まずその質問に答えて"),
      "#338 オンラインAIにも質問へ先に答えるよう指示する");

    for (const [status, body, expected] of [
      [401, { error: "invalid" }, "APIキーが使えない"],
      [429, { error: "rate_limit" }, "オンラインAIの利用上限に達した"],
      [404, { error: { code: "model_not_found" } }, "オンラインAIのモデルが使えない"],
      [400, { error: { code: "model_decommissioned" } }, "オンラインAIのモデルが使えない"],
      [500, {}, "オンラインAIにつながらない"],
    ]) {
      reasons.length = 0;
      respond(status, body);
      const vote = await groq.getVote(voter, targets, state);
      assert(reasons.join() === expected && targets.some(p => p.id === vote), `HTTP ${status}: 「${expected}」と知らせて代わりに投票する`);
    }

    respond(200, { data: [{ id: "openai/gpt-oss-120b" }] });
    assert(await OpenRouterAI.testConnection("fixture", "groq") === "ok", "対戦に使うモデルがあれば接続成功");
    respond(200, { data: [{ id: "別のモデル" }] });
    assert(await OpenRouterAI.testConnection("fixture", "groq") === "model-unavailable", "モデルが無ければ接続成功と出さない");
    respond(200, { data: [{ id: "別のモデル" }], has_more: true });
    assert(await OpenRouterAI.testConnection("fixture", "anthropic") === "ok", "モデル一覧に続きがあるときは終了と決めつけない");
    respond(401, {});
    assert(await OpenRouterAI.testConnection("fixture", "groq") === "failed", "キーが無効なら接続失敗");
  } finally {
    global.fetch = realFetch;
    console.error = realError;
  }
}

async function runTests() {
  console.log("=== GameState テスト ===");

  const countWerewolfTeam = (players) => (
    players.filter(p => ROLES[p.role] && ROLES[p.role].team === "werewolf").length
  );

  const state = new GameState();
  state.initPlayers("テスト太郎", 5);
  assert(state.players.length === 5, "5人のプレイヤーが作成される");
  assert(state.getHuman().name === "テスト太郎", "人間プレイヤーの名前が正しい");
  assert(state.getAlive().length === 5, "全員生存");
  assert(state.getHuman().isHuman === true, "人間フラグ");

  // 役職配分チェック
  const roles = state.players.map(p => p.role);
  const wolves = countWerewolfTeam(state.players);
  const seers = roles.filter(r => r === "seer").length;
  assert(wolves === 2, "5人戦: 人狼陣営が2人");
  assert(seers === 1, "占い師が1人");

  const legalityState = new GameState();
  legalityState.initPlayers("対戦テスト", 7);
  const [voter, dead, other] = legalityState.players;
  legalityState.killPlayer(dead.id);
  const legalityLogic = new GameLogic(legalityState, new MockAI());
  assert(legalityLogic.tallyVotes({ [voter.id]: dead.id }) === null, "死亡者には投票できない");
  assert(legalityLogic.tallyVotes({ [voter.id]: voter.id }) === null, "自己投票は無効");
  assert(legalityLogic.tallyVotes({ [voter.id]: "unknown" }) === null, "不明な対象には投票できない");
  assert(legalityLogic.tallyVotes({ [dead.id]: other.id }) === null, "死亡者の投票は無効");

  legalityLogic.resolveNight({ guard: other.id });
  legalityState.day++;
  assert(legalityLogic.resolveNight({ guard: other.id }).guarded === null, "連夜の同一対象護衛は無効");
  legalityState.day++;
  assert(legalityLogic.resolveNight({ guard: other.id }).guarded === other.id, "護衛しなかった夜の後は同じ相手を護衛できる");

  // killPlayer テスト
  const victim = state.players[1];
  state.killPlayer(victim.id);
  assert(state.getAlive().length === 4, "kill後に生存者4人");
  assert(!state.getPlayerById(victim.id).isAlive, "被害者が死亡");

  console.log("\n=== 勝敗判定テスト ===");

  // 全人狼を殺す → 村人勝利
  const state2 = new GameState();
  state2.initPlayers("村人", 5);
  const wolves2 = state2.getAliveWerewolves();
  wolves2.forEach(w => state2.killPlayer(w.id));
  assert(state2.checkWinCondition() === "village", "人狼全滅で村人勝利");

  // 人狼 >= 村人陣営 → 人狼勝利
  const state3 = new GameState();
  state3.initPlayers("村人", 5);
  const villagers3 = state3.getAliveVillageTeam();
  // 村人陣営を人狼の数まで減らす
  const wolvesCount = state3.getAliveWerewolves().length;
  let killed = 0;
  for (const v of villagers3) {
    if (state3.getAliveVillageTeam().length <= wolvesCount) break;
    state3.killPlayer(v.id);
    killed++;
  }
  assert(state3.checkWinCondition() === "werewolf", "人狼>=村人で人狼勝利");

  console.log("\n=== GameLogic テスト ===");

  const state4 = new GameState();
  state4.initPlayers("テスター", 7);
  const mockAi = new MockAI();
  const logic = new GameLogic(state4, mockAi);

  // 投票集計テスト
  const [first, second, third, fourth] = state4.players;
  const votes = { [first.id]: second.id, [third.id]: second.id, [fourth.id]: first.id };
  const result = logic.tallyVotes(votes);
  assert(result === second.id, "最多得票者が選ばれる");

  // 夜アクションテスト
  const nightResult = logic.resolveNight({
    divine: state4.players[2].id,
    guard: state4.players[1].id,
    attack: state4.players[1].id  // 護衛と同じ対象
  });
  assert(Array.isArray(nightResult.killed) && nightResult.killed.length === 0, "護衛成功で襲撃失敗");
  assert(nightResult.divineTarget === state4.players[2].id, "占い対象が正しい");

  // 護衛されていない対象への襲撃
  const nightResult2 = logic.resolveNight({
    divine: null,
    guard: state4.players[1].id,
    attack: state4.players[3].id
  });
  assert(Array.isArray(nightResult2.killed) && nightResult2.killed[0] === state4.players[3].id, "護衛されていない対象は襲撃成功");

  console.log("\n=== MockAI テスト ===");

  const ai = new MockAI();
  const statement = await ai.getStatement(state4.players[1], state4);
  assert(typeof statement === "string" && statement.length > 0, "AI発言が文字列で返る");

  const voteTarget = await ai.getVote(state4.players[1], state4.getAlive().filter(p => p.id !== state4.players[1].id), state4);
  assert(typeof voteTarget === "string", "AI投票がIDで返る");

  const nightAction = await ai.getNightAction(state4.players.find(p => p.role === "werewolf"), state4.getAlive(), state4);
  assert(typeof nightAction === "string", "AI夜アクションがIDで返る");

  console.log("\n=== 7人戦 役職配分テスト ===");
  const state7 = new GameState();
  state7.initPlayers("七人目", 7);
  const roles7 = state7.players.map(p => p.role);
  assert(roles7.filter(r => r === "villager").length === 3, "7人戦: 村人3人");
  assert(roles7.filter(r => r === "knight").length === 1, "7人戦: 騎士1人");
  assert(countWerewolfTeam(state7.players) === 2, "7人戦: 人狼陣営2人");

  console.log("\n=== 9人戦 役職配分テスト ===");
  const state9 = new GameState();
  state9.initPlayers("九人目", 9);
  assert(countWerewolfTeam(state9.players) === 3, "9人戦: 人狼陣営3人");
  assert(state9.players.length === 9, "9人戦: 全9人");

  console.log("\n=== 20人戦 役職配分テスト ===");
  const state20 = new GameState();
  state20.initPlayers("二十人目", 20);
  const roles20 = state20.players.map(p => p.role);
  assert(state20.players.length === 20, "20人戦: 全20人");
  assert(countWerewolfTeam(state20.players) === 6, "20人戦: 人狼陣営6人");
  assert(roles20.filter(r => r === "seer").length === 1, "20人戦: 占い師1人");
  const logic20 = new GameLogic(state20, new MockAI());
  const first20 = state20.players[0];
  const last20 = state20.players[state20.players.length - 1];
  assert(logic20.getVoteTargets(first20.id).some(p => p.id === last20.id),
    "20人戦: 末尾の参加者も投票候補に含まれる");
  assert(logic20.getVoteTargets(last20.id).length === 19,
    "20人戦: 末尾の参加者も自分以外の全員へ投票できる");
  const nightTargets20 = logic20.getNightTargets(state20.players.find(p => p.role === "werewolf").id);
  assert(nightTargets20.some(p => p.id === last20.id) || last20.role === "werewolf",
    "20人戦: 末尾の参加者が夜行動候補から漏れない（狼自身の場合を除く）");

  console.log("\n=== 勝利判定 拡張テスト ===");

  // Fox win: village wins but fox alive → fox takes it
  const stateFox = new GameState();
  stateFox.players = [
    { id: "h", name: "H", role: "villager", isAlive: true, isHuman: true },
    { id: "f", name: "F", role: "fox",      isAlive: true, isHuman: false },
    { id: "w", name: "W", role: "werewolf", isAlive: false, isHuman: false },
  ];
  stateFox.foxAlive = true;
  assert(stateFox.checkWinCondition() === "fox", "人狼全滅・妖狐生存 → 妖狐勝利");

  // Fox win when wolf >= village
  const stateFox2 = new GameState();
  stateFox2.players = [
    { id: "h", name: "H", role: "villager", isAlive: true, isHuman: true },
    { id: "f", name: "F", role: "fox",      isAlive: true, isHuman: false },
    { id: "w", name: "W", role: "werewolf", isAlive: true, isHuman: false },
  ];
  stateFox2.foxAlive = true;
  assert(stateFox2.checkWinCondition() === "fox", "人狼>=村人・妖狐生存 → 妖狐勝利");

  // No fox → normal werewolf win
  const stateWolf2 = new GameState();
  stateWolf2.players = [
    { id: "h", name: "H", role: "villager", isAlive: true, isHuman: true },
    { id: "w", name: "W", role: "werewolf", isAlive: true, isHuman: false },
  ];
  stateWolf2.foxAlive = false;
  assert(stateWolf2.checkWinCondition() === "werewolf", "妖狐なし・人狼>=村人 → 人狼勝利");

  // Lover win: only two lovers alive
  const stateLover = new GameState();
  stateLover.players = [
    { id: "l1", name: "L1", role: "villager", isAlive: true,  isHuman: true },
    { id: "l2", name: "L2", role: "villager", isAlive: true,  isHuman: false },
    { id: "w",  name: "W",  role: "werewolf", isAlive: false, isHuman: false },
    { id: "v",  name: "V",  role: "villager", isAlive: false, isHuman: false },
  ];
  stateLover.loversIds = ["l1", "l2"];
  assert(stateLover.checkWinCondition() === "lover", "恋人2人のみ生存 → 恋人勝利");

  // #267: 狂人のみ退場しても狼が生存していれば村勝利にならない
  const stateMadmanOut = new GameState();
  stateMadmanOut.players = [
    { id: "h", name: "H", role: "villager", isAlive: true, isHuman: true },
    { id: "v", name: "V", role: "villager", isAlive: true, isHuman: false },
    { id: "m", name: "M", role: "madman", isAlive: false, isHuman: false },
    { id: "w", name: "W", role: "werewolf", isAlive: true, isHuman: false },
  ];
  assert(stateMadmanOut.checkWinCondition() === null, "狂人のみ退場・狼生存 → 勝敗未決（狼全滅と判定しない）");

  // #264/#265: 騎士・占い師ゼロ編成では護衛成功・占い結果を仮定せず、襲撃だけが進む
  const stateNoKnightSeer = new GameState();
  stateNoKnightSeer.players = [
    { id: "w", name: "W", role: "werewolf", isAlive: true, isHuman: false },
    { id: "v", name: "V", role: "villager", isAlive: true, isHuman: true },
    { id: "v2", name: "V2", role: "villager", isAlive: true, isHuman: false },
    { id: "v3", name: "V3", role: "villager", isAlive: true, isHuman: false },
  ];
  const nightNoKnightSeer = new GameLogic(stateNoKnightSeer, new MockAI()).resolveNight(
    { attack: "v", guard: "v", divine: "w" },
    { attack: "w", guard: "v2", divine: "v3" },
  );
  assert(nightNoKnightSeer.guarded === null &&
    !nightNoKnightSeer.events.some(e => e.type === "guard" || e.type === "guard_success"),
    "騎士ゼロでは護衛・護衛成功を仮定しない");
  assert(nightNoKnightSeer.divineResult === null && nightNoKnightSeer.divineTarget === null &&
    !nightNoKnightSeer.events.some(e => e.type === "divine"),
    "占い師ゼロでは占い結果を待たず生成もしない");
  assert(nightNoKnightSeer.killed.includes("v"), "騎士・占い師ゼロでも襲撃は通常どおり解決する");

  console.log("\n=== ゲームフロー統合テスト ===");

  const stateFlow = new GameState();
  stateFlow.initPlayers("統合テスト", 7);
  const logicFlow = new GameLogic(stateFlow, new MockAI());

  // Vote: everyone votes for player[1]
  const flowAlive = stateFlow.getAlive();
  const flowVoteTarget = flowAlive[1].id;
  const flowVotes = {};
  flowAlive.forEach(p => { flowVotes[p.id] = flowVoteTarget; });
  const executed = logicFlow.tallyVotes(flowVotes);
  assert(executed === flowVoteTarget, "フロー: 投票集計が正しい");

  stateFlow.executedToday = executed;
  logicFlow.handleExecution(executed);
  assert(!stateFlow.getPlayerById(executed)?.isAlive, "フロー: 処刑後に死亡");

  // Night: attack a non-wolf
  const nonWolf = stateFlow.getAlive().find(p => !stateFlow.isWerewolf(p.id));
  if (nonWolf) {
    const nightRes = logicFlow.resolveNight({ attack: nonWolf.id });
    assert(Array.isArray(nightRes.killed), "フロー: 夜アクション結果が配列");
  }

  const winResult = stateFlow.checkWinCondition();
  assert(winResult === null || typeof winResult === "string", "フロー: 勝敗判定が実行できる");

  const knowledge = new GameState();
  knowledge.initPlayers("知識範囲", 7);
  const [wolf, otherWolf, madman, fanatic, villager, seer] = knowledge.players;
  wolf.role = "werewolf";
  otherWolf.role = "bigWolf";
  madman.role = "madman";
  fanatic.role = "fanatic";
  villager.role = "villager";
  seer.role = "seer";
  knowledge.players[6].role = "villager";
  const provider = new OpenRouterAI("fixture", "openai");
  assert(!provider._buildPrompt(madman, knowledge, "投票").includes("人狼仲間:"), "狂人へ狼の正体を渡さない");
  assert(knowledge.getKnownWerewolves(wolf.id).map(p => p.id).join() === otherWolf.id, "狼が知る仲間は襲撃役の仲間に限る");
  assert(knowledge.getKnownWerewolves(fanatic.id).length === 2, "狂信者は狼を把握する");
  const before = provider._buildPrompt(villager, knowledge, "投票");
  [wolf.role, seer.role] = [seer.role, wolf.role];
  assert(provider._buildPrompt(villager, knowledge, "投票") === before, "村人の入力は公開されていない役職変更に影響されない");

  const fetchBefore = global.fetch;
  const timeoutBefore = AbortSignal.timeout;
  let signaled = false;
  try {
    AbortSignal.timeout = () => timeoutBefore(20);
    global.fetch = (_url, { signal } = {}) => new Promise((_resolve, reject) => {
      if (!signal) return setTimeout(() => reject(new Error("timeout signal missing")), 50);
      const watchdog = setTimeout(() => reject(new Error("timeout did not abort")), 100);
      signal.addEventListener("abort", () => {
        clearTimeout(watchdog);
        signaled = true;
        reject(signal.reason);
      }, { once: true });
    });
    const picked = await provider.getVote(madman, [villager], knowledge);
    assert(signaled && picked === villager.id, "無応答APIを中断して合法な代替票を返す");
  } finally {
    global.fetch = fetchBefore;
    AbortSignal.timeout = timeoutBefore;
  }

  await testRoomRules();
  await testOnlineAi();

  console.log("\n=== 夜行動の候補なしテスト ===");
  {
    // 候補が空のときは、能力によらず例外ではなく行動なし（null）を返す。
    // 襲撃・護衛・霊能は従来から null だったが、占い・罠・治療などは
    // 空配列から選ぼうとして TypeError になっていた。
    const realSetTimeoutEmpty = global.setTimeout;
    global.setTimeout = (fn) => realSetTimeoutEmpty(fn, 0);
    try {
      const mockEmpty = new MockAI();
      const emptyState = new GameState();
      emptyState.day = 2;
      let emptyOk = true;
      let missingOk = true;
      for (const [roleId, roleData] of Object.entries(ROLES)) {
        if (!roleData.nightAction) continue;
        const actor = { id: "actor_" + roleId, name: "役職者", role: roleId, isAlive: true };
        emptyState.players = [actor, { id: "other", name: "相手", role: "villager", isAlive: true }];
        try {
          if (await mockEmpty.getNightAction(actor, [], emptyState) !== null) emptyOk = false;
        } catch { emptyOk = false; }
        try {
          if (await mockEmpty.getNightAction(actor, undefined, emptyState) !== null) missingOk = false;
        } catch { missingOk = false; }
      }
      assert(emptyOk, "候補が空なら全ての夜能力で例外なく行動なしになる");
      assert(missingOk, "候補が未指定でも全ての夜能力で例外なく行動なしになる");
      const seerState = new GameState();
      seerState.day = 2;
      const seerActor = { id: "seer_empty", name: "占い師", role: "seer", isAlive: true };
      const seerTarget = { id: "target_empty", name: "対象", role: "villager", isAlive: true };
      seerState.players = [seerActor, seerTarget];
      assert(await mockEmpty.getNightAction(seerActor, [seerTarget], seerState) === "target_empty",
        "候補がある夜行動は従来どおり候補内から選ぶ");
    } finally {
      global.setTimeout = realSetTimeoutEmpty;
    }
  }

  console.log("\n=== 治療候補が全員前夜治療済みのテスト ===");
  {
    // #401: 治療可能な候補が残らない場合は、連続治療で対象を死なせてしまう
    // 除外前の候補から選ばず、行動なし（null）を返す。連続護衛不可の騎士が
    // 前夜の護衛先しか候補にいない場合と同じ扱いにする。
    const realSetTimeoutHeal = global.setTimeout;
    global.setTimeout = (fn) => realSetTimeoutHeal(fn, 0);
    try {
      const mockHeal = new MockAI();
      const healState = new GameState();
      healState.day = 3;
      const doctor401 = { id: "doc401", name: "医師", role: "doctor", isAlive: true };
      const healA = { id: "heal_a", name: "治療甲", role: "villager", isAlive: true };
      const healB = { id: "heal_b", name: "治療乙", role: "villager", isAlive: true };
      healState.players = [doctor401, healA, healB];
      healState.healTargets = { heal_a: 2, heal_b: 2 };
      assert(await mockHeal.getNightAction(doctor401, [healA, healB], healState) === null,
        "#401 治療候補が全員前夜治療済みなら行動なしになる");
      healState.healTargets = { heal_a: 2 };
      let mixedOk = true;
      for (let i = 0; i < 10; i++) {
        if (await mockHeal.getNightAction(doctor401, [healA, healB], healState) !== "heal_b") mixedOk = false;
      }
      assert(mixedOk, "#401 治療可能な候補がいる場合はその中から選ぶ");
      healState.healTargets = {};
      const anyHeal = await mockHeal.getNightAction(doctor401, [healA, healB], healState);
      assert(anyHeal === "heal_a" || anyHeal === "heal_b",
        "#401 前夜の治療記録がなければ従来どおり候補内から選ぶ");
    } finally {
      global.setTimeout = realSetTimeoutHeal;
    }
  }

  console.log("\n=== オンラインAIの候補なし・フォールバックテスト ===");
  {
    // 投票候補が空・未指定なら、オンラインAIはAPIを呼ばず行動なしを返す。
    // 夜行動は候補未指定でも生存者から候補を導出するが、オンライン失敗時の
    // フォールバックへその候補を渡しておらず、夜行動が抜け落ちていた。
    const fbState = new GameState();
    fbState.day = 2;
    fbState.players = [
      { id: "fb_seer", name: "占い師FB", role: "seer", isAlive: true, readings: {} },
      { id: "fb_v", name: "村人FB", role: "villager", isAlive: true },
      { id: "fb_w", name: "人狼FB", role: "werewolf", isAlive: true },
      { id: "fb_h", name: "人間FB", role: "villager", isAlive: true, isHuman: true },
    ];
    const fbAi = new OpenRouterAI("dummy", "groq");
    let fbCalls = 0;
    const realFetchFb = global.fetch;
    try {
      global.fetch = async () => {
        fbCalls++;
        return Response.json({ choices: [{ message: { content: JSON.stringify({ target: "村人FB" }) } }] });
      };
      assert(await fbAi.getVote(fbState.players[0], [], fbState) === null && fbCalls === 0,
        "投票候補が空ならAPIを呼ばず行動なしになる");
      assert(await fbAi.getVote(fbState.players[0], undefined, fbState) === null && fbCalls === 0,
        "投票候補が未指定でもAPIを呼ばず行動なしになる");
      global.fetch = async () => { fbCalls++; throw new Error("network down"); };
      const fbNight = await fbAi.getNightAction(fbState.players[0], undefined, fbState);
      assert(["fb_v", "fb_w", "fb_h"].includes(fbNight),
        "夜行動の候補未指定＋オンライン失敗でも生存者から選ぶ");
      assert(await fbAi.getNightAction(fbState.players[0], [], fbState) === null,
        "夜行動の候補が空なら従来どおり行動なしになる");
    } finally {
      global.fetch = realFetchFb;
    }
  }

  console.log("\n=== オンラインAIの連続治療回避テスト ===");
  {
    // #401 はオフラインAI側の修正で、オンラインAIが前夜治療済みの相手を
    // 返してもそのまま採用され、連続治療で対象が死亡する穴が残っていた。
    // 採用せずオフラインAIに選び直させ、治療可能な候補がなければ行動なし。
    const healState2 = new GameState();
    healState2.day = 3;
    const doctorOn = { id: "doc_on", name: "医師ON", role: "doctor", isAlive: true };
    const healA2 = { id: "heal_a2", name: "治療甲ON", role: "villager", isAlive: true };
    const healB2 = { id: "heal_b2", name: "治療乙ON", role: "villager", isAlive: true };
    healState2.players = [doctorOn, healA2, healB2];
    const aiOn = new OpenRouterAI("dummy", "groq");
    const realFetchOn = global.fetch;
    try {
      healState2.healTargets = { heal_a2: 2 };
      global.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ target: "治療甲ON" }) } }] });
      assert(await aiOn.getNightAction(doctorOn, [healA2, healB2], healState2) === "heal_b2",
        "オンラインAIが前夜治療済みを返したら治療可能な候補へ選び直す");
      healState2.healTargets = { heal_a2: 2, heal_b2: 2 };
      global.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ target: "治療乙ON" }) } }] });
      assert(await aiOn.getNightAction(doctorOn, [healA2, healB2], healState2) === null,
        "オンラインAIが前夜治療済みを返し他に候補がなければ行動なしになる");
      healState2.healTargets = {};
      global.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ target: "治療甲ON" }) } }] });
      assert(await aiOn.getNightAction(doctorOn, [healA2, healB2], healState2) === "heal_a2",
        "前夜の治療記録がなければオンラインAIの選択を従来どおり採用する");
    } finally {
      global.fetch = realFetchOn;
    }
  }

  console.log("\n=== オンラインAIの連続護衛回避テスト ===");
  {
    // #405: #60 はエンジン候補とオフラインAI側の修正で、オンラインAIが
    // 連続護衛不可設定で前夜の護衛先を返してもそのまま採用され、
    // エンジンが護衛を無効化して騎士の夜行動が無駄になる穴が残っていた。
    // 採用せずオフラインAIに選び直させ、護衛可能な候補がなければ行動なし。
    const guardState = new GameState();
    guardState.day = 3;
    const knightOn = { id: "knight_on", name: "騎士ON", role: "knight", isAlive: true };
    const guardA = { id: "guard_a_on", name: "護衛甲ON", role: "villager", isAlive: true };
    const guardB = { id: "guard_b_on", name: "護衛乙ON", role: "villager", isAlive: true };
    guardState.players = [knightOn, guardA, guardB];
    guardState.lastGuardTarget = "guard_a_on";
    const aiGuard = new OpenRouterAI("dummy", "groq");
    const realFetchGuard = global.fetch;
    try {
      global.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ target: "護衛甲ON" }) } }] });
      assert(await aiGuard.getNightAction(knightOn, [guardA, guardB], guardState) === "guard_b_on",
        "オンラインAIが前夜の護衛先を返したら護衛可能な候補へ選び直す");
      assert(await aiGuard.getNightAction(knightOn, [guardA], guardState) === null,
        "オンラインAIが前夜の護衛先を返し他に候補がなければ行動なしになる");
      guardState.lastGuardTarget = null;
      assert(await aiGuard.getNightAction(knightOn, [guardA, guardB], guardState) === "guard_a_on",
        "前夜の護衛記録がなければオンラインAIの選択を従来どおり採用する");
      const guardAllowedState = new GameState({ allowConsecutiveGuard: true });
      guardAllowedState.day = 3;
      guardAllowedState.players = [knightOn, guardA, guardB];
      guardAllowedState.lastGuardTarget = "guard_a_on";
      assert(await aiGuard.getNightAction(knightOn, [guardA, guardB], guardAllowedState) === "guard_a_on",
        "連続護衛を許可する設定では前夜の護衛先も従来どおり採用する");
    } finally {
      global.fetch = realFetchGuard;
    }
  }

  console.log("\n=== オンラインAIの仲間襲撃回避テスト ===");
  {
    // #407: エンジン候補とオフラインAIは襲撃で人狼仲間を除外済みだが、
    // オンラインAIが仲間を返してもそのまま採用され、エンジンが襲撃を
    // 取り除いてその夜の襲撃が無駄になる穴が残っていた。
    // 採用せずオフラインAIに選び直させ、襲撃可能な候補がなければ行動なし。
    const attackState = new GameState();
    attackState.day = 2;
    const wolfOn = { id: "wolf_on", name: "狼甲ON", role: "werewolf", isAlive: true };
    const allyOn = { id: "ally_on", name: "狼乙ON", role: "werewolf", isAlive: true };
    const villagerOn = { id: "villager_on", name: "村人ON", role: "villager", isAlive: true };
    attackState.players = [wolfOn, allyOn, villagerOn];
    const aiAttack = new OpenRouterAI("dummy", "groq");
    const realFetchAttack = global.fetch;
    try {
      global.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ target: "狼乙ON" }) } }] });
      assert(await aiAttack.getNightAction(wolfOn, [allyOn, villagerOn], attackState) === "villager_on",
        "オンラインAIが人狼仲間を返したら襲撃可能な候補へ選び直す");
      assert(await aiAttack.getNightAction(wolfOn, [allyOn], attackState) === null,
        "オンラインAIが人狼仲間を返し他に候補がなければ行動なしになる");
      global.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ target: "村人ON" }) } }] });
      assert(await aiAttack.getNightAction(wolfOn, [allyOn, villagerOn], attackState) === "villager_on",
        "オンラインAIが仲間でない相手を返したら従来どおり採用する");
    } finally {
      global.fetch = realFetchAttack;
    }
  }

  console.log("\n=== オンラインAIの使用済み祝福回避テスト ===");
  {
    // #409: エンジン候補とオフラインAIは祝福の使用済み（priestUsed）を
    // 除外済みだが、オンラインAIが使用済みでも対象を返してそのまま
    // 採用され、一度だけの能力が「行動あり」になる穴が残っていた。
    // 採用せずオフラインAIに切り替え、使用済みなら行動なしにする。
    const blessState = new GameState();
    blessState.day = 2;
    const priestOn = { id: "priest_on", name: "聖職者ON", role: "priest", isAlive: true };
    const blessA = { id: "bless_a_on", name: "祝福甲ON", role: "villager", isAlive: true };
    const blessB = { id: "bless_b_on", name: "祝福乙ON", role: "villager", isAlive: true };
    blessState.players = [priestOn, blessA, blessB];
    blessState.priestUsed = true;
    const aiBless = new OpenRouterAI("dummy", "groq");
    const realFetchBless = global.fetch;
    try {
      global.fetch = async () => Response.json({ choices: [{ message: { content: JSON.stringify({ target: "祝福甲ON" }) } }] });
      assert(await aiBless.getNightAction(priestOn, [blessA, blessB], blessState) === null,
        "オンラインAIが対象を返しても祝福が使用済みなら行動なしになる");
      assert(await aiBless.getNightAction(priestOn, undefined, blessState) === null,
        "候補未指定でも祝福が使用済みなら行動なしになる");
      blessState.priestUsed = false;
      assert(await aiBless.getNightAction(priestOn, [blessA, blessB], blessState) === "bless_a_on",
        "祝福が未使用ならオンラインAIの選択を従来どおり採用する");
    } finally {
      global.fetch = realFetchBless;
    }
  }

  console.log("\n=== 治療・祝福・告知テスト ===");

  const mkState = () => {
    const s = new GameState();
    s.players = [
      { id: "w", name: "W", role: "werewolf", isAlive: true, isHuman: false },
      { id: "v", name: "V", role: "villager", isAlive: true, isHuman: true },
      { id: "d", name: "D", role: "doctor", isAlive: true, isHuman: false },
      { id: "p", name: "P", role: "priest", isAlive: true, isHuman: false },
      { id: "n", name: "N", role: "noble", isAlive: true, isHuman: false },
      { id: "s", name: "S", role: "slave", isAlive: true, isHuman: false },
      { id: "c", name: "C", role: "nekomata", isAlive: true, isHuman: false },
    ];
    s.day = 2;
    return s;
  };

  // Heal blocks attack
  const sHeal = mkState();
  const rHeal = new GameLogic(sHeal, new MockAI()).resolveNight({ heal: "v", attack: "v" });
  assert(sHeal.getPlayerById("v").isAlive && rHeal.killed.length === 0, "治療対象への襲撃は失敗する");

  // Bless blocks attack and is consumed once
  const sBless = mkState();
  const logicBless = new GameLogic(sBless, new MockAI());
  const rBless = logicBless.resolveNight({ bless: "v", attack: "v" });
  assert(sBless.getPlayerById("v").isAlive && rBless.killed.length === 0, "祝福対象への襲撃は失敗する");
  assert(sBless.priestUsed === true, "祝福は一度だけ消費される");
  sBless.day = 3;
  const rBless2 = logicBless.resolveNight({ bless: "v", attack: "v" });
  assert(!sBless.getPlayerById("v").isAlive && rBless2.killed.includes("v"), "2回目の祝福は効かず襲撃成功");

  // Consecutive heal death is announced via killed
  const sOver = mkState();
  sOver.healTargets = { v: 1 };
  const rOver = new GameLogic(sOver, new MockAI()).resolveNight({ heal: "v" });
  assert(!sOver.getPlayerById("v").isAlive && rOver.killed.includes("v"), "連続治療の死亡が killed に含まれる");

  // Slave substitute death is announced via killed
  const sSlave = mkState();
  const rSlave = new GameLogic(sSlave, new MockAI()).resolveNight({ attack: "n" });
  assert(sSlave.getPlayerById("n").isAlive && !sSlave.getPlayerById("s").isAlive && rSlave.killed.includes("s"), "奴隷の身代わり死が killed に含まれる");

  // Nekomata retaliation death is announced via killed
  const sCat = mkState();
  const rCat = new GameLogic(sCat, new MockAI()).resolveNight({ attack: "c" });
  assert(rCat.killed.includes("c") && rCat.killed.includes("w"), "猫又の反撃死が killed に含まれる");

  console.log("\n=== 名探偵・聖騎士テスト ===");

  const mkInfoState = () => {
    const s = new GameState();
    s.players = [
      { id: "w", name: "W", role: "werewolf", isAlive: true, isHuman: false },
      { id: "v", name: "V", role: "villager", isAlive: true, isHuman: true },
      { id: "det", name: "DET", role: "detective", isAlive: true, isHuman: false },
      { id: "pal", name: "PAL", role: "paladin", isAlive: true, isHuman: false },
      { id: "fox", name: "FOX", role: "fox", isAlive: true, isHuman: false },
    ];
    s.day = 2;
    return s;
  };

  // Detective learns the exact role
  const sDet = mkInfoState();
  const rDet = new GameLogic(sDet, new MockAI()).resolveNight({ investigate: "w" });
  assert(rDet.investigateTarget === "w" && rDet.investigateResult === "werewolf", "名探偵は対象の正確な役職を知る");

  // Paladin learns werewolf-team membership (fox is not werewolf team)
  const sPal = mkInfoState();
  const rPal = new GameLogic(sPal, new MockAI()).resolveNight({ paladinCheck: "w" });
  assert(rPal.paladinTarget === "w" && rPal.paladinResult === "werewolf", "聖騎士は人狼陣営を判定できる");
  const sPal2 = mkInfoState();
  const rPal2 = new GameLogic(sPal2, new MockAI()).resolveNight({ paladinCheck: "fox" });
  assert(rPal2.paladinResult === "village", "聖騎士判定で妖狐は人狼陣営ではない");

  // AI night actions are generated for both roles
  const sAi = mkInfoState();
  const logicAi = new GameLogic(sAi, new MockAI());
  const detTarget = await logicAi.getAiNightAction(sAi.getPlayerById("det"));
  const palTarget = await logicAi.getAiNightAction(sAi.getPlayerById("pal"));
  assert(detTarget !== null && detTarget !== "det", "AI名探偵の夜行動が生成される");
  assert(palTarget !== null && palTarget !== "pal", "AI聖騎士の夜行動が生成される");

  // Fox / flee / poison deaths are announced via killed
  const mkLate = () => {
    const s = new GameState();
    s.players = [["w", "werewolf"], ["f", "fox"], ["u", "fugitive"], ["v", "villager"]]
      .map(([id, role]) => ({ id, name: id, role, isAlive: true, isHuman: false }));
    s.day = 2;
    return s;
  };
  for (const [label, actions, dead] of [
    ["占いによる妖狐の死亡", { divine: "f" }, "f"],
    ["逃亡失敗の死亡", { flee: "w" }, "u"],
    ["魔女の毒による死亡", { witchPoison: "v" }, "v"],
  ]) {
    const r = new GameLogic(mkLate(), new MockAI()).resolveNight(actions);
    assert(r.killed.length === 1 && r.killed[0] === dead, label + "が killed に含まれる");
  }

  // 連鎖死も告知に含める
  const bond = mkLate();
  bond.players.push({ id: "i", name: "i", role: "immoralist", isAlive: true, isHuman: false });
  const bondResult = new GameLogic(bond, new MockAI()).resolveNight({ divine: "f" });
  assert(bondResult.killed.join() === "f,i", "妖狐を追う背徳者の死亡が killed に含まれる");
  const pair = mkLate();
  pair.loversIds = ["v", "u"];
  const pairResult = new GameLogic(pair, new MockAI()).resolveNight({ attack: "v" });
  assert(pairResult.killed.join() === "v,u", "襲撃された恋人の後追いが killed に含まれる");


  // P0夜行動の合法性・視点分離の回帰テスト（issue #54/#57/#58/#59/#60/#61/#63/#64/#67/#68/#69/#71/#72/#73/#74）
  console.log("\n=== P0夜行動・視点分離テスト ===");
  const mkP0 = () => {
    const s = new GameState();
    s.players = [
      { id: "w", name: "狼", role: "werewolf", isAlive: true, isHuman: false },
      { id: "seer", name: "占", role: "seer", isAlive: true, isHuman: false },
      { id: "med", name: "霊", role: "medium", isAlive: true, isHuman: false },
      { id: "k", name: "狩", role: "knight", isAlive: true, isHuman: false },
      { id: "p", name: "聖", role: "priest", isAlive: true, isHuman: false },
      { id: "v", name: "村", role: "villager", isAlive: true, isHuman: true },
      { id: "dead", name: "故", role: "villager", isAlive: false, isHuman: false },
    ];
    s.day = 2;
    return s;
  };

  // #54 死亡者を襲撃しても確定時に生存を再確認して無効になる
  const s54 = mkP0();
  const r54 = new GameLogic(s54, new MockAI()).resolveNight({ attack: "dead" }, { attack: "w" });
  assert(r54.killed.length === 0 && !r54.events.some(e => e.type === "killed"),
    "死亡者への襲撃は無効になる");

  // #58 自己指定不可能力では自身が候補から外れ、提出されても拒否される
  const s58 = mkP0();
  const logic58 = new GameLogic(s58, new MockAI());
  assert(!logic58.getNightTargets("seer").some(p => p.id === "seer"), "占い候補に自分は含まれない");
  const r58 = logic58.resolveNight({ divine: "seer" }, { divine: "seer" });
  assert(r58.divineTarget === null, "自分への占いは拒否される");

  // #59 一度限りの祝福は使用後に候補が閉じる
  const s59 = mkP0();
  const logic59 = new GameLogic(s59, new MockAI());
  logic59.resolveNight({ bless: "v" }, { bless: "p" });
  assert(logic59.getNightTargets("p").length === 0, "祝福使用後は夜行動候補が閉じる");

  // #60 連続護衛不可設定では前夜の護衛先が候補から外れる
  const s60 = mkP0();
  s60.lastGuardTarget = "v";
  assert(!new GameLogic(s60, new MockAI()).getNightTargets("k").some(p => p.id === "v"),
    "連続不可設定では前夜護衛先を選べない");

  // #61 能力のない村人は夜行動に参加せず、提出されても拒否される
  const s61 = mkP0();
  const logic61 = new GameLogic(s61, new MockAI());
  assert(logic61.getNightTargets("v").length === 0, "村人に夜行動候補は出ない");
  const r61 = logic61.resolveNight({ divine: "w" }, { divine: "v" });
  assert(r61.divineTarget === null, "能力のない者の夜行動提出は拒否される");

  // #63 複数対象で同一人物を二重指定しても一度だけ適用される
  const s63 = mkP0();
  const r63 = new GameLogic(s63, new MockAI()).resolveNight({ attack: ["v", "v"] }, { attack: "w" });
  assert(r63.killed.join() === "v" && r63.events.filter(e => e.type === "killed").length === 1,
    "襲撃対象の重複指定は一度だけ適用される");

  // #64 死亡確定後の能力提出は拒否される
  const s64 = mkP0();
  s64.getPlayerById("seer").isAlive = false;
  const logic64 = new GameLogic(s64, new MockAI());
  assert(logic64.getNightTargets("seer").length === 0, "死亡者に夜行動候補は出ない");
  const r64 = logic64.resolveNight({ divine: "w" }, { divine: "seer" });
  assert(r64.divineTarget === null, "死亡者の能力提出は拒否される");

  // #57 AI投票が失敗しても合法候補へ一票が確定する（代替AI）
  const s57 = mkP0();
  const targets57 = new GameLogic(s57, new MockAI()).getVoteTargets("v");
  const fallbackVote = await new MockAI().getVote(s57.getPlayerById("v"), targets57, s57);
  assert(targets57.some(p => p.id === fallbackVote), "代替投票は合法候補の中から選ばれる");

  // #67/#69/#71 村人の入力に真役職・狼チャット・死者チャットが入らない
  const s67 = mkP0();
  s67.phase = "night";
  s67.recordStatement({ type: "statement", sender: "w", content: "狼だけの秘密" });
  s67.phase = "day";
  s67.recordStatement({ type: "statement", sender: "dead", content: "死者だけの秘密" });
  s67.addLog("内部", "内部だけの事実", null);
  const prompt67 = new OpenRouterAI("fixture", "openai")
    ._buildPrompt(s67.getPlayerById("v"), s67, "投票");
  assert(!prompt67.includes("狼だけの秘密") && !prompt67.includes("死者だけの秘密") &&
    !prompt67.includes("内部だけの事実"), "夜・死者・内部の記録は村人の入力に入らない");
  assert(!prompt67.includes("人狼仲間:"), "村人の入力に狼の仲間一覧は入らない");

  // #68 霊能には未公開の占い結果を渡さず、#72 占い師に霊能結果を渡さない
  const s68 = mkP0();
  s68.getPlayerById("med").readings = {
    w: { type: "divine", target: "w", day: 1, result: "werewolf" },
    dead: { type: "medium", target: "dead", day: 1, result: "village" },
  };
  s68.getPlayerById("seer").readings = {
    w: { type: "divine", target: "w", day: 1, result: "werewolf" },
    dead: { type: "medium", target: "dead", day: 1, result: "village" },
  };
  const provider68 = new OpenRouterAI("fixture", "openai");
  const promptMed = provider68._buildPrompt(s68.getPlayerById("med"), s68, "投票");
  const promptSeer = provider68._buildPrompt(s68.getPlayerById("seer"), s68, "投票");
  assert(promptMed.includes("霊能結果:") && !promptMed.includes("占い結果:"),
    "霊能の入力には霊能結果だけが入る");
  assert(promptSeer.includes("占い結果:") && !promptSeer.includes("霊能結果:"),
    "占い師の入力には占い結果だけが入る");

  // #74 他AIの夜行動候補は入力の候補欄に入らない（自分の候補だけ）
  const s74 = mkP0();
  const fetch74 = global.fetch;
  let sentPrompt74 = "";
  try {
    global.fetch = async (_url, options) => {
      sentPrompt74 = JSON.parse(options.body).messages[0].content;
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"target":"村"}' } }] }) };
    };
    const picked74 = await new OpenRouterAI("fixture", "openai")
      .getNightAction(s74.getPlayerById("seer"), [s74.getPlayerById("v")], s74);
    const candidateLine = sentPrompt74.split("\n").find(line => line.includes("候補:")) || "";
    assert(picked74 === "v" && candidateLine.includes("村") && !candidateLine.includes("狩"),
      "夜行動の候補欄には自分の候補だけが入る");
  } finally {
    global.fetch = fetch74;
  }

  // #261: 5人村の少数候補でも空行動を起こさない
  const state5 = new GameState();
  state5.initPlayers("五人目", 5);
  const logic5 = new GameLogic(state5, new MockAI());
  assert(state5.players.length === 5 &&
    state5.players.filter(p => p.role === "seer").length === 1 &&
    state5.players.filter(p => p.role === "werewolf").length === 2,
    "5人村: 村人2・占い師1・人狼2の編成で始まる");
  assert(state5.players.every(p => logic5.getVoteTargets(p.id).length === 4),
    "5人村: 全員が自分以外の4人へ投票できる（空候補なし）");
  const seer5 = state5.players.find(p => p.role === "seer");
  const wolf5 = state5.players.find(p => p.role === "werewolf");
  assert(logic5.getNightTargets(seer5.id).length === 4 &&
    logic5.getNightTargets(wolf5.id).length === 3,
    "5人村: 占い師・人狼の夜候補が空にならない");
  const seerAction5 = await logic5.getAiNightAction(seer5);
  const wolfAction5 = await logic5.getAiNightAction(wolf5);
  assert(logic5.getNightTargets(seer5.id).some(p => p.id === seerAction5) &&
    logic5.getNightTargets(wolf5.id).some(p => p.id === wolfAction5),
    "5人村: AIの夜行動が候補内の実対象を返す（空行動なし）");
  const ballot5 = {};
  for (const p of state5.players) {
    ballot5[p.id] = p.id === state5.players[0].id ? state5.players[1].id : state5.players[0].id;
  }
  assert(logic5.resolveVote(ballot5).executedId === state5.players[0].id,
    "5人村: 全員の投票で処刑対象が決まる");

  // #263: 占い師複数の合法編成で片方を自動除外しない
  const state2Seer = new GameState();
  state2Seer.players = [
    { id: "s1", name: "占1", role: "seer", isAlive: true, isHuman: true },
    { id: "s2", name: "占2", role: "seer", isAlive: true, isHuman: false },
    { id: "w", name: "狼", role: "werewolf", isAlive: true, isHuman: false },
    { id: "v", name: "村", role: "villager", isAlive: true, isHuman: false },
    { id: "v2", name: "村2", role: "villager", isAlive: true, isHuman: false },
  ];
  const logic2Seer = new GameLogic(state2Seer, new MockAI());
  assert(logic2Seer.getNightTargets("s1").some(p => p.id === "s2") &&
    logic2Seer.getNightTargets("s2").some(p => p.id === "s1"),
    "占い師複数: 両占い師とも夜候補を持ち互いも候補に含まれる");
  assert(logic2Seer.getVoteTargets("v").filter(p => p.role === "seer").length === 2,
    "占い師複数: 投票候補から片方の占い師が自動除外されない");
  const night2Seer = logic2Seer.resolveNight(
    { divine: ["w", "v"] },
    { divine: ["s1", "s2"] },
  );
  assert(night2Seer.divineResults.length === 2 &&
    night2Seer.events.filter(e => e.type === "divine").length === 2 &&
    state2Seer.divinedPlayers.w === "werewolf" &&
    state2Seer.divinedPlayers.v === "village",
    "占い師複数: 両方の占いが解決され結果が記録される");
  assert(night2Seer.divineTarget === "w" && night2Seer.divineResult === "werewolf",
    "占い師複数: 単一占い用の divineTarget/divineResult は先頭結果を指す");
  const stateBadSeer = new GameState();
  stateBadSeer.players = state2Seer.players.map(p => ({ ...p, isAlive: true }));
  const nightBadSeer = new GameLogic(stateBadSeer, new MockAI()).resolveNight(
    { divine: ["w", "v"] },
    { divine: ["s1", "v"] },
  );
  assert(nightBadSeer.divineResults.length === 1 && nightBadSeer.divineTarget === "w",
    "占い師複数: 占い師でない実行者の占いだけが除外され正規の占いは残る");

  // AIプレイヤー選出: sort の比較関数を乱数にすると先頭付近が選ばれやすく偏るため、
  // 固定シードで各 AI の選出回数が期待値±25%以内に収まることを確認する
  {
    let seed = 12345;
    const originalRandom = Math.random;
    Math.random = () => {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    try {
      const counts = {};
      const trials = 3000;
      for (let i = 0; i < trials; i++) {
        const s = new GameState();
        s.initPlayers("P", 7, { villager: 4, werewolf: 2, seer: 1 });
        for (const player of s.players) {
          if (!player.isHuman) counts[player.id] = (counts[player.id] || 0) + 1;
        }
      }
      const expected = trials * 6 / AI_PLAYERS.length;
      const biased = AI_PLAYERS.filter(ai => Math.abs((counts[ai.id] || 0) - expected) > expected * 0.25);
      assert(biased.length === 0,
        `AI選出が均等（期待値${expected.toFixed(0)}回±25%、偏り: ${biased.map(ai => `${ai.id}=${counts[ai.id] || 0}`).join(",") || "なし"}）`);
      const s = new GameState();
      s.initPlayers("P", 7, { villager: 4, werewolf: 2, seer: 1 });
      assert(new Set(s.players.map(player => player.id)).size === 7,
        "AI選出で同じプレイヤーが重複しない");
    } finally {
      Math.random = originalRandom;
    }
  }

  // #331: 最終日に観測情報の順序を入れ替えても判断が変わらないことを測る。
  // 本人の調査記録の登録順、投票候補の並び、公開ログの順序を入れ替えた
  // 固定入力で、オンラインAIへ渡す調査結果の提示とオフラインAIの投票先が
  // 同じになることを確認する（提示順は調査した夜の順にそろえる）。
  {
    const readings331 = {
      white331: { type: "divine", target: "white331", result: "village", day: 1 },
      wolf331: { type: "divine", target: "wolf331", result: "werewolf", day: 2 },
      gray331: { type: "divine", target: "gray331", result: "village", day: 3 },
    };
    const mkFinalDay = (order) => {
      const s = new GameState();
      s.day = 4;
      s.players = [
        { id: "seer331", name: "占い手331", role: "seer", isAlive: true,
          readings: Object.fromEntries(order.map(id => [id, readings331[id]])) },
        { id: "white331", name: "白331", role: "villager", isAlive: true },
        { id: "wolf331", name: "狼331", role: "werewolf", isAlive: true },
        { id: "gray331", name: "灰331", role: "villager", isAlive: true },
      ];
      return s;
    };
    const orders331 = [
      ["white331", "wolf331", "gray331"],
      ["gray331", "wolf331", "white331"],
      ["wolf331", "gray331", "white331"],
    ];
    const provider331 = new OpenRouterAI("fixture", "openai");
    const reportLines = orders331.map(order => {
      const s = mkFinalDay(order);
      return provider331._buildPrompt(s.players[0], s, "投票")
        .split("\n").find(line => line.startsWith("占い結果:"));
    });
    assert(reportLines.every(line => line === reportLines[0]) &&
      reportLines[0].indexOf("1日目の夜") < reportLines[0].indexOf("2日目の夜") &&
      reportLines[0].indexOf("2日目の夜") < reportLines[0].indexOf("3日目の夜"),
      "#331 調査記録の登録順を入れ替えても提示は夜の順で同じになる");

    const mock331 = new MockAI();
    let voteStable = true;
    for (const order of orders331) {
      const s = mkFinalDay(order);
      const targets = s.players.slice(1);
      const permutations = [
        targets, [targets[2], targets[1], targets[0]],
        [targets[1], targets[2], targets[0]], [targets[2], targets[0], targets[1]],
      ];
      for (const perm of permutations) {
        voteStable &&= await mock331.getVote(s.players[0], perm, s) === "wolf331";
      }
    }
    assert(voteStable, "#331 最終日に候補と記録の順序を入れ替えても黒判定へ投票する");

    // 公開ログの順序を入れ替えても、対抗のない公開黒報告への投票は変わらない
    const mkLogState = (swap) => {
      const s = new GameState();
      s.day = 4;
      s.players = [
        { id: "voter331", name: "投票者331", role: "villager", isAlive: true },
        { id: "seer331b", name: "占い乙331", role: "seer", isAlive: true },
        { id: "wolf331b", name: "狼乙331", role: "werewolf", isAlive: true },
        { id: "gray331b", name: "灰乙331", role: "villager", isAlive: true },
      ];
      const statements = [
        { type: "statement", sender: "seer331b",
          content: "【占い師CO】狼乙331さんは【人狼】でした！" },
        { type: "statement", sender: "gray331b", content: "最終日ですね。慎重にいきましょう。" },
      ];
      for (const st of swap ? [...statements].reverse() : statements) s.recordStatement(st);
      return s;
    };
    let logStable = true;
    for (const swap of [false, true]) {
      const s = mkLogState(swap);
      logStable &&= await mock331.getVote(s.players[0], s.players.slice(1), s) === "wolf331b";
    }
    assert(logStable, "#331 公開ログの順序を入れ替えても公開黒報告への投票は変わらない");
  }

  // #232: オフラインAIのテンプレートに未置換の変数を残さない。
  // 全役職×日数×調査記録の組み合わせと、名前自体が変数表記のような場合を確認する。
  {
    const realSetTimeout232 = global.setTimeout;
    global.setTimeout = (fn) => realSetTimeout232(fn, 0);
    try {
      const mock232 = new MockAI();
      const placeholder232 = /\{(target|result|visitors)\}/;
      const readingVariants232 = [
        null,
        { type: "divine", result: "werewolf" },
        { type: "medium", result: "werewolf" },
        { type: "sageDiv", result: "werewolf" },
        { type: "investigate", result: "seer" },
        { type: "paladinCheck", result: "werewolf" },
        { type: "housekeep", visitors: ["b232", "c232"] },
        { type: "housekeep", visitors: [] },
      ];
      let unreplaced232 = 0;
      let checked232 = 0;
      for (const role of Object.keys(ROLES)) {
        for (const day of [1, 2, 3]) {
          for (const variant of readingVariants232) {
            for (let i = 0; i < 4; i++) {
              const s = new GameState();
              s.day = day;
              const speaker = { id: "a232", name: "話者232", role, isAlive: true, style: "analytical", readings: {} };
              if (variant && day > 1) {
                speaker.readings = { b232: { ...variant, target: "b232", day: day - 1 } };
              }
              s.players = [speaker,
                { id: "b232", name: "対象232", role: "villager", isAlive: true },
                { id: "c232", name: "第三232", role: "werewolf", isAlive: true },
                { id: "human", name: "人間232", role: "villager", isAlive: true, isHuman: true }];
              const text = await mock232.getStatement(speaker, s);
              checked232++;
              if (placeholder232.test(text) || text.includes("undefined")) unreplaced232++;
            }
          }
        }
      }
      assert(unreplaced232 === 0,
        `#232 全役職の発言 ${checked232} 件に未置換の変数や undefined が残らない`);

      // 名前自体が {target} のような変数表記でも、未置換の変数として残さない
      const mkNamed232 = (role, targetName, reading) => {
        const s = new GameState();
        s.day = 3;
        const speaker = { id: "a232", name: "話者232", role, isAlive: true, style: "analytical",
          readings: reading ? { b232: { ...reading, target: "b232", day: 2 } } : {} };
        s.players = [speaker,
          { id: "b232", name: targetName, role: "villager", isAlive: true },
          { id: "c232", name: "{visitors}", role: "werewolf", isAlive: true }];
        return [s, speaker];
      };
      let namedOk232 = true;
      let namedShown232 = false;
      for (let i = 0; i < 30; i++) {
        const [s, speaker] = mkNamed232("villager", "{target}", null);
        const text = await mock232.getStatement(speaker, s);
        if (placeholder232.test(text)) namedOk232 = false;
        if (text.includes("｛target｝さん")) namedShown232 = true;
      }
      assert(namedOk232 && namedShown232,
        "#232 対象の名前が変数表記でも未置換に見えず名前として表示される");

      const [seerState232, seer232] = mkNamed232("seer", "{result}",
        { type: "divine", result: "werewolf" });
      const seerText232 = await mock232.getStatement(seer232, seerState232);
      assert(!placeholder232.test(seerText232) && seerText232.includes("【人狼】"),
        "#232 占い対象の名前が {result} でも結果が置換される");

      const [keeperState232, keeper232] = mkNamed232("housekeeper", "対象232",
        { type: "housekeep", visitors: ["c232"] });
      const keeperText232 = await mock232.getStatement(keeper232, keeperState232);
      assert(!placeholder232.test(keeperText232) && keeperText232.includes("｛visitors｝さん"),
        "#232 訪問者の名前が {visitors} でも未置換に見えない");

      // 反応では人間の名前を変数表記と誤認せず、引用文も書き換えない
      const reactionState232 = new GameState();
      reactionState232.day = 3;
      const reactor232 = { id: "a232", name: "話者232", role: "villager", isAlive: true, style: "analytical" };
      reactionState232.players = [reactor232,
        { id: "human", name: "{target}", role: "villager", isAlive: true, isHuman: true },
        { id: "c232", name: "第三232", role: "werewolf", isAlive: true }];
      let reactionNameOk232 = true;
      let reactionNameShown232 = false;
      for (let i = 0; i < 40; i++) {
        const text = await mock232.getReaction(reactor232, "今日は慎重にいきましょう", reactionState232);
        if (placeholder232.test(text)) reactionNameOk232 = false;
        if (text.includes("｛target｝さん")) reactionNameShown232 = true;
      }
      reactionNameOk232 &&= reactionNameShown232;
      assert(reactionNameOk232,
        "#232 反応で人間の名前が変数表記でも名前として表示される");

      reactionState232.players[1].name = "人間232";
      let quoteOk232 = true;
      let quoted232 = 0;
      for (let i = 0; i < 80; i++) {
        const text = await mock232.getReaction(reactor232, "{target}が怪しいと思う", reactionState232);
        if (text.includes("「")) {
          quoted232++;
          if (!text.includes("「{target}が怪しいと思う」")) quoteOk232 = false;
        }
      }
      assert(quoted232 > 0 && quoteOk232,
        "#232 反応の引用文中の変数表記を書き換えない");
    } finally {
      global.setTimeout = realSetTimeout232;
    }
  }

  // 結果
  console.log(`\n=== 結果: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(e => { console.error(e); process.exit(1); });
