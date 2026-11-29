/**
 * ペイウォール用プラン情報（月額・年額パッケージ＋トライアル資格）の取得と先読みキャッシュ
 *
 * ペイウォールを開くたびにオファリング取得と資格チェック（最大5秒）を待つと
 * 「プランを読み込み中…」の空白で離脱されるため、SubscriptionContext が
 * 無料ユーザーの状態確定時に先読みしておき、画面側はキャッシュがあれば即表示する。
 */
import { Platform } from 'react-native';
import Purchases from 'react-native-purchases';
import { ensureInitialized, getOfferings, getTrialEligibility } from './index';
import type { PurchasesPackage, TrialEligibilityStatus } from './index';

export type PaywallOffersFailureReason =
  | 'sdk_not_ready'
  | 'billing_unavailable'
  | 'no_current'
  | 'no_offering'
  | 'timeout'
  | 'error';

export interface PaywallOffers {
  monthly: PurchasesPackage | null;
  annual: PurchasesPackage | null;
  /** product ID → トライアル資格（iOSのみ。Androidは null で introPrice ベース判定に委ねる） */
  eligibility: Record<string, TrialEligibilityStatus> | null;
  /** 取得した Offering の識別子（current のときは null） */
  offeringId: string | null;
  fetchedAt: number;
}

export class PaywallOffersError extends Error {
  readonly reason: PaywallOffersFailureReason;

  constructor(reason: PaywallOffersFailureReason, cause?: unknown) {
    super(`ペイウォールのプラン取得に失敗: ${reason}`);
    this.name = 'PaywallOffersError';
    this.reason = reason;
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

/** キャッシュの有効期間。価格やIntro Offerの変更は次回起動か30分後に反映される */
const CACHE_TTL_MS = 30 * 60 * 1000;

/** Offering ごとのキャッシュ（current は '' をキーにする） */
const cache = new Map<string, PaywallOffers>();
const inflight = new Map<string, Promise<PaywallOffers>>();

const cacheKey = (offeringId: string | null | undefined): string => offeringId ?? '';

/**
 * Google Play の課金が使えない端末（Playストア無しのエミュレーター等）かを先に確かめる。
 * getOfferings を呼ぶと SDK 側が console.error を出すため、先読みでは呼ばずに済ませる
 */
async function isBillingUnavailable(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return !(await Purchases.canMakePayments());
  } catch {
    return false; // 判定できないときは通常の取得に進む（失敗すれば 'error' として記録される）
  }
}

async function fetchPaywallOffers(offeringId: string | null): Promise<PaywallOffers> {
  if (!(await ensureInitialized())) throw new PaywallOffersError('sdk_not_ready');
  if (await isBillingUnavailable()) throw new PaywallOffersError('billing_unavailable');

  let offerings;
  try {
    offerings = await getOfferings();
  } catch (error) {
    throw new PaywallOffersError('error', error);
  }
  if (offerings === null) throw new PaywallOffersError('sdk_not_ready');
  const offering = offeringId ? offerings.all[offeringId] : offerings.current;
  if (!offering) throw new PaywallOffersError(offeringId ? 'no_offering' : 'no_current');

  const monthly = offering.availablePackages.find((pkg) => pkg.packageType === 'MONTHLY') ?? null;
  const annual = offering.availablePackages.find((pkg) => pkg.packageType === 'ANNUAL') ?? null;
  const productIds = [monthly, annual]
    .filter((pkg): pkg is PurchasesPackage => pkg != null)
    .map((pkg) => pkg.product.identifier);
  // getTrialEligibility は iOS では失敗時も必ずマップを返す（全 'error'）ので、ここで throw されることはない
  const eligibility = productIds.length > 0 ? await getTrialEligibility(productIds) : null;

  return { monthly, annual, eligibility, offeringId, fetchedAt: Date.now() };
}

/** 有効なキャッシュがあれば返す（期限切れは null）。offeringId を省くと current */
export function getCachedPaywallOffers(offeringId?: string | null): PaywallOffers | null {
  const cached = cache.get(cacheKey(offeringId));
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached;
  return null;
}

/**
 * プラン情報を返す。有効なキャッシュがあれば即解決、なければ取得（同時呼び出しは1本にまとめる）。
 * timeoutMs を超えたら PaywallOffersError('timeout') で reject する（取得自体は裏で続き、成功すればキャッシュされる）
 */
export function loadPaywallOffers(options?: {
  force?: boolean;
  timeoutMs?: number;
  /** 取得する Offering（省くと current） */
  offeringId?: string | null;
}): Promise<PaywallOffers> {
  const offeringId = options?.offeringId ?? null;
  const key = cacheKey(offeringId);
  if (!options?.force) {
    const cached = getCachedPaywallOffers(offeringId);
    if (cached) return Promise.resolve(cached);
  }
  const startFetch = (): Promise<PaywallOffers> => {
    const started = fetchPaywallOffers(offeringId)
      .then((result) => {
        cache.set(key, result);
        return result;
      })
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, started);
    return started;
  };
  const request = inflight.get(key) ?? startFetch();
  const timeoutMs = options?.timeoutMs;
  if (!timeoutMs) return request;

  return new Promise<PaywallOffers>((resolve, reject) => {
    const timer = setTimeout(() => reject(new PaywallOffersError('timeout')), timeoutMs);
    request.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** 先読み（失敗は握りつぶす。ペイウォールを開いたときに改めて取得・エラー表示する） */
export function prefetchPaywallOffers(): void {
  if (getCachedPaywallOffers()) return;
  loadPaywallOffers().catch((error) => {
    if (__DEV__) {
      console.warn('[RevenueCat] ペイウォールのプラン先読みに失敗（画面表示時に再取得します）:', error);
    }
  });
}

/** ユーザー切り替え・購入後など、資格や表示内容が変わりうるときに呼ぶ */
export function clearPaywallOffersCache(): void {
  cache.clear();
}
