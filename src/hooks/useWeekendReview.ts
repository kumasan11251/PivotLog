import { useCopy } from '../i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../contexts/AuthContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { useWeeklyInsightContext } from '../contexts/WeeklyInsightContext';
import { getDiariesByDateRangeFromFirestore, getWeeklyInsightFromFirestore } from '../services/firebase/firestore';
import { getWeeklyInsightMonthlyCount } from '../services/firebase/aiUsage';
import { logAnalyticsEvent } from '../services/firebase/analytics';
import { DEFAULT_AI_USAGE_LIMITS } from '../types/subscription';
import { loadHabitsByDate } from '../utils/habitStorage';
import { loadWeeklyGoals, subscribeWeeklyGoals } from '../utils/weeklyGoalStorage';
import { loadDiaryEntries, loadWeekendReviewRecord, saveWeekendReviewRecord, type WeekendReviewRecord } from '../utils/storage';
import { addDaysToDateString, getWeekDateStrings, parseLocalDateString } from '../utils/dateUtils';
import { getWeekKey, MIN_ENTRIES_FOR_INSIGHT } from '../utils/weekUtils';
import { getInsightGoalCandidates, unresolvedInsightCandidates } from '../utils/weeklyInsightGoals';
import {
  buildWeekendReviewSteps,
  countSettledSteps,
  getGenerateAvailability,
  getWeekendReviewVariant,
  getWeekendReviewWeekStart,
  isWeekendReviewComplete,
  type GenerateAvailability,
  type WeekendReviewStep,
  type WeekendReviewStepKey,
  type WeekendReviewVariant,
} from '../utils/weekendReview';

interface Options {
  /** 1日の開始時刻を考慮した今日（YYYY-MM-DD） */
  today: string;
  /** 今日の日記があるか（ホームが持っている値をそのまま使う） */
  hasTodayEntry: boolean;
  /** ホームタブが表示中か */
  isActive: boolean;
}

interface Snapshot {
  habits: { completed: number; total: number };
  weeklyGoals: { completed: number; total: number };
  hasInsight: boolean;
  entryCount: number;
  nextWeek: { goalCount: number; candidateCount: number; unresolvedCandidateCount: number };
  remainingThisMonth: number | null;
}

export interface WeekendReviewState {
  /** 出す日でなければ null。月曜は先週のふりかえりが未生成で生成できるときだけ 'monday' */
  variant: WeekendReviewVariant | null;
  loading: boolean;
  steps: WeekendReviewStep[];
  generate: GenerateAvailability;
  /** 全ステップ済み */
  complete: boolean;
  /** 対象週の月曜（週の目標のキー） */
  reviewWeekStart: string;
  /** 対象週のISO週キー（週間ふりかえりのキー） */
  reviewWeekKey: string;
  /** 来週の月曜（週の目標のキー） */
  nextWeekStart: string;
  /** 対象週の日記の日数 */
  entryCount: number;
  /** カードから見に行ったステップを「見た」にする */
  markViewed: (step: WeekendReviewStepKey) => void;
  refresh: () => void;
}

const emptySnapshot = (): Snapshot => ({
  habits: { completed: 0, total: 0 },
  weeklyGoals: { completed: 0, total: 0 },
  hasInsight: false,
  entryCount: 0,
  nextWeek: { goalCount: 0, candidateCount: 0, unresolvedCandidateCount: 0 },
  remainingThisMonth: null,
});

const countCompleted = (items: { completed: boolean }[]) => ({
  completed: items.filter((item) => item.completed).length,
  total: items.length,
});

/**
 * 週末のふりかえりカード（日曜のホーム）の状態。
 * 日記・習慣・週の目標・週間ふりかえり・来週の目標を端末キャッシュと Firestore から集め、
 * 5ステップの状態と生成ボタンの出し方に整える。出す日でなければ何も読まない
 */
export const useWeekendReview = ({ today, hasTodayEntry, isActive }: Options): WeekendReviewState => {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const { isPremium } = useSubscription();
  const { getGenerationStatus, subscribeToCompletion } = useWeeklyInsightContext();

  const baseVariant = getWeekendReviewVariant(today);
  const reviewWeekStart = baseVariant ? getWeekendReviewWeekStart(today, baseVariant) : getWeekDateStrings(today)[0];
  const nextWeekStart = addDaysToDateString(reviewWeekStart, 7);
  const reviewWeekKey = useMemo(() => {
    const monday = parseLocalDateString(reviewWeekStart);
    return monday ? getWeekKey(monday) : '';
  }, [reviewWeekStart]);

  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [record, setRecord] = useState<WeekendReviewRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const mounted = useRef(true);
  const viewedLoggedFor = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!baseVariant) return;
    const request = ++generation.current;
    try {
      const weekDates = getWeekDateStrings(reviewWeekStart);
      // 対象週の日記の日数。ログイン中は週の範囲だけ Firestore から（全件読みは避ける）、未ログインは端末の全件から数える
      const countWeekEntries = async (): Promise<number> => {
        if (uid) {
          const entries = await getDiariesByDateRangeFromFirestore(weekDates[0], weekDates[6]);
          return entries.length;
        }
        const weekDateSet = new Set(weekDates);
        const entries = await loadDiaryEntries();
        return entries.filter((entry) => weekDateSet.has(entry.date)).length;
      };
      const [habits, goals, nextGoals, insightDoc, entryCount, monthlyUsed, storedRecord] = await Promise.all([
        loadHabitsByDate(today),
        loadWeeklyGoals(uid, reviewWeekStart),
        loadWeeklyGoals(uid, nextWeekStart),
        uid ? getWeeklyInsightFromFirestore(reviewWeekKey).catch(() => null) : Promise.resolve(null),
        countWeekEntries().catch(() => 0),
        isPremium ? Promise.resolve(0) : getWeeklyInsightMonthlyCount(),
        loadWeekendReviewRecord(today),
      ]);
      if (!mounted.current || request !== generation.current) return;

      const candidates =
        insightDoc?.schemaVersion === 3
          ? getInsightGoalCandidates(reviewWeekKey, insightDoc.generatedAt, insightDoc.nextWeek?.candidates)
          : [];
      setSnapshot({
        habits: countCompleted(habits),
        weeklyGoals: countCompleted(goals.goals),
        hasInsight: !!insightDoc,
        entryCount,
        nextWeek: {
          goalCount: nextGoals.goals.length,
          candidateCount: candidates.length,
          unresolvedCandidateCount: unresolvedInsightCandidates(candidates, nextGoals).length,
        },
        remainingThisMonth: isPremium ? null : Math.max(0, DEFAULT_AI_USAGE_LIMITS.freeWeeklyInsightLimit - monthlyUsed),
      });
      setRecord(storedRecord);
      setLoading(false);
    } catch (error) {
      console.error('週末のふりかえりの状態の読み込みに失敗:', error);
      if (mounted.current && request === generation.current) setLoading(false);
    }
  }, [baseVariant, today, uid, reviewWeekStart, nextWeekStart, reviewWeekKey, isPremium]);

  const refresh = useCallback(() => {
    void load();
  }, [load]);

  // ホームに戻ってきたとき・タブが表示されたとき・週の目標が変わったときに読み直す
  useFocusEffect(
    useCallback(() => {
      if (isActive) refresh();
    }, [isActive, refresh])
  );
  useEffect(() => {
    if (!baseVariant) return;
    const unsubscribe = subscribeWeeklyGoals(refresh);
    return unsubscribe;
  }, [baseVariant, refresh]);

  // 週間ふりかえりのバックグラウンド生成が終わったら読み直す
  useEffect(() => {
    if (!baseVariant || !reviewWeekKey) return;
    return subscribeToCompletion(reviewWeekKey, () => {
      if (mounted.current) refresh();
    });
  }, [baseVariant, reviewWeekKey, subscribeToCompletion, refresh]);

  const isGenerating = !!reviewWeekKey && getGenerationStatus(reviewWeekKey) === 'generating';

  const { t } = useCopy();
  const steps = useMemo(
    () =>
      buildWeekendReviewSteps({
        hasDiaryEntry: hasTodayEntry,
        habits: snapshot.habits,
        weeklyGoals: snapshot.weeklyGoals,
        hasInsight: snapshot.hasInsight,
        nextWeek: snapshot.nextWeek,
        viewedSteps: record?.viewedSteps ?? [],
      }, t),
    [hasTodayEntry, snapshot, record, t]
  );

  const generate = getGenerateAvailability({
    hasInsight: snapshot.hasInsight,
    isGenerating,
    entryCount: snapshot.entryCount,
    minEntries: MIN_ENTRIES_FOR_INSIGHT,
    isPremium,
    remainingThisMonth: snapshot.remainingThisMonth,
  });

  // 月曜は「先週のふりかえり、まだです」の1行版。生成済み・記録不足なら出さない
  const variant: WeekendReviewVariant | null =
    baseVariant === 'monday' ? (!loading && !snapshot.hasInsight && snapshot.entryCount >= MIN_ENTRIES_FOR_INSIGHT ? 'monday' : null) : baseVariant;

  const complete = isWeekendReviewComplete(steps);

  // 表示の計測は1日1回（読み込みが済んだ最初の描画で）
  useEffect(() => {
    if (!variant || loading || !isActive) return;
    const key = `${today}:${variant}`;
    if (viewedLoggedFor.current === key) return;
    viewedLoggedFor.current = key;
    logAnalyticsEvent('weekend_review_card_viewed', { variant, settled: countSettledSteps(steps) });
  }, [variant, loading, isActive, today, steps]);

  // 全部済んだら完了イベントを1日1回送る
  useEffect(() => {
    if (variant !== 'sunday' || loading || !complete || !record || record.completedLogged) return;
    const next = { ...record, completedLogged: true };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 「全部済んだ」は外部データの読み込み結果から導かれるので、端末への保存と計測に合わせて1回だけ記録する
    setRecord(next);
    void saveWeekendReviewRecord(next);
    logAnalyticsEvent('weekend_review_completed');
  }, [variant, loading, complete, record]);

  const markViewed = useCallback(
    (step: WeekendReviewStepKey) => {
      const base = record ?? { date: today, viewedSteps: [], completedLogged: false };
      if (base.viewedSteps.includes(step)) return;
      const next = { ...base, viewedSteps: [...base.viewedSteps, step] };
      setRecord(next);
      void saveWeekendReviewRecord(next);
    },
    [record, today]
  );

  return {
    variant,
    loading,
    steps,
    generate,
    complete,
    reviewWeekStart,
    reviewWeekKey,
    nextWeekStart,
    entryCount: snapshot.entryCount,
    markViewed,
    refresh,
  };
};
