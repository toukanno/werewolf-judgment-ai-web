# 設計メモ（2027年1月時点）

対象: werewolf-judgment-ai-web
根拠: 2026-12-27時点の main（a2f2941「名探偵・聖騎士の夜行動を配線する (#356)」）の実コード、open issue / PR の確認に基づく。推測は「推測」と明記する。

## 概要

プレイヤー1人と複数のAIが同じ村に入り、昼の議論・投票・夜の能力行使を繰り返すブラウザ完結型の人狼ゲーム。公開先は Vercel（https://werewolf-judgment-ai-web.vercel.app）。121役職、5〜20人村、AIプロバイダ4種（Groq / OpenRouter / OpenAI / Anthropic）対応で、APIキーなしでも MockAI で遊べる（README）。

## 構成

| レイヤー | 実装 | 役割 |
|---|---|---|
| 画面 | React 19 + TypeScript + Vite（`src/App.tsx`、`src/components/`） | title / lobby / game / result / guide の画面遷移。GameScreen が最大（約500行）で昼・投票・夜を担う |
| 状態管理 | `src/hooks/useGameState.ts`（useReducer） | ゲーム状態と画面の接続 |
| AI連携 | `src/hooks/useAI.ts`、`src/ai/openrouter.js`、`src/ai/mock.js` | AIの発言・投票・夜行動のオーケストレーション。プロバイダ切替と MockAI フォールバック |
| ゲームロジック | `src/game/state.js`（約460行）、`src/game/logic.js`（約500行）、`src/game/rules.js` | プレイヤー・フェーズ・永続化、投票・夜解決・役職相互作用 |
| データ | `src/data/roles.js`（121役職とプリセット）、`src/data/players.js`（AIプレイヤープロフィール） | 静的定義 |
| 型 | `src/types/index.ts`、`src/game/rules.d.ts`、`src/global.d.ts` | TS側の型。JSモジュールは宣言ファイルで橋渡し |
| テスト | `test/game-test.cjs`（`npm test`）、`test/image-prompt-builder-test.js` | ヘッドレステスト。PR #357 時点で75件合格と報告あり |
| CI | `.github/workflows/ci.yml` | push / PR で `npm ci` → `npm test` → `npm run build`（`tsc -b && vite build`） |

特徴は「UIと型はTypeScript、ゲームロジックとAIクライアントはJavaScript」という混成。ロジックを Node から直接テストできる代わりに、型の恩恵は境界（`global.d.ts` 等）で止まる。

## データ

- サーバー側DBなし。ゲーム途中保存は `localStorage`（`src/game/state.js` の SAVE_KEY）。
- 役職・編成・AIプレイヤーはコード内静的データ。外部マスタ取得はない。
- APIキーはロビー画面で入力する方式（README）。保存方法の詳細は未確認のため、ここでは断定しない。

## 外部連携

- AI API 4プロバイダへブラウザから直接 `fetch`（`src/ai/openrouter.js`）。エラー時は MockAI にフォールバックする設計（README）。
- デプロイは Vercel。PRごとにプレビューとステータスが付く。
- GitHub Actions: CI のほか `ci-failure-issue.yml`、`labeler.yml`、`perf-log.yml` がある。

## CI現状（2026-12-27監査）

- テスト: あり（`npm test`、条件付き実行だが `test/` が存在するため実質常時実行）
- 型チェック: あり（build 内の `tsc -b`）
- ビルド: あり（`vite build`）
- lint: **なし**。ESLint 設定も lint スクリプトもない。これが唯一の欠落。
- ブランチ保護で必須チェックになっているかは、利用可能な読み取り手段では未確認。
- 注意: CI変更の open PR #349（`codex/ci-optimization-20261226`、ci.yml と perf-log.yml を変更）が残っている。main 側にも concurrency 設定が既に入っている（adc86b7）ため、#349 が現行 main に対して必要かどうかは要確認。競合を避けるため、lint 追加は #349 の扱いを決めてから行う。

## 既知の弱点

1. **open issue が303件**（2026-12-27確認）。大半は P2 の検証観点（難易度と一貫性、回帰検証、勝敗評価、根拠表示など）で、優先順位付けと棚卸しが追いついていない。
2. **夜行動の未配線が残る**。名探偵・聖騎士は #356 で配線済みだが、魔女・家政婦は設計判断待ち（既存記録）。open PR #357 は朝の死亡告知漏れ（妖狐の占い死、逃亡失敗、魔女の毒）の修正で、CI・Vercel とも成功、mergeable は clean。
3. **lint がない**ため、未使用変数や React Hooks の依存漏れのような静的検出が効かない（推測: 混成JS/TS構成では特に効きやすい）。
4. **型境界が弱い**。`logic.js` / `state.js` は型なしで、役職追加時の相互作用漏れはテストでしか捕まらない。
5. **AI品質の評価指標がない**。勝率・発言妥当性・コスト・遅延の計測は issue 化されているが未実装（半年プラン4月分）。
6. 依存更新の open PR（vite 8、plugin-react 6、react-dom）が滞留している。メジャー更新はまとめて検証が必要。

## 次に直す順序（提案）

1. PR #357 をマージし、告知漏れを閉じる（CI成功・clean 確認済み）
2. PR #349 の要否を判断する（main に取り込み済みの部分と重なるならクローズ、残差分だけ取り込む）
3. lint（ESLint flat config）を最小構成で追加し、CI に組み込む。既存警告は一括修正せず、エラー0で通る設定から始める
4. 魔女・家政婦の夜行動の仕様を決めて配線し、回帰テストを追加する
5. open issue 303件を「今期やる / 検証観点として残す / 閉じる」に棚卸しする
6. 2月プランとして、型設計（判別可能Union等）を1画面に適用し、エラー・ローディング・空状態を統一する

## 半年プランとの対応

- 1月: 本メモ、CI監査（lint欠落と #349 競合を特定）
- 2月: TypeScript深掘り（型設計・テスト・エラー処理）の主戦場
- 4月: AI品質評価の計測対象
