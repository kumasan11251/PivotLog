/**
 * ペイウォール画面の文言
 *
 * 入口（source）ごとに見出しを変え、直前の体験と繋がるようにする。
 * トーンは「ちょっと先を歩いている先輩」。指示系・意識高い系の言葉は使わない。
 */
import type { RootStackParamList } from '../types/navigation';
import { DEFAULT_AI_USAGE_LIMITS } from '../types/subscription';

export type PaywallSource = NonNullable<RootStackParamList['Paywall']>['source'];

/** 比較表の行キー */
export type PaywallFeatureKey = 'reflection' | 'regenerate' | 'weekly' | 'monthly';

export interface PaywallHeroCopy {
  title: string;
  subtitle: string;
}

const { freeMonthlyReflectionLimit, freeWeeklyInsightLimit } = DEFAULT_AI_USAGE_LIMITS;

const DEFAULT_HERO: PaywallHeroCopy = {
  title: '今日の記録に、\nAIの気づきを添えて',
  subtitle:
    '残りの時間を意識しながら書いた記録から、自分では見落としがちな小さな気づきをAIが拾い上げます。',
};

const WEEKLY_HERO: PaywallHeroCopy = {
  title: '毎週、1週間を\n一緒にふりかえれます',
  subtitle: `無料では月${freeWeeklyInsightLimit}回まで。プレミアムなら、良かったこと・変えたいこと・来週やりとげたいことを毎週積み重ねていけます。`,
};

const MONTHLY_HERO: PaywallHeroCopy = {
  title: '1ヶ月の変化を、\nまとめて見渡せます',
  subtitle:
    '毎日書いていると、自分の変化には気づきにくいもの。1ヶ月分の記録から、AIがその流れを拾い上げます。',
};

const HERO_BY_SOURCE: Record<NonNullable<PaywallSource>, PaywallHeroCopy> = {
  limit_reached: {
    title: '書いたその日のうちに、\n気づきが届くように',
    subtitle: `今月の${freeMonthlyReflectionLimit}回分は受け取り済みです。プレミアムなら、毎日でも、気になった日だけでも。`,
  },
  regenerate: {
    title: '同じ1日を、\n別の視点で読み直せます',
    subtitle:
      '気づきがしっくりこない日もあります。プレミアムなら、違う角度からもう一度AIに読んでもらえます。',
  },
  weekly_insight: WEEKLY_HERO,
  weekly_insight_teaser: WEEKLY_HERO,
  monthly_insight: MONTHLY_HERO,
  monthly_insight_teaser: MONTHLY_HERO,
  settings: DEFAULT_HERO,
  welcome_offer: {
    title: '続けてくれたお礼に、\nはじめの1年を半額で',
    subtitle:
      '書きつづけてきた記録に、AIの気づきを添えて。年額プランを、はじめの1年だけ半額でご案内しています。',
  },
};

export const getPaywallHeroCopy = (source: PaywallSource): PaywallHeroCopy =>
  (source && HERO_BY_SOURCE[source]) || DEFAULT_HERO;

export interface PaywallComparisonRow {
  key: PaywallFeatureKey;
  label: string;
  /** 無料プランの値。「—」は利用不可 */
  free: string;
  premium: string;
}

/** 無料／プレミアムの比較表。上限の数字は DEFAULT_AI_USAGE_LIMITS に追従する */
export const PAYWALL_COMPARISON_ROWS: PaywallComparisonRow[] = [
  { key: 'reflection', label: '今日の気づき', free: `月${freeMonthlyReflectionLimit}回`, premium: '毎日' },
  { key: 'regenerate', label: '別の視点で読み直す', free: '—', premium: '何度でも' },
  { key: 'weekly', label: '週間ふりかえり', free: `月${freeWeeklyInsightLimit}回`, premium: '毎週' },
  { key: 'monthly', label: '月間ふりかえり', free: '—', premium: '毎月' },
];
