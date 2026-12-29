import { useState } from 'react';
import { ArrowRight, Check, ChevronDown, Plus } from 'lucide-react';
import { Logo, SiteHeader, StoreBadge } from '../common';
import { features } from '../../data/landing';
import { articlePath, ANSWER_CAPSULE, faqItems, SITE_PATHS } from '../../lib/site';
import { STORE_LABELS, STORE_QR_IMAGES } from '../../lib/store';
import './landing.css';

function Downloads({ qr = false }: { qr?: boolean }) {
  return (
    <div className="stores">
      {(['ios', 'android'] as const).map(platform => (
        <div key={platform}>
          {qr && <img loading="lazy" width="132" height="132" src={STORE_QR_IMAGES[platform]} alt={STORE_LABELS[platform].qrAlt} />}
          <StoreBadge platform={platform} />
        </div>
      ))}
    </div>
  );
}

function Phone({ screen, alt, hero = false }: { screen: string; alt: string; hero?: boolean }) {
  return (
    <div className="device">
      <img src={`/images/app/${screen}.png`} alt={alt} loading={hero ? "eager" : "lazy"} fetchPriority={hero ? 'high' : 'auto'} />
    </div>
  );
}

function Features() {
  const [active, setActive] = useState(0);
  return (
    <section id="features" className="section">
      <p className="label">Use cases</p>
      <h2>こんな悩みはありませんか？</h2>
      <div className="tour">
        <div className="screen"><Phone {...features[active]} /></div>
        <div className="choices">
          {features.map(({ title, body, example, slug, link, icon: Icon }, index) => (
            <div key={title}>
              <h3>
                <button aria-expanded={active === index} aria-controls={`detail-${index}`}
                  aria-disabled={active === index} onClick={() => setActive(index)}>
                  <Icon strokeWidth={1.5} />{title}<ChevronDown size={18} />
                </button>
              </h3>
              <div id={`detail-${index}`} hidden={active !== index}>
                <p>{body}</p>
                <blockquote><b>たとえば</b>{example}</blockquote>
                <a className="try" href={slug ? articlePath(slug) : '#plans'}>
                  {link ?? '無料で試せる回数を見る'} <ArrowRight size={16} />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function LandingPage() {
  return (
    <div className="landing">
      <div className="dawn">
        <SiteHeader />
        <section className="intro" aria-label="PivotLog">
          <div>
            <p className="kicker">寿命カウントダウン × 日記</p>
            <h1>「いつか」を、<br />今日の一歩に。</h1>
            <p className="lead">忙しくて、やりたいことが後回しになっていく。<br />PivotLogで人生の残り時間を見つめ、<br />3つの問いとAIの振り返りで、明日の一歩を決めよう。</p>
            <Downloads />
            <a className="try" href={SITE_PATHS.lifeCountdownTool}>残り時間をWebで試算する <ArrowRight size={17} /></a>
          </div>
          <Phone screen="hero-home-screen" alt="寿命カウントダウンと人生の進捗を表示したPivotLogのホーム画面" hero />
        </section>
      </div>
      <main>
        <Features />
        <section id="wishes" className="section">
          <p className="label">Life notes</p>
          <h2>「いつか親と旅行したい」を、<br />今週できることに。</h2>
          <ol>
            <li><h3>叶えたいことを残す</h3><p>人生ノートに「両親と温泉に行く」と書きます。何歳までに叶えたいかを選びます。</p></li>
            <li><h3>次の一歩を決める</h3><p>まずは「日曜に電話して、行きたい場所を聞く」。そのまま「今週の目標に入れる」をタップします。</p></li>
            <li><h3>進んだことを振り返る</h3><p>電話できたら習慣タブでチェック。人生ノートに一歩が残るので、次は「候補の宿を2つ探す」と続けられます。</p></li>
          </ol>
          <a className="try" href={articlePath('wish-to-weekly-goal')}>目標と習慣の使い分けを読む <ArrowRight size={17} /></a>
        </section>
        <section id="plans">
          <div className="section">
            <p className="label">Plans</p>
            <h2>料金プラン</h2>
            <div className="plans">
              <article>
                <h3>無料プラン</h3>
                <p><strong>0</strong> 円</p>
                {['寿命カウントダウン・ウィジェット', '3つの問いの日記・習慣・週の目標', '叶えたいこと・気づきは各3件', 'AIの「今日の気づき」は月3回', 'AIの週間ふりかえりは月1回'].map(item => <div key={item}><Check />{item}</div>)}
              </article>
              <article>
                <h3>Premium</h3>
                <p>月額 <strong>580</strong> 円　／　年額 4,800円</p>
                {['無料プランの基本機能', '叶えたいこと・気づきの保存数は無制限', '毎日のAIの気づきと再生成', '毎週・毎月のAIふりかえり', '日記に写真を1日1枚・人生ノートの表紙写真'].map(item => <div key={item}><Check />{item}</div>)}
              </article>
            </div>
            <p className="note">表示価格は税込です。購入前に各ストアで最新の価格をご確認ください。</p>
          </div>
        </section>
        <section id="faq" className="section">
          <p className="label">FAQ</p>
          <h2>よくある質問</h2>
          <p className="definition">{ANSWER_CAPSULE}</p>
          {faqItems.map(({ question, answer }) => (
            <details className="answer" key={question}>
              <summary>{question}<Plus size={19} /></summary>
              <p>{answer}</p>
            </details>
          ))}
        </section>
        <section id="download" className="section">
          <p className="label">Download</p>
          <h2>今日の一行から、始めよう。</h2>
          <Downloads qr />
          <p className="note">iPhone・Android対応 ／ 基本無料</p>
        </section>
      </main>
      <footer>
        <Logo />
        <nav aria-label="法務・サポート">
          <a href={SITE_PATHS.privacy}>プライバシーポリシー</a>
          <a href={SITE_PATHS.terms}>利用規約</a>
          <a href={SITE_PATHS.tokushoho}>特定商取引法に基づく表記</a>
          <a href={SITE_PATHS.accountDeletion}>アカウント削除</a>
        </nav>
        <small>© 2026 PivotLog</small>
        <small className="block w-full text-center text-xs">当サイトは訪問者IDを使わず、ページ表示とストアへのクリックを流入元別に集計します。このタブには流入元の分類だけを一時保存します。</small>
      </footer>
    </div>
  );
}
