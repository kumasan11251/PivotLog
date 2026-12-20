import { generationLanguage } from '../i18n';
/**
 * AIReflectionContext
 * AIリフレクションの生成をバックグラウンドで管理するContext
 * 画面遷移しても生成が継続される
 */
import { accountGuard } from '../services/firebase/auth';
import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import type { AIReflectionData } from '../types/aiReflection';
import type { UsageLimitReason } from '../types/subscription';
import { diaryGeneration, updateDiaryAIReflection, loadUserSettings, getRecentDiaryEntries } from '../utils/storage';
import { generateReflection } from '../services/ai';
import { calculateCurrentAge, calculateTimeLeft } from '../utils/timeCalculations';
import { addDaysToDateString } from '../utils/dateUtils';
import type { PreviousFocusResult } from '../utils/previousFocus';

/** 生成タスクの状態 */
export type ReflectionGenerationStatus = 'idle' | 'generating' | 'completed' | 'error';

/** 生成タスク情報 */
interface ReflectionTask {
  status: ReflectionGenerationStatus;
  error?: string;
  limitReason?: UsageLimitReason;
  startedAt: number;
  completedAt?: number;
}

/** 生成開始時のパラメータ */
export interface StartGenerationParams {
  dateString: string;
  formState: {
    goodTime: string;
    wastedTime: string;
    tomorrow: string;
    /** 前日の「明日、大切にしたいこと」への今日の答え（null/未指定＝未回答） */
    previousFocusResult?: PreviousFocusResult | null;
  };
}

/** 完了コールバックの型 */
type CompletionCallback = (
  reflection: AIReflectionData | null,
  error?: string,
  limitReason?: UsageLimitReason
) => void;

interface AIReflectionContextType {
  /** 各日付の生成状態 */
  generationTasks: Map<string, ReflectionTask>;
  /** 特定の日付の生成状態を取得 */
  getGenerationStatus: (dateString: string) => ReflectionGenerationStatus;
  /** 特定の日付の生成タスク情報を取得 */
  getGenerationTask: (dateString: string) => ReflectionTask | null;
  /** リフレクション生成を開始（バックグラウンド実行） */
  startGeneration: (params: StartGenerationParams) => Promise<void>;
  /** 生成完了時のコールバックを登録 */
  subscribeToCompletion: (dateString: string, callback: CompletionCallback) => () => void;
  /** このセッションで生成に成功した最新の結果を取得（メモリ保持、依存なしで安定） */
  getLatestResult: (dateString: string) => AIReflectionData | null;
}

const AIReflectionContext = createContext<AIReflectionContextType | null>(null);

// 5分以上前に開始されたタスクはstaleとみなす
const GENERATION_TIMEOUT_MS = 5 * 60 * 1000;

interface AIReflectionProviderProps {
  children: React.ReactNode;
}

export const AIReflectionProvider: React.FC<AIReflectionProviderProps> = ({ children }) => {
  // 生成タスクの状態を管理
  const [generationTasks, setGenerationTasks] = useState<Map<string, ReflectionTask>>(new Map());

  // コールバック登録用のRef（再レンダリング時に失われないように）
  const completionCallbacksRef = useRef<Map<string, Set<CompletionCallback>>>(new Map());

  // 進行中のPromiseを保持（重複実行防止）
  const activeGenerationsRef = useRef<Map<string, Promise<AIReflectionData | null>>>(new Map());

  // このセッションで生成に成功した結果をメモリ保持
  // （保存後のストレージ再読込がstaleでも表示をフォールバックできるように）
  const resultsRef = useRef<Map<string, { generation: number; reflection: AIReflectionData }>>(new Map());

  // 特定の日付の生成状態を取得（タイムアウト考慮）
  const getGenerationStatus = useCallback((dateString: string): ReflectionGenerationStatus => {
    const task = generationTasks.get(dateString);
    if (!task) return 'idle';

    // タイムアウトチェック: 5分以上前に開始されたgeneratingタスクはstaleとみなす
    if (task.status === 'generating' && Date.now() - task.startedAt > GENERATION_TIMEOUT_MS) {
      return 'idle';
    }

    return task.status;
  }, [generationTasks]);

  // 特定の日付の生成タスク情報を取得
  const getGenerationTask = useCallback((dateString: string): ReflectionTask | null => {
    const task = generationTasks.get(dateString);
    if (!task) return null;

    // タイムアウトチェック
    if (task.status === 'generating' && Date.now() - task.startedAt > GENERATION_TIMEOUT_MS) {
      return { ...task, status: 'idle' };
    }

    return task;
  }, [generationTasks]);

  // タスク状態を更新するヘルパー
  const updateTask = useCallback((dateString: string, update: Partial<ReflectionTask>) => {
    setGenerationTasks(prev => {
      const newMap = new Map(prev);
      const existing = newMap.get(dateString) || { status: 'idle', startedAt: Date.now() };
      newMap.set(dateString, { ...existing, ...update });
      return newMap;
    });
  }, []);

  // 完了コールバックを呼び出す
  const notifyCompletion = useCallback((
    dateString: string,
    reflection: AIReflectionData | null,
    error?: string,
    limitReason?: UsageLimitReason
  ) => {
    const callbacks = completionCallbacksRef.current.get(dateString);
    if (callbacks) {
      callbacks.forEach(cb => {
        try {
          cb(reflection, error, limitReason);
        } catch (e) {
          console.error('Completion callback error:', e);
        }
      });
    }
  }, []);

  // リフレクション生成を開始
  const startGeneration = useCallback(async (params: StartGenerationParams): Promise<void> => {
    const { dateString, formState } = params;
    const locale = generationLanguage();

    // 既に生成中の場合は、そのPromiseを待つ
    const activeGeneration = activeGenerationsRef.current.get(dateString);
    if (activeGeneration) {
      await activeGeneration;
      return;
    }

    // 生成開始
    updateTask(dateString, {
      status: 'generating',
      startedAt: Date.now(),
      error: undefined,
      limitReason: undefined,
    });

    const generation = diaryGeneration(dateString);
    const checkAccount = accountGuard();
    const generationPromise = (async (): Promise<AIReflectionData | null> => {
      try {
        // ユーザー設定と直近日記を並列で読み込み
        const [settings, recentDiaries] = await Promise.all([
          loadUserSettings(),
          getRecentDiaryEntries(dateString, 3),
        ]);

        let currentAge = 30;
        let remainingYears = 50;
        let remainingDays = 18250;

        if (settings) {
          currentAge = calculateCurrentAge(settings.birthday);
          const timeLeft = calculateTimeLeft(settings.birthday, settings.targetLifespan);
          remainingYears = Math.floor(timeLeft.totalYears);
          remainingDays = Math.floor(timeLeft.totalDays);
        }
        // 昨日の「明日、大切にしたいこと」に「できた」「また明日」と答えていれば、AIにも伝える
        const yesterdayFocus = recentDiaries
          .find((diary) => diary.date === addDaysToDateString(dateString, -1))
          ?.tomorrow?.trim();
        const previousFocus = yesterdayFocus && formState.previousFocusResult
          ? { text: yesterdayFocus, result: formState.previousFocusResult }
          : undefined;
        const recentEntries = recentDiaries.map((diary) => ({
          date: diary.date,
          goodTime: diary.goodTime,
          wastedTime: diary.wastedTime,
          tomorrow: diary.tomorrow,
        }));

        // AIサービスを使ってリフレクションを生成
        checkAccount();
        const newReflection = await generateReflection({
          locale,
          goodTime: formState.goodTime,
          wastedTime: formState.wastedTime,
          tomorrow: formState.tomorrow,
          currentAge,
          remainingYears,
          remainingDays,
          diaryDate: dateString,
          recentEntries: recentEntries.length > 0 ? recentEntries : undefined,
          ...(previousFocus && { previousFocus }),
        });

        // 生成結果をメモリ保持（completedを見た消費者が確実に読めるよう、通知より先に行う）
        checkAccount();
        if (diaryGeneration(dateString) !== generation) {
          updateTask(dateString, { status: 'idle' });
          return null;
        }
        resultsRef.current.set(dateString, { generation, reflection: newReflection });

        // 完了通知を保存より先に実行する
        // （Firestoreの書き込みがオフラインで保留されてもカード表示がブロックされないように）
        updateTask(dateString, { status: 'completed', completedAt: Date.now() });
        notifyCompletion(dateString, newReflection);

        // 日記にリフレクションを保存（aiReflectionのみの部分更新。保留・失敗してもUIは表示済み）
        try {
          await updateDiaryAIReflection(dateString, newReflection, generation);
        } catch (saveError) {
          console.error('リフレクションの保存に失敗（生成は成功）:', saveError);
        }

        return newReflection;
      } catch (err) {
        console.error('リフレクションの生成に失敗:', err);

        const errorMessage = err instanceof Error ? err.message : String(err);

        // サーバーが返す details.code を取得（型安全にアクセス）
        const errorDetails = (err as { details?: { code?: string; retryable?: boolean } }).details;
        const errorCode = errorDetails?.code;

        // 利用制限系エラーの検出（details.code のみで判定）
        // details.code が存在しない場合（入力検証エラー等）は汎用エラーとして扱う
        let limitReason: UsageLimitReason | undefined;
        const usageLimitCodes: UsageLimitReason[] = [
          'MONTHLY_LIMIT_REACHED',
          'REGENERATE_NOT_ALLOWED',
          'DAILY_LIMIT_REACHED',
        ];
        if (errorCode && usageLimitCodes.includes(errorCode as UsageLimitReason)) {
          limitReason = errorCode as UsageLimitReason;
        }
        // 生成失敗系コード（MODEL_OUTPUT_TRUNCATED等）はlimitReasonではないため、
        // 通常のエラーメッセージ（errorMessage）で処理される

        updateTask(dateString, {
          status: 'error',
          error: errorCode || errorMessage,
          limitReason,
          completedAt: Date.now(),
        });
        notifyCompletion(dateString, null, errorCode || errorMessage, limitReason);
        return null;
      } finally {
        // 完了後にマップから削除
        activeGenerationsRef.current.delete(dateString);
      }
    })();

    // 進行中のPromiseを保持
    activeGenerationsRef.current.set(dateString, generationPromise);

    // 完了を待つ
    await generationPromise;
  }, [updateTask, notifyCompletion]);

  // 完了コールバックを登録
  const subscribeToCompletion = useCallback((
    dateString: string,
    callback: CompletionCallback
  ): (() => void) => {
    if (!completionCallbacksRef.current.has(dateString)) {
      completionCallbacksRef.current.set(dateString, new Set());
    }
    completionCallbacksRef.current.get(dateString)!.add(callback);

    // クリーンアップ関数を返す
    return () => {
      const callbacks = completionCallbacksRef.current.get(dateString);
      if (callbacks) {
        callbacks.delete(callback);
        if (callbacks.size === 0) {
          completionCallbacksRef.current.delete(dateString);
        }
      }
    };
  }, []);

  // このセッションで生成に成功した最新の結果を取得
  // （ref読み取りのみで依存が無く、再生成されない安定な関数）
  const getLatestResult = useCallback((dateString: string): AIReflectionData | null => {
    const result = resultsRef.current.get(dateString);
    return result?.generation === diaryGeneration(dateString) ? result.reflection : null;
  }, []);

  const value: AIReflectionContextType = {
    generationTasks,
    getGenerationStatus,
    getGenerationTask,
    startGeneration,
    subscribeToCompletion,
    getLatestResult,
  };

  return (
    <AIReflectionContext.Provider value={value}>
      {children}
    </AIReflectionContext.Provider>
  );
};

/**
 * AIReflectionContextを使用するカスタムフック
 */
export const useAIReflectionContext = (): AIReflectionContextType => {
  const context = useContext(AIReflectionContext);
  if (!context) {
    throw new Error('useAIReflectionContext must be used within an AIReflectionProvider');
  }
  return context;
};
