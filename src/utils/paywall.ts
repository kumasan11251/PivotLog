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
  /** 割引が続く請求期間の数（前払いは1）。無い場合は1とみなす */
  cycles?: number;
  /** 「¥1,900」形式 */
  priceString?: string;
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
export const getFreeTrialLabel = (intro: IntroPriceLike | null | undefined, english = false): string | null => {
  if (!intro || intro.price !== 0) return null;
  const units = intro.periodNumberOfUnits;
  if (!Number.isFinite(units) || units <= 0) return null;
  if (english) {
    const unit = intro.periodUnit;
    if (!['DAY', 'WEEK', 'MONTH', 'YEAR'].includes(unit)) return null;
    const count = unit === 'WEEK' ? units * 7 : units;
    return `${count} ${unit === 'WEEK' ? 'day' : unit.toLowerCase()}${count === 1 ? '' : 's'}`;
  }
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
  english = false,
): string | null => {
  const label = getFreeTrialLabel(intro, english);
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

/** 有料の導入オファー（例：はじめの1年¥1,900）の表示用 */
export interface PaidIntroOffer {
  /** 「¥1,900」 */
  priceString: string;
  /** 「はじめの1年」 */
  periodLabel: string;
  /** 定価に対する割引の言い方（「半額」「30%オフ」）。計算できなければ null */
  discountLabel: string | null;
}

const PERIOD_UNIT_LABEL: Record<string, string> = {
  DAY: '日',
  WEEK: '週間',
  MONTH: 'ヶ月',
  YEAR: '年',
};

/**
 * 有料の導入オファーを読み取る。無料トライアル（price 0）・未設定・読めない形は null。
 * regularPrice は定価（割引の言い方の計算用）
 */
export const getPaidIntroOffer = (
  intro: IntroPriceLike | null | undefined,
  regularPrice: number | null | undefined,
): PaidIntroOffer | null => {
  if (!intro || !(intro.price > 0) || !intro.priceString) return null;
  const unitLabel = PERIOD_UNIT_LABEL[intro.periodUnit];
  const cycles = intro.cycles && intro.cycles > 0 ? intro.cycles : 1;
  const units = intro.periodNumberOfUnits * cycles;
  if (!unitLabel || !Number.isFinite(units) || units <= 0) return null;

  let discountLabel: string | null = null;
  if (regularPrice != null && regularPrice > intro.price) {
    // 前払いでない（毎月割引など）場合は1期間あたりの価格どうしで比べる
    const percent = Math.round((1 - intro.price / regularPrice) * 100);
    if (percent === 50) discountLabel = '半額';
    else if (percent > 0) discountLabel = `${percent}%オフ`;
  }
  return { priceString: intro.priceString, periodLabel: `はじめの${units}${unitLabel}`, discountLabel };
};

/** 「¥980/月」形式 */
export const formatPlanPrice = (priceString: string, plan: PaywallPlan, english = false): string =>
  english ? `${priceString}/${plan === 'annual' ? 'year' : 'month'}` :
  `${priceString}/${PLAN_PERIOD_SUFFIX[plan]}`;

/** 購入ボタンの文言 */
export const getPurchaseButtonLabel = (
  trialLabel: string | null,
  paidIntro: PaidIntroOffer | null = null,
  english = false,
): string => {
  if (english) {
    if (trialLabel) return `Try free for ${trialLabel}`;
    if (paidIntro) return `Start for ${paidIntro.priceString}`;
    return 'Start Premium';
  }
  if (trialLabel) return `まずは${trialLabel}無料で試す`;
  if (paidIntro) return `${paidIntro.periodLabel}を${paidIntro.priceString}で始める`;
  return 'プレミアムを始める';
};

/**
 * 購入ボタン直下の1行。
 * トライアル後にいくらで自動更新されるか・いつでも解約できることを、押す直前に必ず見せる
 * （App Store 審査ガイドライン 3.1.2 の開示要件も兼ねる）。価格が未取得なら解約の一言だけ
 */
export const getRenewalNote = (args: {
  trialLabel: string | null;
  priceString: string | null;
  plan: PaywallPlan;
  paidIntro?: PaidIntroOffer | null;
  english?: boolean;
}): string => {
  const { trialLabel, priceString, plan, paidIntro } = args;
  if (args.english) {
    if (!priceString) return 'Cancel anytime.';
    const price = formatPlanPrice(priceString, plan, true);
    const offer = trialLabel ? `Free for ${trialLabel}, then `
      : paidIntro ? `${paidIntro.priceString} for the first year, then ` : '';
    return `${offer}${price}. Renews automatically. Cancel anytime.`;
  }
  const cancelNote = 'いつでも解約できます';
  if (!priceString) return cancelNote;
  const priceLabel = formatPlanPrice(priceString, plan);
  if (trialLabel) {
    return `${trialLabel}無料のあとは${priceLabel}で自動更新。${cancelNote}`;
  }
  if (paidIntro) {
    return `${paidIntro.periodLabel}は${paidIntro.priceString}、そのあとは${priceLabel}で自動更新。${cancelNote}`;
  }
  return `${priceLabel}で自動更新。${cancelNote}`;
};

interface PurchaseTerms {
  identifier: string;
  price: number;
  priceString: string;
  currencyCode: string;
  introPrice: IntroPriceLike | null;
}

export const samePurchaseTerms = (shown: PurchaseTerms, current: PurchaseTerms): boolean => {
  const a = shown.introPrice;
  const b = current.introPrice;
  return shown.identifier === current.identifier && shown.currencyCode === current.currencyCode &&
    shown.price === current.price && shown.priceString === current.priceString &&
    a?.price === b?.price && a?.priceString === b?.priceString && a?.cycles === b?.cycles &&
    a?.periodUnit === b?.periodUnit && a?.periodNumberOfUnits === b?.periodNumberOfUnits;
};

// Called only for the verified single-cycle, half-price annual welcome offer.
// Keep RevenueCat’s localized price, including currency and decimal separators.
export function welcomeTerms(offer: PaidIntroOffer | null, english: boolean): PaidIntroOffer | null {
  return offer && english ? { ...offer, periodLabel: 'First year', discountLabel: '50% off' } : offer;
}
