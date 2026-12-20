import { useCopy } from '../i18n';
/**
 * 「年額・はじめの1年半額」（ウェルカムオファー）の表示判定
 *
 * - ホーム（source なし）: 今日より前に累計3日記録した無料ユーザー。始まった瞬間に1回だけペイウォールを自動で開く
 * - 無料枠を使い切った画面（source あり）: 記録日数を問わず始める。自動では開かない
 * - どこで始まっても1人1回・48時間で、期限は共通。ストア側で半額が買える状態のときだけ出す
 * 判定は `src/utils/welcomeOffer.ts`（テスト `npm run test:welcome-offer`）
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSubscription } from '../contexts/SubscriptionContext';
import { logAnalyticsEvent } from '../services/firebase/analytics';
import { resolveWelcomeOffer } from '../services/welcomeOffer';
import { useAuth } from '../contexts/AuthContext';
import type { PaywallSource } from '../constants/paywall';
import {
  canStartWelcomeOffer,
  isWelcomeOfferTrigger,
  countRecordedDaysBeforeToday,
  formatWelcomeOfferRemaining,
  shouldShowWelcomeOfferCard,
} from '../utils/welcomeOffer';
import type { WelcomeOfferState } from '../utils/welcomeOffer';
import { welcomeTerms, type PaidIntroOffer } from '../utils/paywall';

/** ホームで待つ上限（ストアの応答が遅いときはカードを出さないだけ） */
const AVAILABILITY_TIMEOUT_MS = 10000;
/** 残り時間の表示を更新する間隔 */
const TICK_MS = 60 * 1000;

interface UseWelcomeOfferParams {
  /** ホームが見えていて、記録日数の読み込みが済んでいる */
  enabled: boolean;
  /** ホーム以外で案内するときのきっかけ */
  source?: PaywallSource;
  totalDays?: number;
  hasTodayEntry?: boolean;
}

export const useWelcomeOffer = ({ enabled, source, totalDays = 0, hasTodayEntry = false }: UseWelcomeOfferParams) => {
  const { english } = useCopy();
  const { user } = useAuth();
  const { isPremium, isRevenueCatReady, isLoading: isSubscriptionLoading } = useSubscription();
  const [state, setState] = useState<WelcomeOfferState | null>(null);
  const [paidIntro, setPaidIntro] = useState<PaidIntroOffer | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const viewedLoggedRef = useRef(false);
  // このホームの表示中にオファーが始まった（＝半額の画面を1回だけ自動で開く）
  const [justStarted, setJustStarted] = useState(false);

  const daysBeforeToday = countRecordedDaysBeforeToday(totalDays, hasTodayEntry);

  // 別のアカウントの案内を引き継がない
  const uid = user?.uid;
  useEffect(() => {
    setState(null);
    setPaidIntro(null);
    setJustStarted(false);
  }, [uid]);

  useEffect(() => {
    if (!enabled || !uid || !isRevenueCatReady || isSubscriptionLoading || isPremium) return;
    let cancelled = false;
    const mayStart = source ? isWelcomeOfferTrigger(source)
      : canStartWelcomeOffer({ daysBeforeToday, isPremium, state: null });
    void resolveWelcomeOffer({
      mayStart, isPremium, timeoutMs: AVAILABILITY_TIMEOUT_MS, isCurrent: () => !cancelled,
    }).then(result => {
      if (!result) return;
      if (result.started) {
        logAnalyticsEvent('welcome_offer_started', source ? { source } : { source: 'home', days_before_today: daysBeforeToday });
      }
      if (cancelled) return;
      if (result.started) setJustStarted(!source);
      setPaidIntro(result.paidIntro);
      setState(result.state);
      setNow(Date.now());
    }).catch(error => console.warn('[useWelcomeOffer] 表示判定に失敗:', error));
    return () => { cancelled = true; };
  }, [enabled, source, isSubscriptionLoading, isRevenueCatReady, isPremium, daysBeforeToday, uid]);

  const visible = paidIntro !== null && shouldShowWelcomeOfferCard(state, isPremium, now);

  // 残り時間を1分ごとに更新（期限を過ぎたらカードが消える）
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [visible]);

  useEffect(() => {
    if (!visible || viewedLoggedRef.current) return;
    viewedLoggedRef.current = true;
    logAnalyticsEvent('welcome_offer_card_viewed', source ? { source } : { source: 'home', days_before_today: daysBeforeToday });
  }, [visible, daysBeforeToday, source]);

  const markAutoOpened = useCallback(() => setJustStarted(false), []);

  return {
    visible,
    shouldAutoOpen: visible && justStarted,
    markAutoOpened,
    daysBeforeToday,
    paidIntro: welcomeTerms(paidIntro, english),
    remainingLabel: formatWelcomeOfferRemaining(state, now, english),
  };
};
