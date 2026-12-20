/**
 * 「年額プラン・はじめの1年半額」の個別オファー（ウェルカムオファー）の判定用の純粋関数
 *
 * - ホーム・機能の上限・写真追加のうち最初の機会に、無料ユーザーに1回だけ出す
 * - 記録したその瞬間（保存→演出→評価依頼が重なる時間）は避け、ホームでは今日より前の記録だけで数える。
 *   3日目を書いた翌日以降にホームを開いたときに初めて出る
 * - 人生ノート・AIの無料枠を使い切ったときと、写真を追加しようとしたときは、記録日数を問わず始める
 * - 期限は最初に案内したときから48時間。開始時刻は Firestore にも保存し、入れ直しで延びない
 *
 * React Native や Firebase には依存させない（テスト: `npm run test:welcome-offer`）。
 */
import type { PaywallSource } from '../constants/paywall';
import type { IntroPriceLike } from './paywall';

/** オファーを出すのに必要な、今日より前の記録日数 */
export const WELCOME_OFFER_MIN_DAYS = 3;
/** オファーの有効時間（初めて見たときから） */
export const WELCOME_OFFER_DURATION_MS = 48 * 60 * 60 * 1000;
/** RevenueCat の Offering 識別子（月額＋キャンペーン用年額を入れておく） */
export const WELCOME_OFFER_OFFERING_ID = 'welcome_half';

/** 保存する状態。null = まだ一度も出していない */
export interface WelcomeOfferState {
  /** 初めてカードを見た時刻（ISO 8601） */
  firstShownAt: string;
  /** 期限（ISO 8601）。firstShownAt + 48時間 */
  expiresAt: string;
}

export type WelcomeOfferPhase = 'not_started' | 'active' | 'expired';

/** 今日より前の記録日数（今日の分は、書いた瞬間に出さないよう数えない） */
export const countRecordedDaysBeforeToday = (totalDays: number, hasTodayEntry: boolean): number =>
  Math.max(0, totalDays - (hasTodayEntry ? 1 : 0));

const parseTime = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : null;
};

/** 保存された状態が正しい形か（壊れたデータは「出し終わった」扱いにして二度出さない） */
export const parseWelcomeOfferState = (value: unknown): WelcomeOfferState | 'invalid' | null => {
  if (value == null) return null;
  if (typeof value !== 'object') return 'invalid';
  const { firstShownAt, expiresAt } = value as Record<string, unknown>;
  if (typeof firstShownAt !== 'string' || typeof expiresAt !== 'string') return 'invalid';
  if (parseTime(firstShownAt) === null || parseTime(expiresAt) === null) return 'invalid';
  return { firstShownAt, expiresAt };
};

export const getWelcomeOfferPhase = (state: WelcomeOfferState | null, now: number): WelcomeOfferPhase => {
  if (!state) return 'not_started';
  const expiresAt = parseTime(state.expiresAt);
  if (expiresAt === null) return 'expired';
  return now < expiresAt ? 'active' : 'expired';
};

/** まだ始まっていないオファーを、いま始めてよいか（ストア側の準備は呼び出し側で別に確かめる） */
export const canStartWelcomeOffer = (args: {
  daysBeforeToday: number;
  isPremium: boolean;
  state: WelcomeOfferState | null;
}): boolean =>
  !args.isPremium && args.state === null && args.daysBeforeToday >= WELCOME_OFFER_MIN_DAYS;

/** 初めて見た時刻から状態を作る */
export const createWelcomeOfferState = (now: number): WelcomeOfferState => ({
  firstShownAt: new Date(now).toISOString(),
  expiresAt: new Date(now + WELCOME_OFFER_DURATION_MS).toISOString(),
});

/** ホームのカードを出すか（期限内・閉じていない・無料ユーザー） */
export const shouldShowWelcomeOfferCard = (
  state: WelcomeOfferState | null,
  isPremium: boolean,
  now: number,
): boolean => !isPremium && getWelcomeOfferPhase(state, now) === 'active';

/** 残り時間の表示（「あと47時間」「あと30分」）。期限切れは null */
export const formatWelcomeOfferRemaining = (state: WelcomeOfferState | null, now: number, english = false): string | null => {
  if (!state) return null;
  const expiresAt = parseTime(state.expiresAt);
  if (expiresAt === null) return null;
  const remaining = expiresAt - now;
  if (remaining <= 0) return null;
  const hours = Math.floor(remaining / (60 * 60 * 1000));
  if (hours >= 1) return english ? `${hours} ${hours === 1 ? 'hour' : 'hours'}` : `あと${hours}時間`;
  const minutes = Math.max(1, Math.ceil(remaining / (60 * 1000)));
  return english ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}` : `あと${minutes}分`;
};

/** 上限に達した導線と写真の追加は、記録日数を問わない。再生成や設定は対象外。 */
export const isWelcomeOfferTrigger = (source: PaywallSource): boolean =>
  source === 'notes_limit' || source === 'wish_limit' ||
  source === 'diary_photo' || source === 'note_cover' ||
  source === 'limit_reached' || source === 'weekly_insight_teaser';

/** 半額と表示できる、初年度一括払いの導入価格か（$29.99→$14.99 のような端数は四捨五入で半額とみなす） */
export const isHalfPriceYear = (intro: IntroPriceLike | null, annual: number): boolean =>
  !!intro && intro.price > 0 && annual > 0 && Math.round((intro.price / annual) * 100) === 50 && (intro.cycles ?? 1) === 1 &&
  ((intro.periodUnit === 'YEAR' && intro.periodNumberOfUnits === 1) ||
   (intro.periodUnit === 'MONTH' && intro.periodNumberOfUnits === 12));
