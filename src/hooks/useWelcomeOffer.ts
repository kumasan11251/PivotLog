/**
 * ホームの「年額・はじめの1年半額」カード（ウェルカムオファー）の表示判定
 *
 * - 今日より前に累計3日記録した無料ユーザーに、1人1回だけ出す（アップデート前から続けている人も対象）
 * - 初めて見た時刻から48時間。期限内はホームのいちばん上にずっと出す（閉じるボタンは置かない）
 * - 始まった瞬間に1回だけ、半額のペイウォールを画面いっぱいに自動で開く（shouldAutoOpen）
 * - ストア側のキャンペーンが買える状態（RevenueCat の `welcome_half` Offering ＋年額の導入オファー）のときだけ
 * 判定は `src/utils/welcomeOffer.ts`（テスト `npm run test:welcome-offer`）
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSubscription } from '../contexts/SubscriptionContext';
import { logAnalyticsEvent } from '../services/firebase/analytics';
import {
  fetchWelcomeOfferState,
  loadLocalWelcomeOfferState,
  loadWelcomeOfferAvailability,
  startWelcomeOffer,
} from '../services/welcomeOffer';
import {
  canStartWelcomeOffer,
  countRecordedDaysBeforeToday,
  formatWelcomeOfferRemaining,
  shouldShowWelcomeOfferCard,
} from '../utils/welcomeOffer';
import type { WelcomeOfferState } from '../utils/welcomeOffer';
import type { PaidIntroOffer } from '../utils/paywall';

/** ホームで待つ上限（ストアの応答が遅いときはカードを出さないだけ） */
const AVAILABILITY_TIMEOUT_MS = 10000;
/** 残り時間の表示を更新する間隔 */
const TICK_MS = 60 * 1000;

interface UseWelcomeOfferParams {
  /** ホームが見えていて、記録日数の読み込みが済んでいる */
  enabled: boolean;
  totalDays: number;
  hasTodayEntry: boolean;
}

export const useWelcomeOffer = ({ enabled, totalDays, hasTodayEntry }: UseWelcomeOfferParams) => {
  const { isPremium, isLoading: isSubscriptionLoading } = useSubscription();
  const [state, setState] = useState<WelcomeOfferState | null>(null);
  const [paidIntro, setPaidIntro] = useState<PaidIntroOffer | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const viewedLoggedRef = useRef(false);
  // このホームの表示中にオファーが始まった（＝半額の画面を1回だけ自動で開く）
  const [justStarted, setJustStarted] = useState(false);

  const daysBeforeToday = countRecordedDaysBeforeToday(totalDays, hasTodayEntry);

  useEffect(() => {
    if (!enabled || isSubscriptionLoading || isPremium) return;
    let cancelled = false;
    (async () => {
      try {
        let current = await loadLocalWelcomeOfferState();
        if (!current) {
          if (!canStartWelcomeOffer({ daysBeforeToday, isPremium, state: null })) return;
          // 入れ直し・別端末で始めていないかをサーバーで確かめてから始める
          const server = await fetchWelcomeOfferState();
          if (cancelled || server === 'unavailable') return;
          current = server;
        }
        const checkNow = Date.now();
        if (current && !shouldShowWelcomeOfferCard(current, isPremium, checkNow)) {
          if (!cancelled) setState(current);
          return;
        }

        const availability = await loadWelcomeOfferAvailability(AVAILABILITY_TIMEOUT_MS);
        if (cancelled || !availability) return;

        if (!current) {
          current = await startWelcomeOffer(Date.now());
          if (cancelled || !current) return;
          logAnalyticsEvent('welcome_offer_started', { days_before_today: daysBeforeToday });
          setJustStarted(true);
        }
        setPaidIntro(availability.paidIntro);
        setState(current);
        setNow(Date.now());
      } catch (error) {
        console.warn('[useWelcomeOffer] 表示判定に失敗:', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, isSubscriptionLoading, isPremium, daysBeforeToday]);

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
    logAnalyticsEvent('welcome_offer_card_viewed', { days_before_today: daysBeforeToday });
  }, [visible, daysBeforeToday]);

  const markAutoOpened = useCallback(() => setJustStarted(false), []);

  return {
    visible,
    shouldAutoOpen: visible && justStarted,
    markAutoOpened,
    daysBeforeToday,
    paidIntro,
    remainingLabel: formatWelcomeOfferRemaining(state, now),
  };
};
