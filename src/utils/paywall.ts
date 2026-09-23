/**
 * ペイウォール画面の表示用の純粋関数
 *
 * 価格・トライアル・自動更新の文言はここで組み立てる（テスト: `npm run test:paywall`）。
 * React Native や RevenueCat SDK には依存させない。
 */

export type PaywallPlan = 'monthly' | 'annual';

/** RevenueCat の introPrice のうち、表示判定に必要な部分だけ */
export interface IntroPriceLike {
  price: number;
  /** 'DAY' | 'WEEK' | 'MONTH' | 'YEAR'（SDKは string 型で返す） */
  periodUnit: string;
  periodNumberOfUnits: number;
}

/** iOSのユーザー単位のトライアル資格。null = チェックしていない（Android等） */
export type TrialEligibilityLike =
  | 'eligible'
  | 'ineligible'
  | 'unknown'
  | 'no_intro_offer'
  | 'error'
  | null;

/** プラン別の期間サフィックス（「¥980/月」の「月」） */
export const PLAN_PERIOD_SUFFIX: Record<PaywallPlan, string> = {
  monthly: '月',
  annual: '年',
};

/**
 * 無料トライアル期間のラベル（「7日間」）を返す。
 * ストア側で Intro Offer が未設定、または有料 Intro の場合は null
 */
export const getFreeTrialLabel = (intro: IntroPriceLike | null | undefined): string | null => {
  if (!intro || intro.price !== 0) return null;
  const units = intro.periodNumberOfUnits;
  if (!Number.isFinite(units) || units <= 0) return null;
  switch (intro.periodUnit) {
    case 'DAY':
      return `${units}日間`;
    case 'WEEK':
      return `${units * 7}日間`;
    case 'MONTH':
      return units === 1 ? '1ヶ月間' : `${units}ヶ月間`;
    case 'YEAR':
      return units === 1 ? '1年間' : `${units}年間`;
    default:
      return null;
  }
};

/**
 * 表示に使うトライアルラベル。
 * 資格チェック済み（iOS）なら 'eligible' のときだけ表示し、迷ったら非表示に倒す
 * （トライアル利用済みの人に「7日間無料」を見せない）。
 * 資格チェックなし（Android等）は introPrice ベースの判定のまま
 */
export const resolveTrialLabel = (
  intro: IntroPriceLike | null | undefined,
  eligibility: TrialEligibilityLike,
): string | null => {
  const label = getFreeTrialLabel(intro);
  if (!label) return null;
  if (eligibility === null) return label;
  return eligibility === 'eligible' ? label : null;
};

/** 年額を月額×12と比べた割引率（%・四捨五入）。計算できないときは null */
export const getDiscountPercent = (
  monthlyPrice: number | null | undefined,
  annualPrice: number | null | undefined,
): number | null => {
  if (monthlyPrice == null || annualPrice == null) return null;
  if (!(monthlyPrice > 0) || !(annualPrice >= 0)) return null;
  const percent = Math.round((1 - annualPrice / (monthlyPrice * 12)) * 100);
  return percent > 0 ? percent : null;
};

/** 年額プランの1日あたり換算（日本円のみ。他通貨は小数の扱いが決めきれないので出さない） */
export const getAnnualPerDayLabel = (
  price: number | null | undefined,
  currencyCode: string | null | undefined,
): string | null => {
  if (price == null || !(price > 0) || currencyCode !== 'JPY') return null;
  return `1日あたり約${Math.round(price / 365)}円`;
};

/** 「¥980/月」形式 */
export const formatPlanPrice = (priceString: string, plan: PaywallPlan): string =>
  `${priceString}/${PLAN_PERIOD_SUFFIX[plan]}`;

/** 購入ボタンの文言 */
export const getPurchaseButtonLabel = (trialLabel: string | null): string =>
  trialLabel ? `まずは${trialLabel}無料で試す` : 'プレミアムを始める';

/**
 * 購入ボタン直下の1行。
 * トライアル後にいくらで自動更新されるか・いつでも解約できることを、押す直前に必ず見せる
 * （App Store 審査ガイドライン 3.1.2 の開示要件も兼ねる）。価格が未取得なら解約の一言だけ
 */
export const getRenewalNote = (args: {
  trialLabel: string | null;
  priceString: string | null;
  plan: PaywallPlan;
}): string => {
  const { trialLabel, priceString, plan } = args;
  const cancelNote = 'いつでも解約できます';
  if (!priceString) return cancelNote;
  const priceLabel = formatPlanPrice(priceString, plan);
  if (trialLabel) {
    return `${trialLabel}無料のあとは${priceLabel}で自動更新。${cancelNote}`;
  }
  return `${priceLabel}で自動更新。${cancelNote}`;
};
