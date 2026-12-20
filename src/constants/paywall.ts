/**
 * ペイウォール画面の文言
 *
 * 入口（source）ごとに見出しを変え、直前の体験と繋がるようにする。
 * トーンは「ちょっと先を歩いている先輩」。指示系・意識高い系の言葉は使わない。
 */
import type { RootStackParamList } from '../types/navigation';
import { DEFAULT_AI_USAGE_LIMITS } from '../types/subscription';
import { FREE_NOTE_LIMITS } from '../types/note';

export type PaywallSource = NonNullable<RootStackParamList['Paywall']>['source'];

/** 比較表の行キー */
export type PaywallFeatureKey = 'reflection' | 'regenerate' | 'weekly' | 'monthly' | 'notes' | 'photo' | 'cover' | 'perspective';

export interface PaywallHeroCopy {
  title: string;
  subtitle: string;
}

const { freeMonthlyReflectionLimit, freeWeeklyInsightLimit } = DEFAULT_AI_USAGE_LIMITS;

const DEFAULT_HERO: PaywallHeroCopy = {
  title: '今日を残して、\nこれからを考える。',
  subtitle: '日記から自分の変化を見つけて、人生ノートで次の一歩を決められます。',
};

const WEEKLY_HERO: PaywallHeroCopy = {
  title: '今週の気づきを、\n来週の一歩に。',
  subtitle: `AIが日記をもとに、来週の一歩を提案します。無料では月${freeWeeklyInsightLimit}回、プレミアムなら毎週。`,
};

const MONTHLY_HERO: PaywallHeroCopy = {
  title: 'ひと月前の自分から、\n何が変わっただろう。',
  subtitle: '月初から月末までの日記をAIが読み返し、小さな変化をひとつの物語にまとめます。',
};

const HERO_BY_SOURCE: Record<NonNullable<PaywallSource>, PaywallHeroCopy> = {
  limit_reached: {
    title: '今日の日記にも、\nAIからの気づきを。',
    subtitle: `今月の無料分（${freeMonthlyReflectionLimit}回）を使い切りました。プレミアムなら、毎日振り返れます。`,
  },
  regenerate: {
    title: '同じ一日にも、\nもうひとつの見方を。',
    subtitle: '最初の気づきがしっくりこないときは、同じ日記をAIに別の角度から読み直してもらえます。',
  },
  weekly_insight: WEEKLY_HERO,
  weekly_insight_teaser: WEEKLY_HERO,
  monthly_insight: MONTHLY_HERO,
  monthly_insight_teaser: MONTHLY_HERO,
  settings: DEFAULT_HERO,
  welcome_offer: {
    title: 'はじめの1年を、\n半額で。',
    subtitle: '写真付きの日記も、毎日のAI振り返りも、人生ノートへの書き込みも楽しめます。',
  },
  diary_photo: {
    title: 'あの日の空の色まで、\n日記に残そう。',
    subtitle: '日記に写真を1日1枚。カメラで撮った写真も、アルバムのお気に入りも選べます。',
  },
  note_cover: {
    title: '叶えたいことに、\nとっておきの一枚を。',
    subtitle:
      '旅先の景色も、憧れのゴールも。好きな写真を表紙にして、人生ノートを開くたびに思い出せます。',
  },
  insight_perspective: {
    title: 'あの日の自分の言葉を、\n今日のヒントに。',
    subtitle:
      '「今日の視点」をオンにすると、書きためた気づきから毎日ひとつ、ホームに届きます。',
  },
  wish_limit: {
    title: 'これからの人生で、\n叶えたいことをもっと。',
    subtitle: '行きたい場所も、いつか挑戦したいことも。いくつでも書き足して、それぞれに写真を添えられます。',
  },
  notes_limit: {
    title: '心に残った気づきを、\nいくつでも。',
    subtitle:
      '気づきの保存が無制限に。ホームの「今日の視点」で、毎日ひとつ読み返せます。',
  },
};

export const getLifeNotePreviewKind = (source: PaywallSource) => {
  if (source === 'wish_limit' || source === 'note_cover') return 'wish';
  if (source === 'notes_limit' || source === 'insight_perspective') return 'insight';
  return null;
};

// 割引が取得できなかった場合、通常価格に半額の見出しを出さない。
const englishHeroes: Record<NonNullable<PaywallSource>, PaywallHeroCopy> = {
  settings: { title: 'Make time for what matters', subtitle: 'Look back on your journal and choose your next step in Life Notes.' },
  welcome_offer: { title: 'Get your first year at half price', subtitle: 'Add photos, reflect with AI every day and keep unlimited Life Notes.' },
  limit_reached: { title: 'Reflect on today’s entry', subtitle: `You’ve used all ${freeMonthlyReflectionLimit} free reflections this month. Get daily reflections with Premium.` },
  regenerate: { title: 'See your day from another angle', subtitle: 'Ask AI to take a fresh look at the same entry.' },
  weekly_insight: { title: 'Choose a step for next week', subtitle: `AI suggests a next step based on your entries. Free monthly limit: ${freeWeeklyInsightLimit}. Premium includes every week.` },
  weekly_insight_teaser: { title: 'Look back on your week', subtitle: 'Let AI help you notice patterns and plan a small step for next week.' },
  monthly_insight: { title: 'What changed this month?', subtitle: 'See how small changes add up as AI brings your month of entries together.' },
  monthly_insight_teaser: { title: 'See your month as a story', subtitle: 'Look back on your journal from the beginning of the month to the end.' },
  diary_photo: { title: 'Remember the view', subtitle: 'Add one photo per day to your journal, from your camera or photo library.' },
  note_cover: { title: 'Put a picture to your wish', subtitle: 'Choose a cover photo to remind you what you’re working toward.' },
  insight_perspective: { title: 'Rediscover your own ideas', subtitle: 'Turn on Today’s perspective to see one of your insights on Home each day.' },
  wish_limit: { title: 'Make room for more wishes', subtitle: 'Add as many wishes as you like, each with its own photo.' },
  notes_limit: { title: 'Keep every insight', subtitle: 'Save unlimited insights and revisit one each day in Today’s perspective.' },
};

export const getPaywallHeroCopy = (source: PaywallSource, hasWelcomeOffer = false, english = false): PaywallHeroCopy => {
  if (english) {
    const general = !source || source === 'settings' || source === 'welcome_offer';
    return englishHeroes[general ? (hasWelcomeOffer ? 'welcome_offer' : 'settings') : source];
  }
  if (!source || source === 'settings' || source === 'welcome_offer') {
    return hasWelcomeOffer ? HERO_BY_SOURCE.welcome_offer : DEFAULT_HERO;
  }
  return HERO_BY_SOURCE[source];
};

export const getPaywallFeature = (source: PaywallSource): PaywallFeatureKey | undefined => {
  switch (source) {
    case 'diary_photo': return 'photo';
    case 'limit_reached': return 'reflection';
    case 'regenerate': return 'regenerate';
    case 'weekly_insight':
    case 'weekly_insight_teaser': return 'weekly';
    case 'monthly_insight':
    case 'monthly_insight_teaser': return 'monthly';
    case 'note_cover': return 'cover';
    case 'insight_perspective': return 'perspective';
    case 'wish_limit':
    case 'notes_limit': return 'notes';
    default: return undefined;
  }
};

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
  { key: 'regenerate', label: '別の視点で読み直す', free: '—', premium: '再生成可能' },
  { key: 'weekly', label: '週間ふりかえり', free: `月${freeWeeklyInsightLimit}回`, premium: '毎週' },
  { key: 'monthly', label: '月間ふりかえり', free: '—', premium: '毎月' },
  { key: 'notes', label: '叶えたいこと・気づき', free: `各${FREE_NOTE_LIMITS.insight}件`, premium: '無制限' },
  { key: 'cover', label: '叶えたいことの表紙写真', free: '—', premium: '追加可能' },
  { key: 'perspective', label: '気づきを今日の視点に', free: '—', premium: '毎日1件' },
  { key: 'photo', label: '今日の1枚（写真）', free: '—', premium: '毎日1枚' },
];


export const EN_COMPARISON_ROWS: PaywallComparisonRow[] = [
  { key: 'reflection', label: 'Daily reflection', free: `${freeMonthlyReflectionLimit}/month`, premium: 'Daily' },
  { key: 'regenerate', label: 'Another perspective', free: '—', premium: 'Regenerate' },
  { key: 'weekly', label: 'Weekly reflection', free: `${freeWeeklyInsightLimit}/month`, premium: 'Weekly' },
  { key: 'monthly', label: 'Monthly reflection', free: '—', premium: 'Monthly' },
  { key: 'notes', label: 'Wishes and insights', free: `${FREE_NOTE_LIMITS.insight} each`, premium: 'Unlimited' },
  { key: 'cover', label: 'Wish cover photos', free: '—', premium: 'Included' },
  { key: 'perspective', label: 'Your insights on Home', free: '—', premium: '1/day' },
  { key: 'photo', label: 'Journal photos', free: '—', premium: '1/day' },
];
