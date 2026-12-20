import { useCopy } from '../i18n';
/**
 * MonthlyInsightScreen - 月次インサイト詳細画面
 *
 * 月選択ナビゲーションと履歴表示機能を持つフル機能のインサイト画面
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Animated } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSubscription } from '../contexts/SubscriptionContext';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, getColors } from '../theme';
import { useTheme } from '../contexts/ThemeContext';
import { useMonthlyInsight, MIN_ENTRIES_FOR_MONTHLY_INSIGHT } from '../hooks/useMonthlyInsight';
import { useAIConsentGate } from '../hooks/useAIConsentGate';
import { useHorizontalSwipe, SCREEN_EDGE_BACK_WIDTH } from '../hooks/useHorizontalSwipe';
import { MonthlyInsightCard, MonthSelector, InsightHistoryList, InsightTeaserCard } from '../components/insight';
import { monthlyToHistoryItem } from '../utils/insightHistoryAdapters';
import ScreenHeader from '../components/common/ScreenHeader';
import type { RootStackParamList } from '../types/navigation';

type MonthlyInsightScreenRouteProp = RouteProp<RootStackParamList, 'MonthlyInsight'>;

const MonthlyInsightScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<MonthlyInsightScreenRouteProp>();
  const { t, locale } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const { isPremium } = useSubscription();

  const { monthKey: initialMonthKey } = route.params || {};
  const [historyVisible, setHistoryVisible] = useState(false);
  const [isHorizontalSwiping, setIsHorizontalSwiping] = useState(false);

  const {
    insight,
    recentInsights,
    state,
    error,
    currentMonthEntryCount,
    canGenerateInsight,
    loadOrGenerateCurrentMonthInsight,
    loadInsightForMonth,
    loadRecentInsights,
    currentMonthInfo,
    selectMonth,
    goToPreviousMonth,
    goToNextMonth,
    canGoToNextMonth,
    isCurrentMonthCached,
    regenerateCurrentMonthInsight,
    canRegenerate,
  } = useMonthlyInsight({ initialMonthKey });

  // 初期化時にふりかえり履歴を読み込み
  useEffect(() => {
    loadRecentInsights();
  }, [loadRecentInsights]);

  // 月が変更されたらキャッシュを確認して読み込み
  // selectMonth 後は state === 'loading' になるので、それも含める
  useEffect(() => {
    if (isCurrentMonthCached && !insight && (state === 'idle' || state === 'loading')) {
      loadInsightForMonth(currentMonthInfo.monthKey);
    }
  }, [isCurrentMonthCached, insight, loadInsightForMonth, currentMonthInfo.monthKey, state]);

  // 戻るハンドラ
  const handleClose = () => {
    navigation.goBack();
  };

  // AIが生成・再生成している最中か（保存分の読み込み中は含めない）
  // この間は画面のスワイプを受け付けず、読んでいる途中でうっかり月が変わるのを防ぐ。矢印ボタンは使える
  const isGenerating = state === 'loading' && (!isCurrentMonthCached || insight !== null);
  const isGeneratingRef = useRef(isGenerating);
  useEffect(() => {
    isGeneratingRef.current = isGenerating;
  }, [isGenerating]);

  // 月セレクター＋本文の左右スワイプで前後の月へ（日記入力画面と同じく画面のどこを払っても動く）
  // 左に払う＝次の月、右に払う＝前の月。左端の帯は「戻る」に譲る
  const swipe = useHorizontalSwipe({
    onPrevious: goToPreviousMonth,
    onNext: goToNextMonth,
    onSwipeActiveChange: setIsHorizontalSwiping,
    canStart: () => !isGeneratingRef.current,
    canGoNext: canGoToNextMonth,
    startEdgeInset: SCREEN_EDGE_BACK_WIDTH,
  });

  // AIに送る前に同意を確かめる（同意がまだ・内容が新しくなったときは、その場で同意画面を出す）
  const { requestConsent, isCheckingConsent, consentModal } = useAIConsentGate(currentMonthInfo.monthKey);

  // 生成ハンドラ
  const handleGenerate = () => {
    // 保存済みのものを読み直すだけなら、AI には何も送らない
    if (isCurrentMonthCached) void loadOrGenerateCurrentMonthInsight();
    else void requestConsent(() => void loadOrGenerateCurrentMonthInsight());
  };

  // 再生成ハンドラ
  const handleRegenerate = async () => {
    await requestConsent(() => void regenerateCurrentMonthInsight());
  };

  // 履歴アイテムを変換
  const historyItems = useMemo(
    () => recentInsights.map(doc => monthlyToHistoryItem(doc, locale)),
    [recentInsights, locale]
  );

  // 履歴から月を選択
  const handleSelectFromHistory = useCallback((monthKey: string) => {
    selectMonth(monthKey);
    loadInsightForMonth(monthKey);
  }, [selectMonth, loadInsightForMonth]);

  // 履歴を開く
  const handleOpenHistory = useCallback(() => {
    loadRecentInsights();
    setHistoryVisible(true);
  }, [loadRecentInsights, setHistoryVisible]);

  // コンテンツ表示
  const renderContent = () => {
    // ローディング中
    if (state === 'loading') {
      const isRegeneration = isCurrentMonthCached && insight !== null;
      const isLoadingFromCache = isCurrentMonthCached && !isRegeneration;
      return (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={themeColors.primary} />
          <Text style={[styles.loadingText, { color: themeColors.text.secondary }]}>
            {isRegeneration
              ? t('regenerating')
              : isLoadingFromCache
                ? t('loadingReflection')
                : t('analyzeMonth')}
          </Text>
          {!isRegeneration && !isLoadingFromCache && (
            <Text style={[styles.loadingSubtext, { color: themeColors.text.secondary }]}>
              {t('monthLoading')}
            </Text>
          )}
        </View>
      );
    }

    // エラー
    if (state === 'error' && error) {
      return (
        <View style={styles.centerContainer}>
          <Ionicons name="alert-circle" size={48} color={themeColors.error} />
          <Text style={[styles.errorText, { color: themeColors.text.primary }]}>
            {t('reflectionFailed')}
          </Text>
          <Text style={[styles.errorSubtext, { color: themeColors.text.secondary }]}>
            {error === 'MONTHLY_LIMIT_REACHED' ? t('aiMonthLimit')
              : error === 'REGENERATE_NOT_ALLOWED' ? t('aiRegenerate')
              : error === 'DAILY_LIMIT_REACHED' ? t('aiDayLimit')
              : error === 'MODEL_SAFETY_BLOCKED' ? t('aiSafety') : t('noteNetwork')}
          </Text>
          <TouchableOpacity
            style={[styles.retryButton, { backgroundColor: themeColors.primary }, isCheckingConsent && styles.buttonDisabled]}
            onPress={handleGenerate}
            disabled={isCheckingConsent}
          >
            <Text style={[styles.retryButtonText, { color: themeColors.text.inverse }]}>
              {t('retryAI')}
            </Text>
          </TouchableOpacity>
        </View>
      );
    }

    // データ不足（ただし記録数が増えて生成可能になった場合は生成画面を表示）
    if (state === 'insufficient_data' && !canGenerateInsight) {
      return (
        <View style={styles.centerContainer}>
          <Ionicons name="calendar-outline" size={48} color={themeColors.text.secondary} />
          <Text style={[styles.emptyTitle, { color: themeColors.text.primary }]}>
            {t('needEntries')}
          </Text>
          <Text style={[styles.emptyText, { color: themeColors.text.secondary }]}>
            {t('needMonth', { n: MIN_ENTRIES_FOR_MONTHLY_INSIGHT })}
          </Text>
          <Text style={[styles.emptySubtext, { color: themeColors.text.secondary }]}>
            {t('recordedMonth', { n: currentMonthEntryCount })}
          </Text>

          {recentInsights.length > 0 && (
            <TouchableOpacity
              style={[styles.historyButton, { borderColor: themeColors.primary }]}
              onPress={handleOpenHistory}
            >
              <Ionicons name="time-outline" size={18} color={themeColors.primary} />
              <Text style={[styles.historyButtonText, { color: themeColors.primary }]}>
                {t('pickHistory')}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      );
    }

    // インサイトあり
    if (insight) {
      return (
        <View style={styles.insightContainer}>
          <MonthlyInsightCard
            insight={insight}
            onRegenerate={handleRegenerate}
            canRegenerate={canRegenerate}
            scrollEnabled={!isHorizontalSwiping}
          />
        </View>
      );
    }

    // 生成待ち（キャッシュがない場合）
    if (canGenerateInsight && !isCurrentMonthCached) {
      return (
        <View style={styles.centerContainer}>
          <View style={[styles.sparkleIcon, { backgroundColor: `${themeColors.primary}20` }]}>
            <Ionicons name="sparkles" size={40} color={themeColors.primary} />
          </View>
          <Text style={[styles.readyTitle, { color: themeColors.text.primary }]}>
            {t('createMonthly')}
          </Text>
          <Text style={[styles.readyText, { color: themeColors.text.secondary }]}>
            {currentMonthInfo.startDate.replace(/-/g, '/')} 〜 {currentMonthInfo.endDate.replace(/-/g, '/')}
          </Text>
          <Text style={[styles.readySubtext, { color: themeColors.text.secondary }]}>
            {t('introMonth', { n: currentMonthEntryCount })}
          </Text>
          <TouchableOpacity
            style={[styles.generateButton, { backgroundColor: themeColors.primary }, isCheckingConsent && styles.buttonDisabled]}
            onPress={handleGenerate}
            disabled={isCheckingConsent}
          >
            <Ionicons name="analytics" size={20} color={themeColors.text.inverse} />
            <Text style={[styles.generateButtonText, { color: themeColors.text.inverse }]}>
              {t('createReflection')}
            </Text>
          </TouchableOpacity>
        </View>
      );
    }

    // デフォルト（データなし・生成不可）
    return (
      <View style={styles.centerContainer}>
        <Ionicons name="analytics-outline" size={48} color={themeColors.text.secondary} />
        <Text style={[styles.emptyTitle, { color: themeColors.text.primary }]}>
          {t('noMonthly')}
        </Text>
        <Text style={[styles.emptyText, { color: themeColors.text.secondary }]}>
          {t('minDays', { n: MIN_ENTRIES_FOR_MONTHLY_INSIGHT })}
        </Text>
        <Text style={[styles.emptySubtext, { color: themeColors.text.secondary }]}>
          {t('recordedMonth', { n: currentMonthEntryCount })}
        </Text>

        {recentInsights.length > 0 && (
          <TouchableOpacity
            style={[styles.historyButton, { borderColor: themeColors.primary }]}
            onPress={handleOpenHistory}
          >
            <Ionicons name="time-outline" size={18} color={themeColors.primary} />
            <Text style={[styles.historyButtonText, { color: themeColors.primary }]}>
              {t('pickHistory')}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  // 無料ユーザーにはサンプルのチラ見せとプレミアム導線を表示
  if (!isPremium) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]} edges={['top']}>
        <ScreenHeader
          title={t('monthlyTitle')}
          leftAction={{ type: 'backIcon', onPress: handleClose }}
        />
        <InsightTeaserCard
          type="monthly"
          onUpgrade={() => navigation.navigate('Paywall', { source: 'monthly_insight_teaser' })}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]} edges={['top']}>
      {/* ヘッダー（他画面と同じ戻るボタン） */}
      <ScreenHeader
        title={t('monthlyTitle')}
        leftAction={{ type: 'backIcon', onPress: handleClose }}
        rightAction={{ type: 'icon', iconName: 'time-outline', onPress: handleOpenHistory }}
      />

      {/* 月セレクター＋本文（まとめて左右スワイプで前後の月へ） */}
      <Animated.View style={[styles.swipeArea, swipe.animatedStyle]} {...swipe.panHandlers}>
        <MonthSelector
          monthInfo={currentMonthInfo}
          onPrevious={swipe.goPrevious}
          onNext={swipe.goNext}
          canGoNext={canGoToNextMonth}
        />

        {/* コンテンツ */}
        <View style={styles.content}>
          {renderContent()}
        </View>
      </Animated.View>

      {/* 履歴モーダル */}
      <InsightHistoryList
        visible={historyVisible}
        onClose={() => setHistoryVisible(false)}
        items={historyItems}
        onSelectItem={handleSelectFromHistory}
        currentKey={currentMonthInfo.monthKey}
        emptyDescription={t('monthlyEmpty')}
        emptyIconName="calendar-outline"
      />
      {consentModal}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  buttonDisabled: {
    opacity: 0.5,
  },
  container: {
    flex: 1,
  },
  swipeArea: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  loadingText: {
    marginTop: spacing.md,
    fontSize: 15,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
  },
  loadingSubtext: {
    marginTop: spacing.xs,
    fontSize: 13,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
  },
  errorText: {
    marginTop: spacing.md,
    fontSize: 17,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
    textAlign: 'center',
  },
  errorSubtext: {
    marginTop: spacing.xs,
    fontSize: 13,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: 20,
  },
  retryButtonText: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
  },
  emptyTitle: {
    marginTop: spacing.md,
    fontSize: 17,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
    textAlign: 'center',
  },
  emptyText: {
    marginTop: spacing.sm,
    fontSize: 14,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    lineHeight: 20,
  },
  emptySubtext: {
    marginTop: spacing.xs,
    fontSize: 13,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
  },
  historyButton: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 20,
    borderWidth: 1,
  },
  historyButtonText: {
    marginLeft: spacing.xs,
    fontSize: 14,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
  },
  sparkleIcon: {
    width: 80,
    height: 80,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  readyTitle: {
    fontSize: 20,
    fontFamily: fonts.family.bold,
    fontWeight: '700',
    textAlign: 'center',
  },
  readyText: {
    marginTop: spacing.xs,
    fontSize: 14,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
  },
  readySubtext: {
    marginTop: spacing.sm,
    fontSize: 14,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    lineHeight: 20,
  },
  generateButton: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: 25,
  },
  generateButtonText: {
    marginLeft: spacing.sm,
    fontSize: 16,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
  },
  insightContainer: {
    flex: 1,
  },
});

export default MonthlyInsightScreen;
