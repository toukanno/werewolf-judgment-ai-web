import { useState } from 'react';
import { MusicButton } from './MusicButton';

interface Props {
  onBack: () => void;
}

const topics = ['遊び方', 'BGM・保存', 'AI設定'] as const;

function FirstGame() {
  return (
    <>
      <section className="guide-section">
        <h2>まずは7人村で</h2>
        <p>タイトルで「ゲームを始める」を押し、初期設定のまま「ゲーム開始」。あなた1人とAI6人で遊べます。</p>
        <p><strong>村人陣営</strong>は、人狼を2人とも見つけて処刑すれば勝利です。</p>
        <p><strong>人狼陣営</strong>は正体を隠し、夜に1人を襲います。生きている人狼の数が村人陣営の人数以上になると勝利です。</p>
      </section>

      <section className="guide-section">
        <h2>昼に話し合う</h2>
        <p>「誰を疑ってる？」と入力して「送信」。気になる発言には「返信」で引用しながら質問できます。</p>
        <p>画面上の顔を押すと、その人の発言だけを読めます。「全員に戻る」で議論に戻れます。</p>
        <p>自分の役職名を押すと能力を確認できます。「役職CO」は全員に役職を名乗る操作です。人狼も占い師を名乗れるので、発言を比べてみましょう。</p>
      </section>

      <section className="guide-section">
        <h2>投票から翌朝まで</h2>
        <p>「投票に進む」を押し、処刑したい相手を選んで投票を確定します。標準のルールでは、最多票が同数なら決選投票です。</p>
        <p>夜は占い師なら占う相手、狩人なら守る相手、人狼なら襲う相手を選んで「決定」。行動がなければ「朝を待つ」を押します。</p>
        <p>死亡後は自動で進む対戦を観戦できます。決着したら全員の役職を見て、「対戦ログを振り返る」で推理を確かめましょう。</p>
      </section>
    </>
  );
}

function MusicAndSave() {
  return (
    <>
      <section className="guide-section">
        <h2>音量を変える</h2>
        <p>この画面のスピーカーを押してみましょう。曲名を確認して、音量を調整したり消音したりできます。</p>
        <p>初期音量は45％です。昼・投票・夜で曲が変わり、勝敗が決まると最後の曲が一度だけ流れます。</p>
      </section>
      <section className="guide-section">
        <h2>途中で休む</h2>
        <p>対戦中のスピーカーから「保存してタイトルへ」を選びます。タイトルの「続きから」でオフラインAIと再開できます。</p>
        <p>保存できるのは、同じブラウザでドメインごとに1局です。再開するときは、始めたときと同じURLを開いてください。</p>
        <p>新しい村を始めると前の記録を上書きします。決着後は中断データが消えます。</p>
      </section>
    </>
  );
}

function AiSettings() {
  return (
    <section className="guide-section">
      <h2>APIキーは任意です</h2>
      <p>村の設定で「なし（パターンAI）」を選ぶと、登録やAPIキーなしで遊べます。</p>
      <p>外部AIを使う場合は、料金と利用上限を確認し、自分のAPIキーを発行してください。公式サイトは別のタブで開きます。</p>
      <div className="guide-step">
        <a className="btn preset-btn" href="https://console.groq.com" target="_blank" rel="noopener noreferrer">Groq</a>
        <a className="btn preset-btn" href="https://openrouter.ai" target="_blank" rel="noopener noreferrer">OpenRouter</a>
      </div>
      <div className="guide-step">
        <a className="btn preset-btn" href="https://platform.openai.com" target="_blank" rel="noopener noreferrer">OpenAI</a>
        <a className="btn preset-btn" href="https://console.anthropic.com" target="_blank" rel="noopener noreferrer">Claude</a>
      </div>
      <p>村の「AI設定」でサービスを選び、APIキーを入力して「テスト」で接続を確認します。</p>
      <p>対戦中は選んだサービスにプレイヤー名、公開発言、各AIが知る役職や行動結果を送ります。ゲームはAPIキーを保存しません。</p>
    </section>
  );
}

export function GuideScreen({ onBack }: Props) {
  const [topic, setTopic] = useState<typeof topics[number]>('遊び方');
  return (
    <div className="screen screen-guide">
      <main className="guide-page lobby-section">
        <header className="result-header">
          <button className="btn btn-ghost" onClick={onBack}>← タイトルへ</button>
          <MusicButton />
        </header>
        <h1>遊び方・AI設定</h1>
        <nav className="preset-buttons" aria-label="ガイドの目次">
          {topics.map(label => (
            <button key={label} className={topic === label ? 'preset-btn active' : 'preset-btn'}
              aria-pressed={topic === label} onClick={() => setTopic(label)}>
              {label}
            </button>
          ))}
        </nav>
        {topic === '遊び方' && <FirstGame />}
        {topic === 'BGM・保存' && <MusicAndSave />}
        {topic === 'AI設定' && <AiSettings />}
        <button className="btn btn-primary guide-back" onClick={onBack}>タイトルへ戻る</button>
      </main>
    </div>
  );
}
