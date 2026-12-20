/**
 * 週次インサイト管理用カスタムフック
 */

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  getDiariesByDateRangeFromFirestore,
  getWeeklyInsightFromFirestore,
  getRecentWeeklyInsightsFromFirestore,
  WeeklyInsightDocument,
} from '../services/firebase/firestore';
import { useWeeklyInsightContext } from '../contexts/WeeklyInsightContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import type { WeeklyInsightState, WeeklyInsightUnion } from '../types/weeklyInsight';
import { documentToWeeklyInsight } from '../utils/weeklyInsightDocument';
import { DEFAULT_AI_USAGE_LIMITS } from '../types/subscription';
import { checkWeeklyInsightLimit, getWeeklyInsightMonthlyCount } from '../services/firebase/aiUsage';
import { showLimitAlert } from './useAIReflection';
import type { UsageLimitReason } from '../types/subscription';

// ユーティリティ関数を再エクスポート（後方互換性のため）
export {
  MIN_ENTRIES_FOR_INSIGHT,
  getISOWeekNumber,
  getWeekKey,
  getWeekStartDate,
  getWeekEndDate,
  formatDateString,
  getWeekInfoFromKey,
  getPreviousWeekKey,
  getNextWeekKey,
  isWeekBeforeCurrent,
  isLastWeek,
  isCurrentWeek,
  getReviewableWeekKey,
  isWeekReviewable,
  type WeekInfo,
} from '../utils/weekUtils';

import {
  MIN_ENTRIES_FOR_INSIGHT,
  getWeekInfoFromKey,
  getPreviousWeekKey,
  getNextWeekKey,
  isCurrentWeek,
  getReviewableWeekKey,
  isWeekReviewable,
  type WeekInfo,
} from '../utils/weekUtils';

interface UseWeeklyInsightOptions {
  /** 自動でふりかえり対象週のインサイトを読み込むか */
  autoLoadReviewWeek?: boolean;
  /** 初期表示する週（指定がなければ直近のふりかえり対象週。月〜土は先週、日曜は今週） */
  initialWeekKey?: string;
  /** プレミアムアップグレード導線のコールバック */
  onUpgrade?: () => void;
}

interface UseWeeklyInsightReturn {
  /** 現在表示中のインサイトデータ（V1 / V2 / V3） */
  insight: WeeklyInsightUnion | null;
  /** 最近のインサイト一覧 */
  recentInsights: WeeklyInsightDocument[];
  /** 読み込み/生成状態 */
  state: WeeklyInsightState;
  /** エラーメッセージ */
  error: string | null;
  /** 現在選択中の週の記録数 */
  currentWeekEntryCount: number;
  /** 現在選択中の週に日記を書いた日付 (YYYY-MM-DD) の一覧 */
  currentWeekEntryDates: string[];
  /** インサイト生成可能か */
  canGenerateInsight: boolean;
  /** 今週をふりかえる日曜に、その日（週の最終日）の日記がまだ書かれていないか */
  isWeekEndEntryMissing: boolean;
  /** 現在選択中の週のインサイトを読み込み/生成 */
  loadOrGenerateCurrentWeekInsight: () => Promise<void>;
  /** 特定の週のインサイトを読み込み */
  loadInsightForWeek: (weekKey: string) => Promise<void>;
  /** 最近のインサイト一覧を読み込み */
  loadRecentInsights: () => Promise<void>;
  /** 現在選択中の週情報 */
  currentWeekInfo: WeekInfo;
  /** 直近のふりかえり対象週の情報（月〜土は先週、日曜は今週） */
  reviewWeekInfo: WeekInfo;
  /** 週を選択（ナビゲーション用） */
  selectWeek: (weekKey: string) => void;
  /** 前の週に移動 */
  goToPreviousWeek: () => void;
  /** 次の週に移動 */
  goToNextWeek: () => void;
  /** 次の週に移動可能か（ふりかえり対象にできる週まで。日曜だけ今週に進める） */
  canGoToNextWeek: boolean;
  /** 現在選択中の週がキャッシュ済み（生成済み）か */
  isCurrentWeekCached: boolean;
  /** キャッシュ状態を再チェック */
  refreshCacheStatus: () => Promise<void>;
  /** ふりかえり対象週の記録数（一覧のボタン表示用） */
  reviewWeekEntryCount: number;
  /** ふりかえり対象週のインサイトを読み込み/生成 */
  loadOrGenerateReviewWeekInsight: () => Promise<void>;
  /** インサイトを再生成（キャッシュを無視） */
  regenerateCurrentWeekInsight: () => Promise<void>;
  /** 再生成が許可されているか（キャッシュ済みの場合） */
  canRegenerate: boolean;
  /** 今月の利用回数 */
  monthlyUsed: number;
  /** 月間利用上限 */
  monthlyLimit: number;
  /** 今月の残り回数（プレミアムはnull） */
  remainingThisMonth: number | null;
  /** 利用制限の理由 */
  limitReason: UsageLimitReason | null;
}

export const useWeeklyInsight = (
  options: UseWeeklyInsightOptions = {}
): UseWeeklyInsightReturn => {
  const { autoLoadReviewWeek = false, initialWeekKey, onUpgrade } = options;

  // Contextからバックグラウンド生成機能を取得
  const {
    generationTasks,
    getGenerationStatus,
    startGeneration,
    regenerateGeneration,
    subscribeToCompletion,
    getGeneratedInsight,
  } = useWeeklyInsightContext();

  // サブスクリプション状態を取得
  const { isPremium } = useSubscription();

  const [insight, setInsight] = useState<WeeklyInsightUnion | null>(null);
  const [recentInsights, setRecentInsights] = useState<WeeklyInsightDocument[]>([]);
  const [state, setState] = useState<WeeklyInsightState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [currentWeekEntryCount, setCurrentWeekEntryCount] = useState(0);
  const [currentWeekEntryDates, setCurrentWeekEntryDates] = useState<string[]>([]);
  const [isCurrentWeekCached, setIsCurrentWeekCached] = useState(false);
  const [monthlyUsed, setMonthlyUsed] = useState(0);
  const [limitReason, setLimitReason] = useState<UsageLimitReason | null>(null);

  // マウント状態を追跡
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // 直近のふりかえり対象週（月〜土は先週、日曜は今週）
  const reviewWeekInfo = useMemo((): WeekInfo => {
    return getWeekInfoFromKey(getReviewableWeekKey(new Date()));
  }, []);

  // 現在選択中の週
  const [currentWeekKey, setCurrentWeekKey] = useState<string>(
    initialWeekKey || reviewWeekInfo.weekKey
  );

  // 現在選択中の週情報を計算
  const currentWeekInfo = useMemo((): WeekInfo => {
    return getWeekInfoFromKey(currentWeekKey);
  }, [currentWeekKey]);

  // 次の週に移動可能か（ふりかえり対象にできる週まで。日曜だけ今週に進める）
  const canGoToNextWeek = useMemo(() => {
    const nextKey = getNextWeekKey(currentWeekKey);
    return isWeekReviewable(nextKey);
  }, [currentWeekKey]);

  // 現在選択中の週の記録数を確認
  const checkCurrentWeekEntries = useCallback(async () => {
    try {
      const entries = await getDiariesByDateRangeFromFirestore(
        currentWeekInfo.startDate,
        currentWeekInfo.endDate
      );
      setCurrentWeekEntryCount(entries.length);
      setCurrentWeekEntryDates(entries.map((e) => e.date));

      // キャッシュチェック
      const cached = await getWeeklyInsightFromFirestore(currentWeekKey);
      setIsCurrentWeekCached(!!cached);

      // 月間利用回数を取得
      const count = await getWeeklyInsightMonthlyCount();
      setMonthlyUsed(count);
    } catch (err) {
      console.error('週の記録数の確認に失敗:', err);
    }
  }, [currentWeekInfo.startDate, currentWeekInfo.endDate, currentWeekKey]);

  // バックグラウンド生成中の週を監視し、完了時に状態を更新
  useEffect(() => {
    const generationStatus = getGenerationStatus(currentWeekKey);

    // 生成中の場合
    if (generationStatus === 'generating') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 外部生成状態に応じたUI同期。subscribeToCompletionで完了を購読し、状態遷移を管理している
      setState('loading');

      // 完了コールバックを登録
      const unsubscribe = subscribeToCompletion(currentWeekKey, (generatedInsight, err) => {
        if (!isMountedRef.current) return;

        if (generatedInsight) {
          setInsight(generatedInsight);
          setIsCurrentWeekCached(true);
          setState('loaded');
        } else if (err) {
          setError(err);
          if (err === 'INSUFFICIENT_DATA') {
            setState('insufficient_data');
          } else {
            setState('error');
          }
        }
      });

      return unsubscribe;
    }

    // 既に完了している場合で、まだinsightがない場合はキャッシュから読み込み
    // insightを依存配列に入れると無限ループになるためRefで確認
    if (generationStatus === 'completed') {
      getGeneratedInsight(currentWeekKey).then(generatedInsight => {
        if (isMountedRef.current && generatedInsight) {
          setInsight(prev => {
            // 既にinsightがある場合は更新しない
            if (prev) return prev;
            setIsCurrentWeekCached(true);
            setState('loaded');
            return generatedInsight;
          });
        }
      });
    }
  }, [currentWeekKey, getGenerationStatus, subscribeToCompletion, getGeneratedInsight]);

  // インサイト生成可能かどうか
  const canGenerateInsight = currentWeekEntryCount >= MIN_ENTRIES_FOR_INSIGHT;

  // 今週（日曜）をふりかえるとき、日曜の日記がまだなければ「書いてから」を促すための判定
  const isWeekEndEntryMissing =
    isCurrentWeek(currentWeekKey) && !currentWeekEntryDates.includes(currentWeekInfo.endDate);

  // 週を選択
  const selectWeek = useCallback((weekKey: string) => {
    setCurrentWeekKey(weekKey);
    // insight は新しいデータがロードされるまで保持（ちらつき防止）
    // loadInsightForWeek で必要に応じてクリアされる
    setState('loading'); // loading に変更（idle だと一瞬「データなし」が表示される）
    setError(null);
    setCurrentWeekEntryCount(0); // 新しい週の記録数はcheckCurrentWeekEntriesで再取得される
    setCurrentWeekEntryDates([]);
    setIsCurrentWeekCached(false); // キャッシュ状態もリセット
  }, []);

  // 現在選択中の週のインサイトを読み込み/生成
  const loadOrGenerateCurrentWeekInsight = useCallback(async () => {
    setState('loading');
    setError(null);

    // Contextの生成状態を確認
    const generationStatus = getGenerationStatus(currentWeekKey);

    // 既に生成中の場合は、完了を待つ
    if (generationStatus === 'generating') {
      // 完了コールバックを登録して待機
      return;
    }

    try {
      // 利用制限の事前チェック（キャッシュがある場合はスキップ）
      const cachedInsightPreCheck = await getWeeklyInsightFromFirestore(currentWeekKey);
      if (!cachedInsightPreCheck) {
        const tier = isPremium ? 'premium' : 'free';
        const limitCheck = await checkWeeklyInsightLimit(currentWeekKey, tier);
        if (!limitCheck.canGenerate) {
          setLimitReason(limitCheck.limitReason ?? null);
          showLimitAlert(limitCheck.limitReason!, {
            monthlyLimit: !isPremium ? DEFAULT_AI_USAGE_LIMITS.freeWeeklyInsightLimit : undefined,
            weekly: true,
            onUpgrade,
          });
          setState('idle');
          return;
        }
      }

      // まずキャッシュ（Firestore）から取得を試みる
      const cachedInsight = cachedInsightPreCheck;

      if (cachedInsight) {
        if (isMountedRef.current) {
          setInsight(documentToWeeklyInsight(cachedInsight));
          setIsCurrentWeekCached(true);
          setState('loaded');
        }
        return;
      }

      // キャッシュがない場合はContextを通じてバックグラウンド生成を開始
      // Contextの startGeneration は完了まで await できる
      await startGeneration(currentWeekKey);

      // 生成完了後、キャッシュから取得
      if (isMountedRef.current) {
        const generatedInsight = await getGeneratedInsight(currentWeekKey);
        if (generatedInsight) {
          setInsight(generatedInsight);
          setIsCurrentWeekCached(true);
          setState('loaded');
        } else {
          // 生成に失敗した場合
          const status = getGenerationStatus(currentWeekKey);
          if (status === 'error') {
            setState('error');
            setError('週次インサイトの生成に失敗しました');
          } else {
            setState('insufficient_data');
            setError(`週次インサイトの生成には${MIN_ENTRIES_FOR_INSIGHT}日以上の記録が必要です。`);
          }
        }
      }
    } catch (err) {
      console.error('[useWeeklyInsight] 週次インサイトの生成に失敗:', err);
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : '週次インサイトの生成に失敗しました');
        setState('error');
      }
    }
  }, [currentWeekKey, isPremium, onUpgrade, getGenerationStatus, startGeneration, getGeneratedInsight]);

  // ふりかえり対象週のインサイトを読み込み/生成
  const loadOrGenerateReviewWeekInsight = useCallback(async () => {
    // 対象週を選択してから生成
    if (currentWeekKey !== reviewWeekInfo.weekKey) {
      setCurrentWeekKey(reviewWeekInfo.weekKey);
    }
    setState('loading');
    setError(null);

    try {
      // キャッシュを確認
      const cachedInsight = await getWeeklyInsightFromFirestore(reviewWeekInfo.weekKey);

      if (cachedInsight) {
        if (isMountedRef.current) {
          setInsight(documentToWeeklyInsight(cachedInsight));
          setIsCurrentWeekCached(true);
          setState('loaded');
        }
        return;
      }

      // Contextを通じてバックグラウンド生成を開始
      await startGeneration(reviewWeekInfo.weekKey);

      // 生成完了後、キャッシュから取得
      if (isMountedRef.current) {
        const generatedInsight = await getGeneratedInsight(reviewWeekInfo.weekKey);
        if (generatedInsight) {
          setInsight(generatedInsight);
          setIsCurrentWeekCached(true);
          setState('loaded');
        } else {
          const status = getGenerationStatus(reviewWeekInfo.weekKey);
          if (status === 'error') {
            setState('error');
            setError('週次インサイトの生成に失敗しました');
          } else {
            setState('insufficient_data');
            setError(`週次インサイトの生成には${MIN_ENTRIES_FOR_INSIGHT}日以上の記録が必要です。`);
          }
        }
      }
    } catch (err) {
      console.error('週次インサイトの生成に失敗:', err);
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : '週次インサイトの生成に失敗しました');
        setState('error');
      }
    }
  }, [reviewWeekInfo, currentWeekKey, startGeneration, getGeneratedInsight, getGenerationStatus]);

  // 特定の週のインサイトを読み込み（生成なし）
  const loadInsightForWeek = useCallback(async (weekKey: string) => {
    // バックグラウンド生成中の場合は状態を同期
    const generationStatus = getGenerationStatus(weekKey);
    if (generationStatus === 'generating') {
      setState('loading');
      return; // useEffectの監視で完了時に更新される
    }

    setState('loading');
    setError(null);

    try {
      const cachedInsight = await getWeeklyInsightFromFirestore(weekKey);

      if (cachedInsight) {
        if (isMountedRef.current) {
          setInsight(documentToWeeklyInsight(cachedInsight));
          setState('loaded');
        }
      } else {
        if (isMountedRef.current) {
          setState('idle');
          setInsight(null);
        }
      }
    } catch (err) {
      console.error('週次インサイトの読み込みに失敗:', err);
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : '読み込みに失敗しました');
        setState('error');
      }
    }
  }, [getGenerationStatus]);

  // 前の週に移動
  const goToPreviousWeek = useCallback(() => {
    const prevKey = getPreviousWeekKey(currentWeekKey);
    selectWeek(prevKey);
    loadInsightForWeek(prevKey); // キャッシュ確認と状態遷移
  }, [currentWeekKey, selectWeek, loadInsightForWeek]);

  // 次の週に移動
  const goToNextWeek = useCallback(() => {
    if (!canGoToNextWeek) return;
    const nextKey = getNextWeekKey(currentWeekKey);
    selectWeek(nextKey);
    loadInsightForWeek(nextKey); // キャッシュ確認と状態遷移
  }, [currentWeekKey, canGoToNextWeek, selectWeek, loadInsightForWeek]);

  // 最近のインサイト一覧を読み込み
  const loadRecentInsights = useCallback(async () => {
    try {
      const insights = await getRecentWeeklyInsightsFromFirestore(12);
      setRecentInsights(insights);
    } catch (err) {
      console.error('インサイト一覧の読み込みに失敗:', err);
    }
  }, []);

  // インサイトを再生成（Context経由でバックグラウンド管理）
  const regenerateCurrentWeekInsight = useCallback(async () => {
    // 無料ユーザーはPaywall画面に直接遷移
    if (!isPremium) {
      onUpgrade?.();
      return;
    }

    setState('loading');
    setError(null);

    try {
      // Context経由で再生成を開始（バックグラウンド管理される）
      await regenerateGeneration(currentWeekKey);

      // 生成完了後、キャッシュから取得
      if (isMountedRef.current) {
        const generatedInsight = await getGeneratedInsight(currentWeekKey);
        if (generatedInsight) {
          setInsight(generatedInsight);
          setIsCurrentWeekCached(true);
          setState('loaded');
        } else {
          // 生成に失敗した場合
          const status = getGenerationStatus(currentWeekKey);
          if (status === 'error') {
            setState('error');
            setError('週次インサイトの再生成に失敗しました');
          } else {
            setState('insufficient_data');
            setError(`週次インサイトの生成には${MIN_ENTRIES_FOR_INSIGHT}日以上の記録が必要です。`);
          }
        }
      }
    } catch (err) {
      console.error('週次インサイトの再生成に失敗:', err);
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : '週次インサイトの再生成に失敗しました');
        setState('error');
      }
    }
  }, [currentWeekKey, isPremium, onUpgrade, regenerateGeneration, getGeneratedInsight, getGenerationStatus]);

  // 週が変更されたら記録数を確認
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 週変更に応じたFirestoreからのデータフェッチ。setStateはawait後に呼ばれる
    checkCurrentWeekEntries();
  }, [checkCurrentWeekEntries]);

  // autoLoadReviewWeekが有効な場合、自動で読み込み
  useEffect(() => {
    if (autoLoadReviewWeek && currentWeekEntryCount >= MIN_ENTRIES_FOR_INSIGHT) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- 条件付き初期データロード。同期的なsetState('loading')はUX上必要な即時フィードバック
      loadOrGenerateReviewWeekInsight();
    }
  }, [autoLoadReviewWeek, currentWeekEntryCount, loadOrGenerateReviewWeekInsight]);

  const task = generationTasks.get(currentWeekKey);
  const taskError = state === 'error' && task?.status === 'error' ? task.error : undefined;
  return {
    insight,
    recentInsights,
    state: taskError === 'INSUFFICIENT_DATA' ? 'insufficient_data' : state,
    error: taskError ?? error,
    currentWeekEntryCount,
    currentWeekEntryDates,
    canGenerateInsight,
    isWeekEndEntryMissing,
    loadOrGenerateCurrentWeekInsight,
    loadInsightForWeek,
    loadRecentInsights,
    currentWeekInfo,
    reviewWeekInfo,
    selectWeek,
    goToPreviousWeek,
    goToNextWeek,
    canGoToNextWeek,
    isCurrentWeekCached,
    refreshCacheStatus: checkCurrentWeekEntries,
    reviewWeekEntryCount: currentWeekKey === reviewWeekInfo.weekKey ? currentWeekEntryCount : 0,
    loadOrGenerateReviewWeekInsight,
    // 再生成機能
    regenerateCurrentWeekInsight,
    canRegenerate: isCurrentWeekCached,
    // 利用状況
    monthlyUsed,
    monthlyLimit: DEFAULT_AI_USAGE_LIMITS.freeWeeklyInsightLimit,
    remainingThisMonth: isPremium ? null : Math.max(0, DEFAULT_AI_USAGE_LIMITS.freeWeeklyInsightLimit - monthlyUsed),
    limitReason,
  };
};
