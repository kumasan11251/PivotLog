import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { Animated, Alert } from 'react-native';
import type { AIReflectionData, AIReflectionState } from '../types/aiReflection';
import type { UsageLimitReason } from '../types/subscription';
import { DEFAULT_AI_USAGE_LIMITS } from '../types/subscription';
import { getDiaryByDate } from '../utils/storage';
import { useAIReflectionContext } from '../contexts/AIReflectionContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { logAnalyticsEvent } from '../services/firebase';
import { queueReviewPromptTrigger } from '../utils/reviewPromptQueue';
import type { PreviousFocusResult } from '../utils/previousFocus';

/** 構造化エラー型 */
export interface ReflectionError {
  code?: string;   // Firebase error code (e.g. 'internal', 'resource-exhausted')
  message: string; // ユーザー向け表示メッセージ
  retryable: boolean;
}

interface UseAIReflectionProps {
  dateString: string;
  formState: {
    goodTime: string;
    wastedTime: string;
    tomorrow: string;
    previousFocusResult?: PreviousFocusResult | null;
  };
  /** 利用制限チェック後のコールバック */
  onLimitReached?: (reason: UsageLimitReason) => void;
  /** プレミアムアップグレード導線のコールバック */
  onUpgrade?: () => void;
}

/** 拡張されたAIリフレクションの状態 */
export type ExtendedAIReflectionState = AIReflectionState | 'limit_reached';

interface UseAIReflectionReturn {
  /** AIリフレクションの状態 */
  reflectionState: ExtendedAIReflectionState;
  /** AIリフレクションのデータ */
  reflection: AIReflectionData | null;
  /** フェードインアニメーション用の値 */
  fadeAnim: Animated.Value;
  /** AIリフレクションを取得する */
  getReflection: () => Promise<void>;
  /** 保存済みのリフレクションを読み込む */
  loadSavedReflection: () => Promise<void>;
  /** リフレクションをリセットする */
  resetReflection: () => void;
  /** 最後に発生した利用制限の理由 */
  lastLimitReason: UsageLimitReason | null;
  /** 構造化エラー情報 */
  reflectionError: ReflectionError | null;
  /** ユーザー向けエラーメッセージ（reflectionErrorの派生値） */
  errorMessage: string | null;
}

/**
 * AIリフレクション機能を管理するカスタムフック
 * Contextを活用して画面遷移しても生成状態を保持する
 */
export const useAIReflection = ({
  dateString,
  formState,
  onLimitReached,
  onUpgrade,
}: UseAIReflectionProps): UseAIReflectionReturn => {
  const { isPremium } = useSubscription();

  // Contextから状態と関数を取得
  const {
    getGenerationStatus,
    getGenerationTask,
    startGeneration,
    subscribeToCompletion,
    getLatestResult,
  } = useAIReflectionContext();

  // ローカル表示用の状態
  const [reflection, setReflection] = useState<AIReflectionData | null>(null);
  const [lastLimitReason, setLastLimitReason] = useState<UsageLimitReason | null>(null);
  const [localError, setLocalError] = useState<boolean>(false);
  const [reflectionError, setReflectionError] = useState<ReflectionError | null>(null);
  const [fadeAnim] = useState(() => new Animated.Value(0));

  // Contextから現在の生成状態を取得
  const contextStatus = getGenerationStatus(dateString);
  const contextTask = getGenerationTask(dateString);

  // loadSavedReflectionのuseCallback依存にcontextStatusを入れると
  // generating→completedの遷移で消費側のuseEffectが再発火してしまうため、ref経由で最新値を参照する
  const contextStatusRef = useRef(contextStatus);
  useEffect(() => {
    contextStatusRef.current = contextStatus;
  }, [contextStatus]);

  // 読み取りの順序逆転対策（複数回呼ばれた場合、最新の呼び出し以外の結果を破棄する）
  const loadGenerationRef = useRef(0);

  // リフレクションをリセット
  const resetReflection = useCallback(() => {
    setReflection(null);
    setLastLimitReason(null);
    setLocalError(false);
    setReflectionError(null);
    fadeAnim.setValue(0);
  }, [fadeAnim]);

  // リフレクションを表示状態にする
  const showReflection = useCallback((data: AIReflectionData) => {
    setReflection(data);
    setLocalError(false);
    setReflectionError(null);
    fadeAnim.setValue(1); // 保存済みは即座に表示
  }, [fadeAnim]);

  // 保存済みのリフレクションを読み込む
  const loadSavedReflection = useCallback(async () => {
    // refの直接比較はawaitを跨いでTSの型絞り込みが残るため、getter経由で毎回読み直す
    const currentStatus = () => contextStatusRef.current;

    // 生成中の場合は何もしない（コールバックで結果を受け取る）
    if (currentStatus() === 'generating') {
      return;
    }

    const generation = ++loadGenerationRef.current;

    try {
      const diary = await getDiaryByDate(dateString);

      // 順序逆転ガード: この読み取りが最新の呼び出しでなければ破棄
      if (generation !== loadGenerationRef.current) return;
      // ガードはawait解決後に再評価する
      // （マウント時に開始した読み取りが生成完了後に解決するケースで、古い判断で表示を消さないため）
      if (currentStatus() === 'generating') return;

      // ストレージとメモリ（このセッションの生成結果）の新しい方を採用する。
      // ストレージ優先だと書き込みキュー落ち時に古い結果が新しい再生成結果を覆い、
      // メモリ優先だと他端末での再生成結果を古いメモリが覆うため、generatedAtで判定する
      const stored = diary?.aiReflection ?? null;
      const memory = getLatestResult(dateString);
      const latest = stored && memory
        ? (stored.generatedAt >= memory.generatedAt ? stored : memory)
        : (stored ?? memory);

      // 生成成功したのに保存済み再読込でaiReflectionが見つからないケースの再発監視
      if (!stored && memory && currentStatus() === 'completed') {
        logAnalyticsEvent('ai_reflection_reload_miss');
      }

      if (latest) {
        showReflection(latest);
      } else if (currentStatus() !== 'completed') {
        // completed時はリセットしない（このセッションの生成結果の表示を保護する保険）
        resetReflection();
      }
    } catch (error) {
      console.error('リフレクションの読み込みに失敗:', error);
      if (generation !== loadGenerationRef.current) return;
      if (currentStatus() === 'generating') return;

      // 読み取り失敗でもメモリの生成結果があれば表示を維持する
      const memory = getLatestResult(dateString);
      if (memory) {
        showReflection(memory);
      } else if (currentStatus() !== 'completed') {
        resetReflection();
      }
    }
  }, [dateString, resetReflection, getLatestResult, showReflection]);

  // 生成完了時のコールバックを登録
  useEffect(() => {
    const unsubscribe = subscribeToCompletion(dateString, (result, error, limitReason) => {
      if (result) {
        setReflection(result);
        setLocalError(false);

        // 気づきを受け取った直後は満足度が高い瞬間。ここではダイアログを出さず、
        // ホームに戻ったときにレビュー依頼を試せるよう預けておく（ガードは useReviewRequest 側）
        queueReviewPromptTrigger('ai_reflection');

        // フェードインアニメーション
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 200,
          useNativeDriver: true,
        }).start();
      } else if (limitReason) {
        setLastLimitReason(limitReason);
        setLocalError(true);

        // コールバックを呼び出し
        if (onLimitReached) {
          onLimitReached(limitReason);
        }

        // 利用制限エラーのアラート表示
        showLimitAlert(limitReason, {
          monthlyLimit: !isPremium ? DEFAULT_AI_USAGE_LIMITS.freeMonthlyReflectionLimit : undefined,
          onUpgrade,
        });
      } else if (error) {
        setLocalError(true);
        if (error === 'MODEL_SAFETY_BLOCKED') {
          setReflectionError({
            code: 'MODEL_SAFETY_BLOCKED',
            message: '安全性フィルタにより生成できませんでした。日記の内容を変更してお試しください。',
            retryable: false,
          });
        } else if (error === 'AI_SERVICE_UNAVAILABLE') {
          setReflectionError({
            code: 'AI_SERVICE_UNAVAILABLE',
            message: 'ただいまAI機能をご利用いただけません。時間をおいてもう一度お試しください。',
            retryable: true,
          });
        } else {
          setReflectionError({
            code: error,
            message: '生成に失敗しました。もう一度お試しください。',
            retryable: true,
          });
        }
      }
    });

    return unsubscribe;
  }, [dateString, subscribeToCompletion, fadeAnim, onLimitReached, isPremium, onUpgrade]);

  // AIリフレクションを取得する
  const getReflection = useCallback(async () => {
    fadeAnim.setValue(0);
    setLocalError(false);
    setReflectionError(null);
    setLastLimitReason(null);

    try {
      logAnalyticsEvent('ai_reflection_requested');
      await startGeneration({ dateString, formState });
    } catch (error) {
      // エラーは subscribeToCompletion のコールバックで処理される
      console.error('リフレクション生成の開始に失敗:', error);
    }
  }, [dateString, formState, fadeAnim, startGeneration]);

  // reflectionStateはContextの状態とローカル状態から導出
  const reflectionState: ExtendedAIReflectionState = useMemo(() => {
    // Contextで生成中ならloading
    if (contextStatus === 'generating') {
      return 'loading';
    }

    // エラーまたは利用制限
    if (contextStatus === 'error' && contextTask?.limitReason) {
      return 'limit_reached';
    }
    if (localError && lastLimitReason) {
      return 'limit_reached';
    }
    if (contextStatus === 'error' || localError) {
      return 'error';
    }

    // リフレクションがあればloaded
    if (reflection) {
      return 'loaded';
    }

    return 'idle';
  }, [contextStatus, contextTask, reflection, localError, lastLimitReason]);

  return {
    reflectionState,
    reflection,
    fadeAnim,
    getReflection,
    loadSavedReflection,
    resetReflection,
    lastLimitReason,
    reflectionError,
    errorMessage: reflectionError?.message ?? null,
  };
};

interface ShowLimitAlertOptions {
  monthlyLimit?: number;
  featureName?: string;
  onUpgrade?: () => void;
}

/**
 * 利用制限エラーのアラートを表示
 */
export function showLimitAlert(
  limitReason: UsageLimitReason,
  options: ShowLimitAlertOptions = {},
): void {
  const { monthlyLimit, featureName = 'AIふりかえり', onUpgrade } = options;
  const buttons: { text: string; style?: 'cancel' | 'default' | 'destructive'; onPress?: () => void }[] = [
    { text: '閉じる', style: 'cancel' },
  ];
  if (onUpgrade) {
    buttons.push({ text: 'プレミアムを見る', onPress: onUpgrade });
  }

  switch (limitReason) {
    case 'MONTHLY_LIMIT_REACHED':
      Alert.alert(
        '今月の利用上限に達しました',
        monthlyLimit != null
          ? `無料プランでは月${monthlyLimit}回まで${featureName}機能をご利用いただけます。プレミアムプランにアップグレードすると無制限にご利用いただけます。`
          : `${featureName}の今月の利用上限に達しました。`,
        buttons,
      );
      break;

    case 'REGENERATE_NOT_ALLOWED':
      Alert.alert(
        '再生成はプレミアム機能です',
        featureName === 'AIふりかえり'
          ? '無料プランでは同じ日記のAIふりかえりを再生成することはできません。'
          : `無料プランでは${featureName}の再生成はご利用いただけません。`,
        buttons,
      );
      break;

    case 'DAILY_LIMIT_REACHED':
      Alert.alert(
        '本日の利用上限に達しました',
        '明日以降に再度お試しください。',
        [{ text: '閉じる', style: 'cancel' }],
      );
      break;

    default:
      Alert.alert('エラー', 'AIの生成に失敗しました。もう一度お試しください。');
  }
}
