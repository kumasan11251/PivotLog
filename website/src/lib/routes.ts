import { SITE_PATHS, SITE_URL, SITE_METADATA, articlePath } from './site';
import { guides, guidePath } from '../data/english';
import { ARTICLES, type Article } from '../data/articles';

// SSG が出力する全ルートの単一ソース。
// URL は site.ts の SITE_URL/SITE_PATHS を参照し、ここでハードコードしない。
// prerender.mjs はこの定義をループして dist/<outDir>/index.html を生成する。

export type StructuredDataKind = 'home' | 'legal' | 'tool' | 'article' | 'none' | 'english';

export type RouteMeta = {
  // 正規パス（末尾スラッシュなし、`/` のみ例外）。SITE_PATHS と一致させる。
  path: string;
  // dist 配下の出力ディレクトリ。'' はルート（dist/index.html）。
  outDir: string;
  title: string;
  description: string;
  indexable: boolean;
  structuredData: StructuredDataKind;
  // true のとき prerender が JS を除去し純静的化する（hydration 不要のページ）。
  staticPage?: boolean;
  // og:type を差し替える場合に指定（未指定はテンプレートの 'website' を維持）。記事ページは 'article'。
  ogType?: string;
  // OGP 画像を差し替える場合の絶対URL（未指定はテンプレートの既定画像を維持）。
  ogImage?: string;
  ogImageAlt?: string;
  ogImageType?: string;
  ogImageWidth?: number;
  ogImageHeight?: number;
  // article ルートのみ。構造化データ生成で getArticleBySlug に渡す。
  articleSlug?: string;
};

const englishImage = {
  ogImage: SITE_URL + '/images/en/share.png',
  ogImageAlt: 'PivotLog Life Clock and Journal',
  ogImageWidth: 1024,
  ogImageHeight: 500,
};

const englishLegalRoutes: RouteMeta[] = [
  { path: SITE_PATHS.privacyEn, title: 'Privacy Policy', description: 'How PivotLog uses your data, including optional AI features.' },
  { path: SITE_PATHS.termsEn, title: 'Terms of Use', description: 'Terms for using PivotLog, Premium subscriptions and AI features.' },
  { path: SITE_PATHS.accountDeletionEn, title: 'Delete your account', description: 'Delete your PivotLog account and data in the app or by email.' },
].map(({ path, title, description }) => ({
  ...englishImage, path, title: `${title} | PivotLog`, description, outDir: path.slice(1),
  indexable: false, structuredData: 'legal', staticPage: true,
}));

const baseRoutes: RouteMeta[] = [
  {
    path: SITE_PATHS.home,
    outDir: '',
    title: SITE_METADATA.title,
    description: SITE_METADATA.description,
    indexable: true,
    structuredData: 'home',
  },
  {
    path: SITE_PATHS.privacy,
    outDir: 'privacy',
    title: 'プライバシーポリシー | PivotLog',
    description:
      'PivotLog（ピボットログ）のプライバシーポリシー。収集する情報、AI機能でのデータの取り扱い、保存・保護、ユーザーの権利について説明します。',
    indexable: true,
    structuredData: 'legal',
    staticPage: true,
  },
  {
    path: SITE_PATHS.terms,
    outDir: 'terms',
    title: '利用規約 | PivotLog',
    description:
      'PivotLog（ピボットログ）の利用規約。アカウント、サブスクリプション、AI機能、禁止事項、免責事項、準拠法について定めています。',
    indexable: true,
    structuredData: 'legal',
    staticPage: true,
  },
  {
    path: SITE_PATHS.tokushoho,
    outDir: 'tokushoho',
    title: '特定商取引法に基づく表記 | PivotLog',
    description:
      'PivotLog（ピボットログ）の特定商取引法に基づく表記。販売業者、販売価格、支払方法、提供時期、動作環境を記載しています。',
    indexable: true,
    structuredData: 'legal',
    staticPage: true,
  },
  {
    path: SITE_PATHS.accountDeletion,
    outDir: 'account-deletion',
    title: 'アカウント削除 | PivotLog',
    description:
      'PivotLog（ピボットログ）のアカウント削除の手順と、削除されるデータ・保持されるデータについて説明します。',
    indexable: true,
    structuredData: 'legal',
    staticPage: true,
  },
];

// 体験型ツールページ。staticPage を指定しない＝hydration 維持（インタラクティブ）。
const toolRoute: RouteMeta = {
  path: SITE_PATHS.lifeCountdownTool,
  outDir: 'tools/life-countdown',
  title: '人生の残り時間を計算する｜目標寿命までのカウントダウン - PivotLog',
  description:
    '生年月日と目標寿命を入力すると、目標の年齢までの残り時間を年・月・日・時・分・秒で表示。人生の進捗も可視化する、PivotLogの無料体験ツールです。',
  indexable: true,
  structuredData: 'tool',
};

// 記事ルートは ARTICLES から動的生成。空なら index も含め何も足さない
// （記事0本の間は /articles を prerender/sitemap に出さず、インデックスさせない）。
const articlesIndexRoute: RouteMeta = {
  path: SITE_PATHS.articles,
  outDir: 'articles',
  title: '記事一覧 | PivotLog',
  description: 'PivotLogの記事一覧。人生の残り時間の考え方や、日々の振り返りを続けるためのヒントを紹介します。',
  indexable: true,
  structuredData: 'none',
  staticPage: true,
};

const articleToRoute = (article: Article): RouteMeta => ({
  path: articlePath(article.slug),
  outDir: `articles/${article.slug}`,
  title: `${article.title} | PivotLog`,
  description: article.description,
  indexable: true,
  structuredData: 'article',
  staticPage: true,
  ogType: 'article',
  ogImage: article.eyecatch ? `${SITE_URL}${article.eyecatch.src}` : undefined,
  ogImageAlt: article.eyecatch?.alt,
  ogImageType: article.eyecatch ? 'image/jpeg' : undefined,
  ogImageWidth: article.eyecatch?.width,
  ogImageHeight: article.eyecatch?.height,
  articleSlug: article.slug,
});

const articleRoutes: RouteMeta[] =
  ARTICLES.length > 0 ? [articlesIndexRoute, ...ARTICLES.map(articleToRoute)] : [];

const englishRoutes: RouteMeta[] = [
  { path: SITE_PATHS.homeEn, title: 'PivotLog: Life Clock & Journal | Life Countdown App', description: 'See the weeks to an age you choose, answer three daily journal questions and turn wishes into weekly goals. Free to start on iPhone and Android.' },
  { path: SITE_PATHS.toolEn, title: 'Life Countdown Calculator – How Many Weeks Do I Have Left? | PivotLog', description: 'Calculate full weeks, days and life progress to a target birthday. Free, private and calculated in your browser.' },
  { path: SITE_PATHS.articlesEn, title: 'Life Countdown and Journaling Guides | PivotLog', description: 'Explore life in weeks, memento mori, journal prompts and a practical way to turn bucket list ideas into weekly goals.' },
  ...guides.map(({ slug, title, description }) => ({ path: guidePath(slug), title: title + ' | PivotLog', description })),
].map(page => ({
  ...englishImage, ...page, outDir: page.path.slice(1), indexable: true, structuredData: 'english',
  staticPage: page.path !== SITE_PATHS.toolEn,
  ogType: page.path.startsWith(SITE_PATHS.articlesEn + '/') ? 'article' : undefined,
}));

export const ROUTES: RouteMeta[] = [...baseRoutes, ...englishRoutes, ...englishLegalRoutes, toolRoute, ...articleRoutes];

// 正規URL。home は末尾スラッシュ付き（既存の canonical / og:url と一致）。
export const canonicalFor = (path: string): string =>
  path === '/' ? `${SITE_URL}/` : `${SITE_URL}${path}`;
