import { STORE_URLS } from './store';

export const SITE_URL = 'https://pivotlog.app';

// 法務ページは pivotlog.app 配下に内製化済み（website/src/pages/legal/）。
// リンクは同ドメイン内のページを参照する。
const LEGAL_BASE_URL = SITE_URL;

export const SITE_PATHS = {
  home: '/',
  homeEn: '/en', toolEn: '/en/tools/life-countdown', articlesEn: '/en/articles',
  privacyEn: '/en/privacy',
  termsEn: '/en/terms',
  accountDeletionEn: '/en/account-deletion',
  privacy: '/privacy',
  terms: '/terms',
  tokushoho: '/tokushoho',
  accountDeletion: '/account-deletion',
  lifeCountdownTool: '/tools/life-countdown',
  articles: '/articles',
} as const;

// 記事詳細パスのヘルパー。SITE_PATHS には文字列パスだけを入れ、
// 動的パス生成はこの export を使う。
export const articlePath = (slug: string) => `${SITE_PATHS.articles}/${slug}`;

export const LEGAL_URLS = {
  privacy: `${LEGAL_BASE_URL}${SITE_PATHS.privacy}`,
  terms: `${LEGAL_BASE_URL}${SITE_PATHS.terms}`,
  tokushoho: `${LEGAL_BASE_URL}${SITE_PATHS.tokushoho}`,
  accountDeletion: `${LEGAL_BASE_URL}${SITE_PATHS.accountDeletion}`,
} as const;

export const SITE_METADATA = {
  name: 'PivotLog',
  title: 'PivotLog（ピボットログ）｜寿命カウントダウンとAI振り返り日記',
  description: 'PivotLogは、目標寿命までの残り時間を表示し、3つの問いで一日を振り返る日記アプリです。人生ノートから今週の目標を決め、習慣を記録できます。iPhone・Android対応。AIの振り返りも無料で試せます。',
  url: `${SITE_URL}/`,
  image: `${SITE_URL}/images/references/pivotlog-top-lp-jp-v3.png`,
  icon: `${SITE_URL}/images/app/icon.png`,
  authorName: '村田健伍',
  contactEmail: 'kumasan.11251@gmail.com',
  storeUrls: STORE_URLS,
  inLanguage: 'ja',
  operatingSystem: 'iOS, Android',
  // AIが機能を引用しやすいよう、主要機能を列挙（SoftwareApplication.featureList に流用）
  featureList: [
    '寿命カウントダウン（目標寿命までの残り時間を年・月・日・時・分・秒で表示）',
    '人生の進捗バー（経過した割合の可視化）',
    '3つの問いの振り返り日記（今日良かったこと・少し後悔していること・明日大切にしたいこと）',
    'ホーム画面・ロック画面ウィジェット（残り時間と任意のテキストを表示）',
    'AIによる振り返り（日次の気づき・週間レポート・月間レポート）',
    '人生ノート（叶えたいこと・気づき・次の一歩）',
    '週の目標は週3つまで、習慣は1日3つまで記録',
    '写真付き日記（Premiumで1日1枚）',
    'リマインダー通知（日記を続けやすくする）',
  ],
} as const;

export const ANSWER_CAPSULE =
  'PivotLog（ピボットログ）は、寿命カウントダウンと3つの問いの日記を組み合わせた、iPhone・Android向けの無料で始められるアプリです。自分で決めた目標寿命までの時間を確認し、日記やAIの振り返りをもとに明日の行動を考えられます。';

export const faqItems = [
  {
    question: 'PivotLogは誰向けのアプリですか？',
    answer: '人生の残り時間を意識しながら、日々の選択や気づきを短い日記で残したい人向けのライフログアプリです。',
  },
  {
    question: '残り時間（寿命カウントダウン）はどうやって計算しますか？',
    answer: '生年月日と、自分で設定した目標寿命をもとに、目標寿命に達するまでの残り時間を年・月・日・時・分・秒で計算して表示します。経過した割合は人生の進捗バーで確認できます。',
  },
  {
    question: '目標寿命と平均寿命（平均余命）はどう違いますか？',
    answer: 'PivotLogが使うのは、統計上の平均寿命や平均余命ではなく、あなた自身が決める「目標寿命」です。何歳まで生きたいかを自分で設定し、その地点までの残り時間を見つめることを大切にしています。',
  },
  {
    question: '3つの問いとは具体的に何ですか？',
    answer: '「今日、良かったこと」「今日、少し後悔していること」「明日、大切にしたいこと」の3つです。短く答えるだけで1日を振り返れます。',
  },
  {
    question: 'やりたいことを今週の目標にできますか？',
    answer: '人生ノートの「叶えたいこと」に次の一歩を書き、「今週の目標に入れる」をタップします。習慣タブでチェックすると、人生ノートにも記録が残ります。今週の目標は週3つまで、日々の習慣は1日3つまでです。',
  },
  {
    question: '昨日の日記をスマホのホーム画面に表示できますか？',
    answer: 'ウィジェット設定で「今日大切に」を選ぶと、前日の日記の「明日、大切にしたいこと」を表示できます。人に見られたくない内容がある場合は、代わりに好きなメッセージを設定できます。',
  },
  {
    question: '他の寿命カウントダウンアプリと何が違いますか？',
    answer: '残り時間を表示するだけでなく、3つの問いの振り返り日記とAIの気づきを組み合わせている点が特徴です。時間の有限性を意識しながら、今日の行動を見つめ直す習慣づくりを支えます。',
  },
  {
    question: '無料で使える機能は何ですか？',
    answer: '日記、寿命カウントダウン、ウィジェット、週の目標、習慣の記録は無料です。人生ノートの「叶えたいこと」と「気づき」は各3件まで、AIの「今日の気づき」は月3回、週間ふりかえりは月1回まで無料で使えます。',
  },
  {
    question: 'Premiumでは何ができますか？',
    answer: 'Premiumは月額580円または年額4,800円（税込）です。毎日のAIの気づきと再生成、毎週・毎月のふりかえり、日記への写真追加（1日1枚）が利用でき、人生ノートの保存件数に上限がなくなります。',
  },
  {
    question: 'データのバックアップや機種変更時の引き継ぎはできますか？',
    answer: 'メール・Google・Appleのいずれかのアカウントでログインすると、日記や設定がクラウドに同期され、機種変更時も同じアカウントでログインすれば引き継げます。',
  },
  {
    question: 'AI機能ではどんなデータが送信されますか？',
    answer: 'AIの利用は任意です。同意のうえで利用すると、振り返りには日記・習慣・週の目標・年齢・目標寿命が、「次の一歩」の提案には叶えたいことのタイトル・現在の年齢・目標年齢・直近の一歩（最大5件）がAnthropicのClaude APIに送信されます。',
  },
  {
    question: '対応している端末は何ですか？',
    answer: 'iPhoneとAndroidに対応しています。特定商取引法に基づく表記では、動作環境をiOS 15.1以上、Android 6.0以上としています。',
  },
] as const;
