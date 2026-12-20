import { useCopy } from '../../i18n';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import { useSubscription } from '../../contexts/SubscriptionContext';
import { useAIReflection, showLimitAlert } from '../../hooks/useAIReflection';
import { useAIReflectionLimit } from '../../hooks/useAIReflectionLimit';
import type { DiaryFormState } from '../../hooks/useDiaryEntry';
import { DEFAULT_AI_USAGE_LIMITS } from '../../types/subscription';
import { hasValidAIConsent, recordAIConsent } from '../../utils/storage';
import { dismissKeyboardAndWait } from '../../utils/keyboard';
import WelcomeOfferNotice from '../common/WelcomeOfferNotice';
import AIConsentModal from '../common/AIConsentModal';
import AIReflectionCard from './AIReflectionCard';
import AIReflectionButton from './AIReflectionButton';
import AIReflectionLimitCard from './AIReflectionLimitCard';
import AIReflectionLoading from './AIReflectionLoading';
import { spacing } from '../../theme';

/** 日記画面からペイウォールへ渡す導線の種別（limit_reached: 月の無料枠を使い切った / regenerate: 無料ユーザーの再生成） */
export type DiaryPaywallSource = 'limit_reached' | 'regenerate';

interface Props {
  flushPendingSave: () => Promise<boolean>;
  dateString: string;
  formState: DiaryFormState;
  onNavigateToPaywall: (source: DiaryPaywallSource) => void;
}

const DiaryAIReflectionSection: React.FC<Props> = ({ dateString, formState, onNavigateToPaywall, flushPendingSave }) => {
  const { t } = useCopy();
  const { isPremium } = useSubscription();
  const [showConsentModal, setShowConsentModal] = useState(false);
  const openPaywallForLimit = useCallback(() => onNavigateToPaywall('limit_reached'), [onNavigateToPaywall]);
  const {
    reflectionState,
    reflection,
    fadeAnim,
    getReflection,
    loadSavedReflection,
    errorMessage,
    reflectionError,
  } = useAIReflection({ dateString, formState, onUpgrade: openPaywallForLimit });
  const hasLocalReflection = reflectionState === 'loaded' && reflection !== null;
  const {
    remainingThisMonth,
    monthlyUsed,
    monthlyLimit,
    canRegenerate,
    canGenerate,
    limitReason,
    isUnverified: isLimitUnverified,
    isLoading: isLimitLoading,
    refreshUsage,
  } = useAIReflectionLimit({ diaryDate: dateString, hasLocalReflection });

  useEffect(() => { loadSavedReflection(); }, [loadSavedReflection]);

  const executeGetReflection = useCallback(async () => {
    if (!(await flushPendingSave())) {
      Alert.alert(t('saveEntryFailed'), t('checkEntry'));
      return;
    }
    await getReflection();
    refreshUsage();
  }, [flushPendingSave, getReflection, refreshUsage, t]);

  const handleGetReflection = useCallback(async () => {
    // Modal表示やカード→ローディングのレイアウト変更がキーボード非表示と重ならないよう、
    // キーボードを閉じ切ってから進める（iOSの KeyboardAvoidingView 余白崩れ対策）
    await dismissKeyboardAndWait();
    if (!(await hasValidAIConsent())) {
      setShowConsentModal(true);
      return;
    }
    if (!isPremium && hasLocalReflection) {
      onNavigateToPaywall('regenerate');
      return;
    }
    if (!canGenerate && limitReason) {
      showLimitAlert(limitReason, {
        monthlyLimit: !isPremium ? DEFAULT_AI_USAGE_LIMITS.freeMonthlyReflectionLimit : undefined,
        onUpgrade: openPaywallForLimit,
      });
      return;
    }
    await executeGetReflection();
  }, [canGenerate, executeGetReflection, hasLocalReflection, isPremium, limitReason, onNavigateToPaywall, openPaywallForLimit]);

  const handleConsent = useCallback(async () => {
    try {
      await recordAIConsent();
    } catch {
      Alert.alert(t('saveConsentFailed'), t('tryNetwork'));
      return;
    }
    setShowConsentModal(false);
    await handleGetReflection();
  }, [handleGetReflection, t]);

  const hasDiaryContent = !!(
    formState.goodTime.trim() || formState.wastedTime.trim() || formState.tomorrow.trim()
  );

  // 無料ユーザーが今月の枠を使い切っていて、まだこの日の気づきを持っていないときは
  // 灰色のボタン＋Alertではなく、カード型のプレミアム導線を出す。
  // 利用状況が取得できず未確認のとき（isLimitUnverified）はカードを出さない（本当に上限かわからないため）。
  const showLimitCard =
    !isPremium &&
    !isLimitLoading &&
    !isLimitUnverified &&
    !canGenerate &&
    limitReason === 'MONTHLY_LIMIT_REACHED' &&
    hasDiaryContent &&
    (reflectionState === 'idle' || reflectionState === 'limit_reached');

  return (
    <View>
      {reflectionState === 'loading' && <AIReflectionLoading />}
      {reflectionState === 'loaded' && reflection && (
        <AIReflectionCard
          reflection={reflection}
          fadeAnim={fadeAnim}
          onRegenerate={handleGetReflection}
          canRegenerate={canRegenerate}
          isRegenerating={false}
          isPremium={isPremium}
        />
      )}
      {reflectionState === 'error' && (
        <AIReflectionButton
          onPress={handleGetReflection}
          disabled={!hasDiaryContent}
          remainingThisMonth={remainingThisMonth}
          isPremium={isPremium}
          isLimitReached={!canGenerate}
          isFeatureLocked={!isPremium && !isLimitLoading && !canGenerate}
          errorMessage={errorMessage}
          retryable={reflectionError?.retryable ?? true}
        />
      )}
      {showLimitCard && (
        <AIReflectionLimitCard
          dateString={dateString}
          monthlyLimit={monthlyLimit ?? DEFAULT_AI_USAGE_LIMITS.freeMonthlyReflectionLimit}
          usedThisMonth={monthlyUsed}
          onUpgrade={openPaywallForLimit}
        />
      )}
      {!showLimitCard && (reflectionState === 'idle' || reflectionState === 'limit_reached') && (
        <AIReflectionButton
          onPress={handleGetReflection}
          disabled={!hasDiaryContent}
          remainingThisMonth={remainingThisMonth}
          isPremium={isPremium}
          isLimitReached={!canGenerate}
          isFeatureLocked={!isPremium && !isLimitLoading && !canGenerate}
        />
      )}
      <WelcomeOfferNotice
        source="limit_reached"
        enabled={
          !isPremium && !isLimitLoading && !isLimitUnverified &&
          remainingThisMonth !== null && remainingThisMonth <= 0 && reflectionState !== 'loading'
        }
        style={{ marginTop: spacing.lg, marginHorizontal: spacing.padding.screen }}
      />
      <AIConsentModal
        visible={showConsentModal}
        onConsent={handleConsent}
        onCancel={() => setShowConsentModal(false)}
      />
    </View>
  );
};

export default DiaryAIReflectionSection;
