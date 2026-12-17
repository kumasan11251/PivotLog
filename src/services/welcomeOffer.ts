/**
 * ウェルカムオファー（年額・はじめの1年半額）の状態の保存と、ストア側の準備確認
 *
 * 状態は Firestore `users/{uid}/settings/welcomeOffer` が正。端末には
 * `@pivot_log_welcome_offer_{uid}` にキャッシュする（ペイウォールを開いたときにすぐ読めるように）。
 * 始めるときは必ずサーバーを読んでから書く（入れ直し・別端末で48時間を延ばさないため）。
 * サーバーに書けなかったら始めない（オフライン中に始めて、あとで二重に出さないため）。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, doc, getDocFromServer, getFirestore, runTransaction } from '@react-native-firebase/firestore';
import { COLLECTIONS } from './firebase/config';
import { getCurrentUser } from './firebase/auth';
import { loadPaywallOffers } from './revenueCat/paywallOffers';
import type { PaywallOffers } from './revenueCat/paywallOffers';
import { getPaidIntroOffer } from '../utils/paywall';
import type { PaidIntroOffer } from '../utils/paywall';
import {
  WELCOME_OFFER_OFFERING_ID,
  createWelcomeOfferState,
  parseWelcomeOfferState,
  getWelcomeOfferPhase,
  isHalfPriceYear,
} from '../utils/welcomeOffer';
import type { WelcomeOfferState } from '../utils/welcomeOffer';

const LOCAL_KEY_PREFIX = '@pivot_log_welcome_offer_';
const SETTINGS_DOC_ID = 'welcomeOffer';
/** 壊れた保存値は「もう出し終わった」とみなす（二度出さない） */
const FINISHED_STATE: WelcomeOfferState = {
  firstShownAt: new Date(0).toISOString(),
  expiresAt: new Date(0).toISOString(),
};

const normalize = (value: unknown): WelcomeOfferState | null => {
  const parsed = parseWelcomeOfferState(value);
  return parsed === 'invalid' ? FINISHED_STATE : parsed;
};

const getUid = (): string | null => getCurrentUser()?.uid ?? null;

const getDocRef = (uid: string) =>
  doc(collection(doc(getFirestore(), COLLECTIONS.USERS, uid), COLLECTIONS.SETTINGS), SETTINGS_DOC_ID);

/** 端末のキャッシュを読む（未保存・未ログインは null） */
export async function loadLocalWelcomeOfferState(): Promise<WelcomeOfferState | null> {
  const uid = getUid();
  if (!uid) return null;
  try {
    const raw = await AsyncStorage.getItem(`${LOCAL_KEY_PREFIX}${uid}`);
    return raw ? normalize(JSON.parse(raw)) : null;
  } catch (error) {
    console.warn('[welcomeOffer] 端末の状態の読み込みに失敗:', error);
    return null;
  }
}

async function saveLocal(uid: string, state: WelcomeOfferState): Promise<void> {
  try {
    await AsyncStorage.setItem(`${LOCAL_KEY_PREFIX}${uid}`, JSON.stringify(state));
  } catch (error) {
    console.warn('[welcomeOffer] 端末への保存に失敗:', error);
  }
}

/**
 * サーバーの状態を読む。読めなかったら 'unavailable'（このときは始めない）。
 * 読めたら端末のキャッシュも合わせる
 */
async function fetchWelcomeOfferState(): Promise<WelcomeOfferState | null | 'unavailable'> {
  const uid = getUid();
  if (!uid) return 'unavailable';
  try {
    const snapshot = await getDocFromServer(getDocRef(uid));
    const state = normalize(snapshot.data() ?? null);
    if (state) await saveLocal(uid, state);
    return state;
  } catch (error) {
    console.warn('[welcomeOffer] サーバーの状態の読み込みに失敗:', error);
    return 'unavailable';
  }
}

export interface WelcomeOfferAvailability {
  offers: PaywallOffers;
  /** キャンペーン用の年額パッケージに付いた初年度価格 */
  paidIntro: PaidIntroOffer;
}

/**
 * ストア側でキャンペーンが買える状態かを確かめる。
 * Offering が無い（ストア設定前）・年額に有料の導入オファーが無い・iOSで導入オファーの資格が無い
 * （過去にトライアルを使った等）ときは null。null の人にはカードを出さない
 */
async function loadWelcomeOfferAvailability(timeoutMs?: number): Promise<WelcomeOfferAvailability | null> {
  try {
    const offers = await loadPaywallOffers({ offeringId: WELCOME_OFFER_OFFERING_ID, timeoutMs });
    const annual = offers.annual;
    if (!annual || !isHalfPriceYear(annual.product.introPrice, annual.product.price)) return null;
    const paidIntro = getPaidIntroOffer(annual.product.introPrice, annual.product.price);
    if (!paidIntro) return null;
    // iOS は資格チェック済み（Android はストアが資格のある特典しか返さないので introPrice があれば買える）
    if (offers.eligibility && offers.eligibility[annual.product.identifier] !== 'eligible') return null;
    return { offers, paidIntro };
  } catch (error) {
    if (__DEV__) console.warn('[welcomeOffer] キャンペーンのプランを取得できません:', error);
    return null;
  }
}

/** 全入口で同じ期限を共有する。複数画面・複数端末が同時に開始しても先着の時刻を保持する。 */
export async function resolveWelcomeOffer({
  mayStart, isPremium, timeoutMs, isCurrent,
}: {
  mayStart: boolean;
  isPremium: boolean;
  timeoutMs: number;
  isCurrent: () => boolean;
}) {
  const uid = getUid();
  if (!uid || isPremium) return null;
  const valid = () => isCurrent() && getUid() === uid;
  let state = await loadLocalWelcomeOfferState();
  if (!valid()) return null;
  if (!state) {
    // 初めて使う端末では、開始条件に関係なく他端末で始まった期限を復元する。
    const remote = await fetchWelcomeOfferState();
    if (!valid() || remote === 'unavailable') return null;
    if (!remote && !mayStart) return null;
    state = remote;
  }
  if (state && getWelcomeOfferPhase(state, Date.now()) !== 'active') return null;

  const availability = await loadWelcomeOfferAvailability(timeoutMs);
  if (!availability || !valid()) return null;
  let started = false;
  if (!state) {
    try {
      const ref = getDocRef(uid);
      const result = await runTransaction(getFirestore(), async transaction => {
        const existing = normalize((await transaction.get(ref)).data() ?? null);
        if (existing) return { state: existing, started: false };
        if (!valid()) return null;
        const created = createWelcomeOfferState(Date.now());
        transaction.set(ref, { ...created, updatedAt: created.firstShownAt });
        return { state: created, started: true };
      });
      if (!result) return null;
      state = result.state;
      started = result.started;
      await saveLocal(uid, state);
    } catch (error) {
      console.warn('[welcomeOffer] 開始の保存に失敗:', error);
      return null;
    }
  }
  if (!valid() || getWelcomeOfferPhase(state, Date.now()) !== 'active') return null;
  return { ...availability, state, started };
}
