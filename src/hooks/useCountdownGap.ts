/**
 * ホームの「前回からの差分」演出
 * - ホームが見えるようになった瞬間（起動・画面復帰・タブ復帰・アプリ復帰）に、前回ホームを見ていた時刻を読む
 * - 間隔が十分空いていれば、前回の残り時間から今の値まで数字を減らし、1行の文言を出して消す
 * - 「最後に見ていた瞬間」から数えるため、見ているあいだは15秒ごとに印を更新し、画面遷移・タブ切替で離れるときにも保存する
 *   （Android ではバックグラウンド中に JS が止まり、切り替えイベントが復帰後に届くことがあるので、その時刻は使わない）
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { logAnalyticsEvent } from '../services/firebase/analytics';
import { calculateTimeLeftAt, type TimeLeft } from '../utils/timeCalculations';
import {
  getCountdownGapCaption,
  getCountdownGapLevel,
  parseLastCountdownView,
} from '../utils/countdownGap';

/** 最後にホームのカウントダウンを見ていた時刻（ミリ秒）。端末単位・同期なし */
const LAST_COUNTDOWN_VIEW_KEY = '@pivot_log_last_countdown_view';

/** 数字が前回の値から今の値まで減るのにかける時間 */
const COUNT_DURATION_MS = 1500;
const CAPTION_FADE_IN_MS = 400;
const CAPTION_HOLD_MS = 3600;
const CAPTION_FADE_OUT_MS = 600;
/** 見ているあいだに「まだ見ている」印を更新する間隔 */
const HEARTBEAT_MS = 15 * 1000;
/** 印がこれ以上途切れていたら、アプリが止まっていた（離れていた）とみなす */
const SUSPEND_DETECT_MS = 60 * 1000;

const saveLastCountdownView = async (ms: number) => {
  try {
    await AsyncStorage.setItem(LAST_COUNTDOWN_VIEW_KEY, String(ms));
  } catch (error) {
    console.warn('[useCountdownGap] 時刻の保存に失敗:', error);
  }
};

interface UseCountdownGapParams {
  /** ホームがスタック上で最前面かつホームタブが選ばれている */
  isVisible: boolean;
  birthday: string | null;
  targetLifespan: number;
}

interface UseCountdownGapResult {
  /** 演出中だけ値が入る。null のときは通常の残り時間を出す */
  animatedTimeLeft: TimeLeft | null;
  /** 演出中の1行。null のときは出さない */
  caption: string | null;
  /** 1行の表示（0→1→0）。高さのアニメーションにも使う */
  captionProgress: Animated.Value;
}

export const useCountdownGap = ({
  isVisible,
  birthday,
  targetLifespan,
}: UseCountdownGapParams): UseCountdownGapResult => {
  const [animatedTimeLeft, setAnimatedTimeLeft] = useState<TimeLeft | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const captionProgress = useMemo(() => new Animated.Value(0), []);
  // 最後にホームが見えていたと確認できた時刻（このプロセス内。無ければ保存値から読む）
  const lastSeenRef = useRef<number | null>(null);

  const isShowing = isVisible && !!birthday && targetLifespan > 0;

  useEffect(() => {
    if (!isShowing || !birthday) return;
    let disposed = false;
    let isReady = false;
    let isPaused = AppState.currentState !== 'active';
    let runId = 0;
    let rafId: number | null = null;

    const stopShow = () => {
      runId += 1;
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = null;
      captionProgress.stopAnimation();
      captionProgress.setValue(0);
      setCaption(null);
      setAnimatedTimeLeft(null);
    };

    const markSeen = (now: number) => {
      lastSeenRef.current = now;
      saveLastCountdownView(now);
    };

    const showGap = async (fromMs: number, now: number) => {
      const gapMs = now - fromMs;
      const level = getCountdownGapLevel(gapMs);
      const nextCaption = getCountdownGapCaption(gapMs);
      if (level === 'none' || !nextCaption) return;

      stopShow();
      const myRun = runId;
      const isCurrent = () => !disposed && myRun === runId;

      logAnalyticsEvent('countdown_gap_shown', {
        level,
        gap_days: Math.floor(gapMs / (1000 * 60 * 60 * 24)),
      });

      setCaption(nextCaption);
      Animated.sequence([
        Animated.timing(captionProgress, { toValue: 1, duration: CAPTION_FADE_IN_MS, useNativeDriver: false }),
        Animated.delay(CAPTION_HOLD_MS),
        Animated.timing(captionProgress, { toValue: 0, duration: CAPTION_FADE_OUT_MS, useNativeDriver: false }),
      ]).start(({ finished }) => {
        if (finished && isCurrent()) setCaption(null);
      });

      // 「視差効果を減らす」がオンの人には、数字は動かさず1行だけ出す
      const reduceMotion = await AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
      if (!isCurrent() || reduceMotion) return;

      const startedAt = Date.now();
      const step = () => {
        if (!isCurrent()) return;
        const t = Math.min(1, (Date.now() - startedAt) / COUNT_DURATION_MS);
        if (t >= 1) {
          rafId = null;
          setAnimatedTimeLeft(null);
          return;
        }
        // 最初に大きく減って、今の値にゆっくり着地する
        const eased = 1 - Math.pow(1 - t, 3);
        const at = fromMs + (Date.now() - fromMs) * eased;
        setAnimatedTimeLeft(calculateTimeLeftAt(birthday, targetLifespan, new Date(at)));
        rafId = requestAnimationFrame(step);
      };
      step();
    };

    /** 最後に見ていた時刻から今までの差分を判定し、見ている印を今に更新する */
    const checkGap = (now: number) => {
      const last = lastSeenRef.current;
      markSeen(now);
      if (last != null) showGap(last, now);
    };

    (async () => {
      if (lastSeenRef.current == null) {
        try {
          lastSeenRef.current = parseLastCountdownView(
            await AsyncStorage.getItem(LAST_COUNTDOWN_VIEW_KEY),
            Date.now(),
          );
        } catch (error) {
          console.warn('[useCountdownGap] 時刻の読み込みに失敗:', error);
        }
      }
      if (disposed) return;
      isReady = true;
      if (!isPaused) checkGap(Date.now());
    })();

    // 見ているあいだは定期的に印を更新する。バックグラウンドへの切り替えイベントは
    // 処理が止まっている都合で「戻ってきた後」に届くことがあり、その時刻は当てにならないため
    const heartbeat = setInterval(() => {
      if (!isReady || isPaused) return;
      const now = Date.now();
      const last = lastSeenRef.current;
      // 印が大きく途切れている＝アプリが止まっていた。戻ってきたとみなす
      if (last != null && now - last > SUSPEND_DETECT_MS) {
        checkGap(now);
        return;
      }
      markSeen(now);
    }, HEARTBEAT_MS);

    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        isPaused = true;
        return;
      }
      if (!isPaused) return;
      isPaused = false;
      if (isReady) checkGap(Date.now());
    });

    return () => {
      disposed = true;
      clearInterval(heartbeat);
      subscription.remove();
      stopShow();
      // 画面遷移・タブ切替で見えなくなった（背景中なら最後の印のまま）
      if (isReady && !isPaused) markSeen(Date.now());
    };
  }, [isShowing, birthday, targetLifespan, captionProgress]);

  return { animatedTimeLeft, caption, captionProgress };
};
