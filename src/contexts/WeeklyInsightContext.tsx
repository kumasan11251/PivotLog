import { reflectionErrorCode } from '../utils/reflectionErrorCode';
import { generationLanguage } from '../i18n';
/**
 * WeeklyInsightContext
 * 週次インサイトの生成をバックグラウンドで管理するContext
 * 画面遷移しても生成が継続される
 */
import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import { loadUserSettings } from '../utils/storage';
import { calculateCurrentAge, calculateTimeLeft } from '../utils/timeCalculations';
import {
  getDiariesByDateRangeFromFirestore,
  getWeeklyInsightFromFirestore,
  saveWeeklyInsightToFirestore,
} from '../services/firebase/firestore';
import { accountGuard, getCurrentUser } from '../services/firebase/auth';
import {
  generateWeeklyInsightV3ViaCloudFunctions,
  GenerateWeeklyInsightV3Request,
} from '../services/firebase/functions';
import type { WeeklyInsightDataV3, WeeklyInsightUnion } from '../types/weeklyInsight';
import { getWeekInfoFromKey, MIN_ENTRIES_FOR_INSIGHT } from '../utils/weekUtils';
import { documentToWeeklyInsight, weeklyInsightV3ToDocument } from '../utils/weeklyInsightDocument';
import { loadHabitsForDates } from '../utils/habitStorage';
import { loadWeeklyGoals } from '../utils/weeklyGoalStorage';
import { getWeekDateStrings } from '../utils/dateUtils';

/** 生成タスクの状態 */
export type GenerationStatus = 'idle' | 'generating' | 'completed' | 'error';

/** 生成タスク情報 */
interface GenerationTask {
  status: GenerationStatus;
  error?: string;
  startedAt: number;
  completedAt?: number;
}

type CompletionCallback = (insight: WeeklyInsightUnion | null, error?: string) => void;

interface WeeklyInsightContextType {
  /** 各週の生成状態 */
  generationTasks: Map<string, GenerationTask>;
  /** 特定の週の生成状態を取得 */
  getGenerationStatus: (weekKey: string) => GenerationStatus;
  /** インサイト生成を開始（バックグラウンド実行） */
  startGeneration: (weekKey: string) => Promise<void>;
  /** インサイトを再生成（キャッシュを無視して強制的に生成） */
  regenerateGeneration: (weekKey: string) => Promise<void>;
  /** 生成完了時のコールバックを登録 */
  subscribeToCompletion: (weekKey: string, callback: CompletionCallback) => () => void;
  /** 生成結果を取得（キャッシュから） */
  getGeneratedInsight: (weekKey: string) => Promise<WeeklyInsightUnion | null>;
}

const WeeklyInsightContext = createContext<WeeklyInsightContextType | null>(null);

interface WeeklyInsightProviderProps {
  children: React.ReactNode;
}

/**
 * 端末キャッシュにある、その週の習慣と週の目標を集める（V3の入力。読めなくても生成は続ける）
 * サーバー側でも Firestore から補完されるが、端末のキャッシュのほうが新しいことがあるので渡す
 */
const collectHabitContext = async (
  weekStartDate: string
): Promise<Pick<GenerateWeeklyInsightV3Request, 'habits' | 'weeklyGoals'>> => {
  try {
    const dates = getWeekDateStrings(weekStartDate);
    const uid = getCurrentUser()?.uid ?? null;
    const [habitsByDate, goals] = await Promise.all([
      loadHabitsForDates(dates),
      loadWeeklyGoals(uid, weekStartDate),
    ]);
    return {
      habits: dates
        .filter((date) => (habitsByDate[date]?.length ?? 0) > 0)
        .map((date) => ({
          date,
          items: habitsByDate[date].map((item) => ({ title: item.title, completed: item.completed })),
        })),
      weeklyGoals: goals.goals.map((goal) => ({ title: goal.title, completed: goal.completed })),
    };
  } catch (error) {
    console.warn('[WeeklyInsightContext] 習慣・週の目標の読み込みに失敗（日記のみで生成）:', error);
    return {};
  }
};

/**
 * 週のインサイトを Cloud Functions で生成し、Firestore に保存して返す。
 * 記録不足や設定なしは Error として投げる（呼び出し側でメッセージにする）
 */
const generateAndSaveInsight = async (weekKey: string, locale: 'ja' | 'en'): Promise<WeeklyInsightDataV3> => {
  const checkAccount = accountGuard();
  const weekInfo = getWeekInfoFromKey(weekKey);

  const entries = await getDiariesByDateRangeFromFirestore(weekInfo.startDate, weekInfo.endDate);
  if (entries.length < MIN_ENTRIES_FOR_INSIGHT) {
    throw new Error('INSUFFICIENT_DATA');
  }

  const settings = await loadUserSettings();
  if (!settings) {
    throw new Error('設定が見つかりません');
  }

  const currentAge = calculateCurrentAge(settings.birthday);
  const timeLeft = calculateTimeLeft(settings.birthday, settings.targetLifespan);
  const habitContext = await collectHabitContext(weekInfo.startDate);

  const request: GenerateWeeklyInsightV3Request = {
    locale,
    entries: entries.map((e) => ({
      date: e.date,
      goodTime: e.goodTime,
      wastedTime: e.wastedTime,
      tomorrow: e.tomorrow,
    })),
    currentAge,
    remainingYears: timeLeft.totalYears,
    remainingDays: timeLeft.totalDays,
    weekStartDate: weekInfo.startDate,
    weekEndDate: weekInfo.endDate,
    ...habitContext,
  };

  checkAccount();
  const response = await generateWeeklyInsightV3ViaCloudFunctions(request);

  const newInsight: WeeklyInsightDataV3 = {
    weekStartDate: weekInfo.startDate,
    weekEndDate: weekInfo.endDate,
    entryCount: entries.length,
    good: response.good,
    change: response.change,
    nextWeek: response.nextWeek,
    generatedAt: response.generatedAt,
    modelVersion: response.modelVersion,
    schemaVersion: 3,
  };

  checkAccount();
  await saveWeeklyInsightToFirestore(weeklyInsightV3ToDocument(weekKey, newInsight));
  return newInsight;
};

export const WeeklyInsightProvider: React.FC<WeeklyInsightProviderProps> = ({ children }) => {
  // 生成タスクの状態を管理
  const [generationTasks, setGenerationTasks] = useState<Map<string, GenerationTask>>(new Map());

  // コールバック登録用のRef（再レンダリング時に失われないように）
  const completionCallbacksRef = useRef<Map<string, Set<CompletionCallback>>>(new Map());

  // 進行中のPromiseを保持（重複実行防止）
  const activeGenerationsRef = useRef<Map<string, Promise<WeeklyInsightUnion | null>>>(new Map());

  // 特定の週の生成状態を取得
  const getGenerationStatus = useCallback((weekKey: string): GenerationStatus => {
    const task = generationTasks.get(weekKey);
    return task?.status || 'idle';
  }, [generationTasks]);

  // タスク状態を更新するヘルパー
  const updateTask = useCallback((weekKey: string, update: Partial<GenerationTask>) => {
    setGenerationTasks(prev => {
      const newMap = new Map(prev);
      const existing = newMap.get(weekKey) || { status: 'idle', startedAt: Date.now() };
      newMap.set(weekKey, { ...existing, ...update });
      return newMap;
    });
  }, []);

  // 完了コールバックを呼び出す
  const notifyCompletion = useCallback((weekKey: string, insight: WeeklyInsightUnion | null, error?: string) => {
    const callbacks = completionCallbacksRef.current.get(weekKey);
    if (callbacks) {
      callbacks.forEach(cb => {
        try {
          cb(insight, error);
        } catch (e) {
          console.error('Completion callback error:', e);
        }
      });
    }
  }, []);

  /**
   * 生成タスクを1本だけ走らせる共通処理。
   * useCache=true ならまず Firestore のキャッシュを見て、あれば生成せずに返す（再生成では無視する）
   */
  const runGeneration = useCallback(async (weekKey: string, useCache: boolean): Promise<void> => {
    const locale = generationLanguage();
    // 既に生成中の場合は、そのPromiseを待つ
    const activeGeneration = activeGenerationsRef.current.get(weekKey);
    if (activeGeneration) {
      await activeGeneration;
      return;
    }

    updateTask(weekKey, { status: 'generating', startedAt: Date.now(), error: undefined });

    const checkAccount = accountGuard();
    const generationPromise = (async (): Promise<WeeklyInsightUnion | null> => {
      try {
        if (useCache) {
          const cached = await getWeeklyInsightFromFirestore(weekKey);
          if (cached) {
            const insight = documentToWeeklyInsight(cached);
            updateTask(weekKey, { status: 'completed', completedAt: Date.now() });
            notifyCompletion(weekKey, insight);
            return insight;
          }
        }

        checkAccount();
        const newInsight = await generateAndSaveInsight(weekKey, locale);
        updateTask(weekKey, { status: 'completed', completedAt: Date.now() });
        notifyCompletion(weekKey, newInsight);
        return newInsight;
      } catch (err) {
        const errorMsg = reflectionErrorCode(err);
        console.error('週次インサイトの生成に失敗:', err);
        updateTask(weekKey, { status: 'error', error: errorMsg, completedAt: Date.now() });
        notifyCompletion(weekKey, null, errorMsg);
        return null;
      } finally {
        // 完了後にマップから削除
        activeGenerationsRef.current.delete(weekKey);
      }
    })();

    // 進行中のPromiseを保持し、await されている場合は完了を待つ
    activeGenerationsRef.current.set(weekKey, generationPromise);
    await generationPromise;
  }, [updateTask, notifyCompletion]);

  // インサイト生成を開始
  const startGeneration = useCallback(async (weekKey: string): Promise<void> => {
    // 既に完了している場合はスキップ（生成中は runGeneration 側で待つ）
    if (generationTasks.get(weekKey)?.status === 'completed' && !activeGenerationsRef.current.has(weekKey)) {
      return;
    }
    await runGeneration(weekKey, true);
  }, [generationTasks, runGeneration]);

  // インサイトを再生成（キャッシュを無視して強制的に生成）
  const regenerateGeneration = useCallback(async (weekKey: string): Promise<void> => {
    await runGeneration(weekKey, false);
  }, [runGeneration]);

  // 完了コールバックを登録
  const subscribeToCompletion = useCallback((weekKey: string, callback: CompletionCallback): (() => void) => {
    if (!completionCallbacksRef.current.has(weekKey)) {
      completionCallbacksRef.current.set(weekKey, new Set());
    }
    completionCallbacksRef.current.get(weekKey)!.add(callback);

    // クリーンアップ関数を返す
    return () => {
      const callbacks = completionCallbacksRef.current.get(weekKey);
      if (callbacks) {
        callbacks.delete(callback);
        if (callbacks.size === 0) {
          completionCallbacksRef.current.delete(weekKey);
        }
      }
    };
  }, []);

  // 生成結果を取得（キャッシュから）
  const getGeneratedInsight = useCallback(async (weekKey: string): Promise<WeeklyInsightUnion | null> => {
    const cached = await getWeeklyInsightFromFirestore(weekKey);
    return cached ? documentToWeeklyInsight(cached) : null;
  }, []);

  const value: WeeklyInsightContextType = {
    generationTasks,
    getGenerationStatus,
    startGeneration,
    regenerateGeneration,
    subscribeToCompletion,
    getGeneratedInsight,
  };

  return (
    <WeeklyInsightContext.Provider value={value}>
      {children}
    </WeeklyInsightContext.Provider>
  );
};

/**
 * WeeklyInsightContextを使用するカスタムフック
 */
export const useWeeklyInsightContext = (): WeeklyInsightContextType => {
  const context = useContext(WeeklyInsightContext);
  if (!context) {
    throw new Error('useWeeklyInsightContext must be used within a WeeklyInsightProvider');
  }
  return context;
};
