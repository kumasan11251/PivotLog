/**
 * ウェルカムオファー（年額・はじめの1年半額）の状態の保存と、ストア側の準備確認
 *
 * 状態は Firestore `users/{uid}/settings/welcomeOffer` が正。端末には
 * `@pivot_log_welcome_offer_{uid}` にキャッシュする（ペイウォールを開いたときにすぐ読めるように）。
 * 始めるときは必ずサーバーを読んでから書く（入れ直し・別端末で48時間を延ばさないため）。
 * サーバーに書けなかったら始めない（オフライン中に始めて、あとで二重に出さないため）。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { collection, doc, getDoc, getFirestore, setDoc } from '@react-native-firebase/firestore';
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
} from '../utils/welcomeOffer';
import type { WelcomeOfferState } from '../utils/welcomeOffer';

const LOCAL_KEY_PREFIX = '@pivot_log_welcome_offer_';
const SETTINGS_DOC_ID = 'welcomeOffer';
/** 壊れた保存値は「もう出し終わった」とみなす（二度出さない） */
const FINISHED_STATE: WelcomeOfferState = {
  firstShownAt: new Date(0).toISOString(),
  expiresAt: new Date(0).toISOString(),
  dismissedAt: null,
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
export async function fetchWelcomeOfferState(): Promise<WelcomeOfferState | null | 'unavailable'> {
  const uid = getUid();
  if (!uid) return 'unavailable';
  try {
    const snapshot = await getDoc(getDocRef(uid));
    const state = normalize(snapshot.data() ?? null);
    if (state) await saveLocal(uid, state);
    return state;
  } catch (error) {
    console.warn('[welcomeOffer] サーバーの状態の読み込みに失敗:', error);
    return 'unavailable';
  }
}

/** オファーを始める（初めてカードを見たとき）。サーバーに書けなかったら null */
export async function startWelcomeOffer(now: number): Promise<WelcomeOfferState | null> {
  const uid = getUid();
  if (!uid) return null;
  const state = createWelcomeOfferState(now);
  try {
    await setDoc(getDocRef(uid), { ...state, updatedAt: new Date(now).toISOString() });
  } catch (error) {
    console.warn('[welcomeOffer] オファー開始の保存に失敗（今回は出さない）:', error);
    return null;
  }
  await saveLocal(uid, state);
  return state;
}

/** ホームのカードを閉じる（期限まではペイウォールで半額を出し続ける） */
export async function dismissWelcomeOfferCard(
  state: WelcomeOfferState,
  now: number,
): Promise<WelcomeOfferState> {
  const next: WelcomeOfferState = { ...state, dismissedAt: new Date(now).toISOString() };
  const uid = getUid();
  if (!uid) return next;
  await saveLocal(uid, next);
  try {
    await setDoc(getDocRef(uid), { dismissedAt: next.dismissedAt, updatedAt: new Date(now).toISOString() }, { merge: true });
  } catch (error) {
    // 閉じた印は端末にあれば十分（別端末でまたカードが出るだけ）
    console.warn('[welcomeOffer] カードを閉じた印の保存に失敗:', error);
  }
  return next;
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
export async function loadWelcomeOfferAvailability(timeoutMs?: number): Promise<WelcomeOfferAvailability | null> {
  try {
    const offers = await loadPaywallOffers({ offeringId: WELCOME_OFFER_OFFERING_ID, timeoutMs });
    const annual = offers.annual;
    if (!annual) return null;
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
