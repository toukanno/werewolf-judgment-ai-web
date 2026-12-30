# 人狼ジャッジメントAI Web

人狼ジャッジメント風の雰囲気で遊べる、ブラウザ完結型の人狼ゲームです。プレイヤー1人と複数のAIが同じ村に入り、昼の議論・投票・夜の能力行使を繰り返して勝敗を決めます。

**プレイ**　[人狼AI](https://werewolf.toukanno.com/) ・ [従来のURL](https://werewolf-judgment-ai-web.vercel.app/)

## 特徴

- **React + TypeScript + Vite で構築**
- **121役職対応** — 市民陣営・人狼陣営・妖狐陣営・恋人陣営・ゾンビ陣営・悪魔陣営・その他
- **5〜20人村対応** — 人数に応じた標準編成＋カスタム編成
- **4つのAIプロバイダ対応** — Groq（無料）/ OpenRouter / OpenAI / Claude（Anthropic）
- **APIキーなしでも遊べる** — MockAIによるオフラインプレイ
- **LINE風チャットUI** — AI発言が1〜2秒間隔で流れる
- **人狼ジャッジメント風ダークテーマ** — 黒背景＋金色フレーム＋赤アクセント
- **ゲーム途中からの再開** — localStorage に自動保存
- **場面別のオリジナルBGM** — 村の設定、昼、投票、夜、勝利、敗北の6曲
- **議論の振り返り** — 引用返信、役職CO表示、プレイヤー別の発言、終局後の対戦ログ

## 遊び方

1. 「ゲームを始める」から村の人数とルールを選び、「ゲーム開始」を押します。AI設定が「なし」でも対戦できます。
2. 昼は発言に「返信」したり、自分の役職を「役職CO」で宣言したりできます。参加者の顔を押すと、その人の発言を読み返せます。COは本人の主張なので、実際の役職と異なることがあります。
3. 「投票に進む」から候補を選び、確定します。夜は能力の対象を選ぶか「朝を待つ」を押します。死亡後は観戦に切り替わります。
4. 勝敗画面の「対戦ログを振り返る」で、発言と投票結果を確認できます。匿名投票では各人の投票先を表示しません。

### 音量と中断

開始前に右上のスピーカー（横向きの小画面では左上）から試聴・消音できます。初期音量は45％です。
操作するまで音源を読み込まず、ブラウザのタブを隠すと再生を一時停止します。音源の取得に失敗しても対戦は続きます。
タイトルと設定では「月下の招待状」、昼は「窓辺の証言」、投票は「最後の一票」、夜は「霧に潜むもの」が繰り返し流れます。
勝利の「夜明けの鐘」と敗北の「消えた灯り」は一度だけ流れます。全6曲はSoundで新たに制作し、長さと音量を調整しました。

対戦中はスピーカーから「保存してタイトルへ」で中断し、「続きから」で再開できます。
保存先は同じブラウザ・同じURLのドメインにつき1局です。ドメイン間では保存内容や音量が共有されません。
再開時には直近500件までの発言・通知を復元し、オフラインAIを使います。勝敗が決まると中断データを消去します。
APIキーは保存しません。オンラインAIの利用時は、選択したサービスへプレイヤー名、公開発言、各AIが知る役職や行動結果が送られます。

## 技術スタック

| レイヤー | 内容 |
| --- | --- |
| フロントエンド | React 19 + TypeScript + Vite |
| スタイル | CSS Custom Properties（ダークテーマ）+ M PLUS Rounded 1c |
| AI API | Groq / OpenRouter / OpenAI / Anthropic Claude |
| フォールバック | MockAI（パターンベース） |
| 永続化 | localStorage |
| デプロイ | Vercel（`npm run build` → `dist/`） |

## ローカル起動

```bash
npm install
npm run dev
```

http://localhost:5173/ でアクセス。

## ビルド

```bash
npm run build     # TypeScript チェック + Vite ビルド → dist/
npm run preview   # ビルド結果をローカルで確認
```

## テスト

```bash
npm test          # ルール・対戦進行・保存・AI・BGMの回帰テスト
```

## ディレクトリ構成

```
index.html                # Vite エントリポイント
vite.config.ts            # Vite 設定
tsconfig.json             # TypeScript 設定
vercel.json               # Vercel デプロイ設定
public/
  bgm/                    # 場面別のMP3音源
  favicon.svg             # ファビコン
  og-image.png            # OGP画像
src/
  main.tsx                # React エントリ
  App.tsx                 # 画面ルーティング（title/lobby/game/result/guide）
  App.css                 # ダークテーマCSS
  audio/music.ts          # 選曲・再生・音量の保存
  types/index.ts          # 型定義
  global.d.ts             # JSモジュール型宣言
  components/
    MusicButton.tsx        # BGM設定と対戦中断
    TitleScreen.tsx        # タイトル画面
    LobbyScreen.tsx        # ロビー（人数・役職・API設定）
    GameScreen.tsx         # ゲーム本体（昼/投票/夜）
    ResultScreen.tsx       # 結果画面
    GuideScreen.tsx        # AI設定ガイド
    ChatMessage.tsx        # LINE風吹き出し
    VoteGrid.tsx           # 3列投票グリッド
    NightAction.tsx        # 夜アクションUI
    RoleReveal.tsx         # 役職公開演出
    PlayerChip.tsx         # プレイヤー表示
  hooks/
    useGameState.ts        # ゲーム状態管理（useReducer）
    useAI.ts               # AI発言/投票/夜行動オーケストレーション
  ai/
    openrouter.js          # マルチプロバイダAPIクライアント
    mock.js                # オフラインAI
    image-prompt-builder.js
  game/
    state.js               # GameState（プレイヤー・フェーズ・永続化）
    logic.js               # GameLogic（投票・夜解決・役職相互作用）
  data/
    roles.js               # 121役職定義 + プリセット
    players.js             # 19人のAIプレイヤープロフィール
test/
  game-test.cjs            # ヘッドレステスト
  flow-regression-test.mjs # 途中再開、公開発言、別タブの保存保護
  rules-regression-test.mjs # 勝敗、調査結果、オンラインAIの情報範囲
  music-test.mjs           # 音楽の切り替え、再試行、消音、復帰
docs/
  plan.md                  # 設計メモ
```

## AI設定

| プロバイダ | 料金 | 備考 |
| --- | --- | --- |
| なし | 無料 | MockAI（パターンベース）が動作 |
| Groq | 無料 | カード登録不要。高速 |
| OpenRouter | 従量課金 | 複数モデル対応 |
| OpenAI | 従量課金 | GPT-3.5-turbo |
| Claude（Anthropic） | 従量課金 | Claude Sonnet 4。高品質な日本語 |

ロビー画面のコンボボックスで選択し、APIキーを入力。エラー時は自動でMockAIにフォールバック。

## ライセンス

MIT
