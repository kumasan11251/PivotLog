/**
 * 「年額プラン・はじめの1年半額」の個別オファー（ウェルカムオファー）の判定用の純粋関数
 *
 * - 日記を累計3日書いた無料ユーザーにだけ、1人1回だけ出す
 * - 記録したその瞬間（保存→演出→評価依頼が重なる時間）は避け、今日より前の記録だけで数える。
 *   3日目を書いた翌日以降にホームを開いたときに初めて出る
 * - 期限はカードを初めて見たときから48時間。開始時刻は Firestore にも保存し、入れ直しで延びない
 *
 * React Native や Firebase には依存させない（テスト: `npm run test:welcome-offer`）。
 */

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
  /** ホームのカードを閉じた時刻（閉じてもペイウォールでは期限まで半額を出す） */
  dismissedAt?: string | null;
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
  const { firstShownAt, expiresAt, dismissedAt } = value as Record<string, unknown>;
  if (typeof firstShownAt !== 'string' || typeof expiresAt !== 'string') return 'invalid';
  if (parseTime(firstShownAt) === null || parseTime(expiresAt) === null) return 'invalid';
  return {
    firstShownAt,
    expiresAt,
    dismissedAt: typeof dismissedAt === 'string' ? dismissedAt : null,
  };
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
  dismissedAt: null,
});

/** ホームのカードを出すか（期限内・閉じていない・無料ユーザー） */
export const shouldShowWelcomeOfferCard = (
  state: WelcomeOfferState | null,
  isPremium: boolean,
  now: number,
): boolean => !isPremium && getWelcomeOfferPhase(state, now) === 'active' && !state?.dismissedAt;

/** 残り時間の表示（「あと47時間」「あと30分」）。期限切れは null */
export const formatWelcomeOfferRemaining = (state: WelcomeOfferState | null, now: number): string | null => {
  if (!state) return null;
  const expiresAt = parseTime(state.expiresAt);
  if (expiresAt === null) return null;
  const remaining = expiresAt - now;
  if (remaining <= 0) return null;
  const hours = Math.floor(remaining / (60 * 60 * 1000));
  if (hours >= 1) return `あと${hours}時間`;
  const minutes = Math.max(1, Math.ceil(remaining / (60 * 1000)));
  return `あと${minutes}分`;
};
