/**
 * ホームの「残りの時間」「人生の進捗」カードを、その日最初だけぼかす
 * - 1日の最初にホームを見たときだけぼかし、タップでめくると、その日はもうぼかさない
 * - どちらかのカードをめくれば両方晴れる（1日1回の小さな儀式として扱う）
 * - 判定は `src/utils/lifeCardsVeil.ts`
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Animated } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { logAnalyticsEvent } from '../services/firebase/analytics';
import { decideLifeCardsVeil, parseRevealedDate, type LifeCardsVeilDecision } from '../utils/lifeCardsVeil';

/** 最後にカードをめくった日（`YYYY-MM-DD`）。端末単位・同期なし */
const LIFE_CARDS_REVEALED_KEY = '@pivot_log_life_cards_revealed';

/** タップでめくったときに、ぼかしが晴れるまでの時間 */
const REVEAL_DURATION_MS = 600;
/** 読み込み中に念のためかけていたぼかしを、不要と分かって外すまでの時間 */
const SETTLE_DURATION_MS = 200;

// 画面を出し直すたびに読み込み待ちのぼかしが一瞬出ないよう、プロセス内で覚えておく（undefined = 未読込）
let cachedRevealedDate: string | null | undefined;

const saveRevealedDate = async (date: string) => {
  try {
    await AsyncStorage.setItem(LIFE_CARDS_REVEALED_KEY, date);
  } catch (error) {
    console.warn('[useLifeCardsVeil] めくった日の保存に失敗:', error);
  }
};

/** 読み込み中も、念のためぼかしておく（数字が見えてからぼけるのを避ける） */
const isVeiledDecision = (decision: LifeCardsVeilDecision | 'pending') =>
  decision === 'pending' || decision === 'veiled';

interface UseLifeCardsVeilParams {
  /** 1日の開始時刻を反映した今日 */
  today: string;
  /** 1日の開始時刻の読み込みが済んでいる */
  isDayStartHourLoaded: boolean;
  /** 記録日数を読み込み中 */
  isStreakLoading: boolean;
  totalDays: number;
}

interface UseLifeCardsVeilResult {
  /** ぼかしを重ねる（めくった直後の晴れていく途中も含む） */
  isVeilShown: boolean;
  /** タップでめくれる状態（案内を出し、ヘッダーの切替ボタンもめくる動きにする） */
  isVeiled: boolean;
  /** ぼかしの濃さ（1=ぼかし、0=晴れた） */
  veilProgress: Animated.Value;
  reveal: () => void;
}

export const useLifeCardsVeil = ({
  today,
  isDayStartHourLoaded,
  isStreakLoading,
  totalDays,
}: UseLifeCardsVeilParams): UseLifeCardsVeilResult => {
  const [revealedDate, setRevealedDate] = useState<string | null | undefined>(cachedRevealedDate);
  // 記録日数は日記保存のたびに読み直しで isLoading に戻るため、一度読めたら以後は確定扱いにする
  const [isTotalKnown, setIsTotalKnown] = useState(false);
  if (!isStreakLoading && !isTotalKnown) setIsTotalKnown(true);

  useEffect(() => {
    if (revealedDate !== undefined) return;
    let cancelled = false;
    (async () => {
      let value: string | null = null;
      try {
        value = parseRevealedDate(await AsyncStorage.getItem(LIFE_CARDS_REVEALED_KEY));
      } catch (error) {
        console.warn('[useLifeCardsVeil] めくった日の読み込みに失敗:', error);
      }
      cachedRevealedDate = value;
      if (!cancelled) setRevealedDate(value);
    })();
    return () => {
      cancelled = true;
    };
  }, [revealedDate]);

  const decision: LifeCardsVeilDecision | 'pending' =
    revealedDate === undefined || !isDayStartHourLoaded || !isTotalKnown
      ? 'pending'
      : decideLifeCardsVeil({ revealedDate, today, totalDays });
  const isVeiledNow = isVeiledDecision(decision);

  // 記録がまだ無い日は、めくった扱いにしておく（その日のうちに初めて記録しても、ぼかさない）
  if (decision === 'skipped') setRevealedDate(today);

  // めくった日が変わったら覚えておく（タップでめくった日・記録が無くてめくった扱いにした日）
  useEffect(() => {
    if (revealedDate == null || revealedDate === cachedRevealedDate) return;
    cachedRevealedDate = revealedDate;
    saveRevealedDate(revealedDate);
  }, [revealedDate]);

  // ぼかしが晴れていく途中か（tap=タップでめくった / settle=読み込み待ちのぼかしが不要だった）。
  // 晴れきるまではぼかしを重ねたままにする
  const [fading, setFading] = useState<'tap' | 'settle' | null>(null);
  const [prevDecision, setPrevDecision] = useState(decision);
  if (decision !== prevDecision) {
    setPrevDecision(decision);
    if (isVeiledNow) {
      setFading(null);
    } else if (isVeiledDecision(prevDecision) && fading === null) {
      setFading('settle');
    }
  }

  const veilProgress = useMemo(() => new Animated.Value(1), []);

  useEffect(() => {
    if (isVeiledNow) veilProgress.setValue(1);
  }, [isVeiledNow, veilProgress]);

  useEffect(() => {
    if (!fading) return;
    Animated.timing(veilProgress, {
      toValue: 0,
      duration: fading === 'tap' ? REVEAL_DURATION_MS : SETTLE_DURATION_MS,
      // ぼかしの強さ（BlurView の intensity）を動かすため、ネイティブドライバーは使えない
      useNativeDriver: false,
    }).start(({ finished }) => {
      if (finished) setFading(null);
    });
    return () => veilProgress.stopAnimation();
  }, [fading, veilProgress]);

  const reveal = useCallback(() => {
    if (decision !== 'veiled') return;
    setFading('tap');
    setRevealedDate(today);
    logAnalyticsEvent('life_cards_revealed');
  }, [decision, today]);

  return {
    isVeilShown: isVeiledNow || fading !== null,
    isVeiled: decision === 'veiled',
    veilProgress,
    reveal,
  };
};
