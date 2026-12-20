/**
 * やりたいことの「次の一歩」の AI の案
 *
 * - AI 機能に同意していて、ログインしているときだけ呼ぶ（未同意では送信しない）
 * - 同じやりたいこと・同じ一歩の数なら、アプリを開いている間は前の案を使い回す（シートを開くたびに呼ばない）
 * - 失敗したら null（画面から再試行できる）
 * - 1日の上限（Function 側で30回）に当たったら、その日はもう呼ばず、isWishStepLimitReached() で知らせる
 */
import { getCurrentUser } from './firebase/auth';
import { suggestWishStepViaCloudFunctions } from './firebase/functions';
import { loadAIConsent } from '../utils/storage';
import { MAX_WISH_STEP_LENGTH } from '../types/note';
import { CURRENT_CONSENT_VERSION } from '../types/aiConsent';

export interface WishStepSuggestionInput {
  locale?: 'ja' | 'en';
  title: string;
  targetAge: number | null;
  currentAge: number | null;
  /** これまでの一歩の言葉（古い順） */
  recentSteps: string[];
}

const cache = new Map<string, string>();
const keyOf = (uid: string, input: WishStepSuggestionInput) =>
  JSON.stringify([uid, input.locale ?? 'ja', input.currentAge, input.title.trim(), input.targetAge, input.recentSteps.slice(-5)]);

export type WishStepAccess = 'allowed' | 'signedOut' | 'needsConsent' | 'outdated' | 'disabled' | 'unavailable';

export const getWishStepAccess = async (): Promise<WishStepAccess> => {
  const uid = getCurrentUser()?.uid;
  if (!uid) return 'signedOut';
  try {
    const consent = await loadAIConsent();
    if (getCurrentUser()?.uid !== uid) return 'unavailable';
    if (!consent) return 'needsConsent';
    if (!consent.hasConsented) return 'disabled';
    return consent.version >= CURRENT_CONSENT_VERSION ? 'allowed' : 'outdated';
  } catch {
    return 'unavailable';
  }
};

/** 1日の上限に当たった日（YYYY-MM-DD）。日付が変われば、また呼べる */
// Match the callable's JST quota day, independent of display language and device time zone.
export const wishStepQuotaDay = (now = Date.now()) => new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
const limitReachedOn = new Map<string, string>();

/** 今日はもう案を出せない（1日の上限に当たった）か */
export const isWishStepLimitReached = (): boolean => limitReachedOn.get(getCurrentUser()?.uid ?? '') === wishStepQuotaDay();

/** 同じ入力ですでに見せた案（「別の案」で重ならないように Function に渡す） */
const shown = new Map<string, string[]>();

/** 次の一歩の案を1つもらう。refresh=true なら、これまで見せた案とは違う案を出し直す */
export const fetchWishStepSuggestion = async (
  input: WishStepSuggestionInput,
  refresh = false
): Promise<string | null> => {
  if (!input.title.trim()) return null;
  const uid = getCurrentUser()?.uid;
  if (!uid || (await getWishStepAccess()) !== 'allowed' || getCurrentUser()?.uid !== uid) return null;
  const key = keyOf(uid, input);
  if (!refresh && cache.has(key)) return cache.get(key)!;
  if (isWishStepLimitReached()) return null;
  try {
    const step = await suggestWishStepViaCloudFunctions({
      locale: input.locale ?? 'ja',
      title: input.title.trim(),
      targetAge: input.targetAge,
      currentAge: input.currentAge,
      recentSteps: input.recentSteps.slice(-5),
      avoid: refresh ? (shown.get(key) ?? []).slice(-5) : [],
    });
    if (typeof step !== 'string' || !step.trim() || step.length > MAX_WISH_STEP_LENGTH || getCurrentUser()?.uid !== uid) return null;
    cache.set(key, step);
    shown.set(key, [...(shown.get(key) ?? []).filter((s) => s !== step), step]);
    return step;
  } catch (error) {
    // サーバーが返す details.code で上限を見分ける
    const code = (error as { details?: { code?: string } }).details?.code;
    if (code === 'DAILY_LIMIT_REACHED') {
      const day = (error as { details?: { day?: unknown } }).details?.day;
      limitReachedOn.set(uid, typeof day === 'string' ? day : wishStepQuotaDay());
      return null;
    }
    console.warn('[wishStepSuggestion] failed:', error);
    return null;
  }
};
