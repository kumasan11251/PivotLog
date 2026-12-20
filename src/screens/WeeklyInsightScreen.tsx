import { useCopy } from '../i18n';
/**
 * WeeklyInsightScreen - 週次インサイト詳細画面
 *
 * 週選択ナビゲーションと履歴表示機能を持つフル機能のインサイト画面
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Animated } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, useFocusEffect, RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, getColors } from '../theme';
import { useTheme } from '../contexts/ThemeContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { useWeeklyInsight, isLastWeek, isCurrentWeek, MIN_ENTRIES_FOR_INSIGHT } from '../hooks/useWeeklyInsight';
import { useAIConsentGate } from '../hooks/useAIConsentGate';
import { useHorizontalSwipe, SCREEN_EDGE_BACK_WIDTH } from '../hooks/useHorizontalSwipe';
import { WeeklyInsightCard, WeekSelector, InsightHistoryList, InsightTeaserCard } from '../components/insight';
import { WeeklyInsightCardV2 } from '../components/insight/WeeklyInsightCardV2';
import { WeeklyInsightCardV3 } from '../components/insight/WeeklyInsightCardV3';
import { isWeeklyInsightV2, isWeeklyInsightV3 } from '../types/weeklyInsight';
import { weeklyToHistoryItem } from '../utils/insightHistoryAdapters';
import ScreenHeader from '../components/common/ScreenHeader';
import type { RootStackParamList } from '../types/navigation';
import { queueReviewPromptTrigger } from '../utils/reviewPromptQueue';

type WeeklyInsightScreenRouteProp = RouteProp<RootStackParamList, 'WeeklyInsight'>;

const WeeklyInsightScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<WeeklyInsightScreenRouteProp>();
  const { t, locale } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const { isPremium } = useSubscription();
  const { weekKey: initialWeekKey } = route.params || {};
  const [historyVisible, setHistoryVisible] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [isHorizontalSwiping, setIsHorizontalSwiping] = useState(false);

  const handleNavigateToPaywall = useCallback(() => {
    navigation.navigate('Paywall', { source: 'weekly_insight' });
  }, [navigation]);

  const {
    insight,
    recentInsights,
    state,
    error,
    currentWeekEntryCount,
    currentWeekEntryDates,
    canGenerateInsight,
    isWeekEndEntryMissing,
    loadOrGenerateCurrentWeekInsight,
    loadInsightForWeek,
    loadRecentInsights,
    currentWeekInfo,
    selectWeek,
    goToPreviousWeek,
    goToNextWeek,
    canGoToNextWeek,
    isCurrentWeekCached,
    refreshCacheStatus,
    regenerateCurrentWeekInsight,
    canRegenerate,
    remainingThisMonth,
  } = useWeeklyInsight({ initialWeekKey, onUpgrade: handleNavigateToPaywall });

  // 初期化時にインサイト履歴を読み込み
  useEffect(() => {
    loadRecentInsights();
  }, [loadRecentInsights]);

  // 週が変更されたらキャッシュを確認して読み込み
  // selectWeek 後は state === 'loading' になるので、それも含める
  // バックグラウンド生成中の場合はhookのuseEffectで状態が同期される
  useEffect(() => {
    if (isCurrentWeekCached && !insight && (state === 'idle' || state === 'loading')) {
      loadInsightForWeek(currentWeekInfo.weekKey);
    }
  }, [isCurrentWeekCached, insight, loadInsightForWeek, currentWeekInfo.weekKey, state]);

  // 戻るハンドラ
  const handleClose = () => {
    navigation.goBack();
  };

  // 日記入力画面などから戻ってきたら、その週の記録数を再確認する
  // （日曜に「今日の日記を書いてから」の帯から日記を書いて戻ったとき、帯と記録数がすぐ最新になるように）
  // 初回表示はフックのマウント時チェックに任せ、一度離れて戻ってきたときだけ再確認する
  const hasBlurredRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (hasBlurredRef.current) {
        refreshCacheStatus();
      }
      return () => {
        hasBlurredRef.current = true;
      };
    }, [refreshCacheStatus])
  );

  // 「今日の日記を書いてから」の帯 → その週の終わり（日曜）の日記入力画面へ
  const handleWriteWeekEndEntry = useCallback(() => {
    navigation.navigate('DiaryEntry', { initialDate: currentWeekInfo.endDate });
  }, [navigation, currentWeekInfo.endDate]);

  // AIが生成・再生成している最中か（保存分の読み込み中は含めない）
  // この間は画面のスワイプを受け付けず、読んでいる途中でうっかり週が変わるのを防ぐ。矢印ボタンは使える
  const isGenerating = state === 'loading' && (!isCurrentWeekCached || isRegenerating);
  const isGeneratingRef = useRef(isGenerating);
  useEffect(() => {
    isGeneratingRef.current = isGenerating;
  }, [isGenerating]);

  // 生成（保存分の読み込みではなく）を待って結果が表示されたら、
  // ホームに戻ったときにレビュー依頼を試せるよう預けておく。ここでダイアログは出さない
  const wasGeneratingRef = useRef(false);
  useEffect(() => {
    if (wasGeneratingRef.current && state === 'loaded' && insight) {
      queueReviewPromptTrigger('weekly_insight');
    }
    wasGeneratingRef.current = isGenerating;
  }, [isGenerating, state, insight]);

  // 週セレクター＋本文の左右スワイプで前後の週へ（日記入力画面と同じく画面のどこを払っても動く）
  // 左に払う＝次の週、右に払う＝前の週。左端の帯は「戻る」に譲る
  const swipe = useHorizontalSwipe({
    onPrevious: goToPreviousWeek,
    onNext: goToNextWeek,
    onSwipeActiveChange: setIsHorizontalSwiping,
    canStart: () => !isGeneratingRef.current,
    canGoNext: canGoToNextWeek,
    startEdgeInset: SCREEN_EDGE_BACK_WIDTH,
  });

  // AIに送る前に同意を確かめる（同意がまだ・内容が新しくなったときは、その場で同意画面を出す）
  const { requestConsent, isCheckingConsent, consentModal } = useAIConsentGate(currentWeekInfo.weekKey);

  // 生成ハンドラ
  const handleGenerate = () => {
    // 保存済みのものを読み直すだけなら、AI には何も送らない
    if (isCurrentWeekCached) void loadOrGenerateCurrentWeekInsight();
    else void requestConsent(() => void loadOrGenerateCurrentWeekInsight());
  };

  // 再生成ハンドラ
  const regenerate = async () => {
    setIsRegenerating(true);
    try {
      await regenerateCurrentWeekInsight();
    } finally {
      setIsRegenerating(false);
    }
  };
  const handleRegenerate = async () => {
    // 無料の人はペイウォールへ進むだけで、AI には何も送らない
    if (!isPremium) await regenerate();
    else await requestConsent(() => void regenerate());
  };

  // 週セレクターのバッジ（日曜は今週もふりかえり対象になる）
  const weekBadgeLabel = isCurrentWeek(currentWeekInfo.weekKey)
    ? t('thisWeek')
    : isLastWeek(currentWeekInfo.weekKey)
      ? t('lastWeekLabel')
      : null;

  // 履歴アイテムを変換
  const historyItems = useMemo(
    () => recentInsights.map(doc => weeklyToHistoryItem(doc, locale)),
    [recentInsights, locale]
  );

  // 履歴から週を選択
  const handleSelectFromHistory = useCallback((weekKey: string) => {
    selectWeek(weekKey);
    // 選択した週のインサイトを読み込み
    loadInsightForWeek(weekKey);
  }, [selectWeek, loadInsightForWeek]);

  // 履歴を開く
  const handleOpenHistory = useCallback(() => {
    loadRecentInsights();
    setHistoryVisible(true);
  }, [loadRecentInsights]);

  // コンテンツ表示
  const renderContent = () => {
    // ローディング中
    if (state === 'loading') {
      // 再生成中、キャッシュからの読み込み、新規生成で表示を変える
      const isLoadingFromCache = isCurrentWeekCached && !isRegenerating;
      const loadingMessage = isRegenerating
        ? t('regenerating')
        : isLoadingFromCache
          ? t('loadingReflection')
          : t('analyzeWeek');
      return (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={themeColors.primary} />
          <Text style={[styles.loadingText, { color: themeColors.text.secondary }]}>
            {loadingMessage}
          </Text>
          {!isLoadingFromCache && !isRegenerating && (
            <Text style={[styles.loadingSubtext, { color: themeColors.text.secondary }]}>
              {t('weekLoading')}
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
            {t('needWeek', { n: MIN_ENTRIES_FOR_INSIGHT })}
          </Text>
          <Text style={[styles.emptySubtext, { color: themeColors.text.secondary }]}>
            {t('recordedWeek', { n: currentWeekEntryCount })}
          </Text>

          {/* 他の週を選択する提案 */}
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
      // 保存形式（V3 / V2 / V1）で表示を分岐。新規生成は常にV3、V2以前は保存済み分の読み返し用
      // 再生成中はローディング画面が表示されるため、ここでは常にfalse
      if (isWeeklyInsightV3(insight)) {
        return (
          <WeeklyInsightCardV3
            insight={insight}
            onRegenerate={handleRegenerate}
            canRegenerate={canRegenerate}
            isRegenerating={false}
            isPremium={isPremium}
            scrollEnabled={!isHorizontalSwiping}
          />
        );
      }
      return isWeeklyInsightV2(insight) ? (
        <WeeklyInsightCardV2
          insight={insight}
          onRegenerate={handleRegenerate}
          canRegenerate={canRegenerate}
          isRegenerating={false}
          isPremium={isPremium}
          scrollEnabled={!isHorizontalSwiping}
        />
      ) : (
        <WeeklyInsightCard
          insight={insight}
          onRegenerate={handleRegenerate}
          canRegenerate={canRegenerate}
          isRegenerating={false}
          isPremium={isPremium}
          scrollEnabled={!isHorizontalSwiping}
        />
      );
    }

    // 無料枠を使い切った週はチラ見せとプレミアム導線を表示（生成ボタンの代わり）
    if (!isPremium && remainingThisMonth === 0 && canGenerateInsight && !isCurrentWeekCached) {
      return (
        <InsightTeaserCard
          type="weekly"
          onUpgrade={() => navigation.navigate('Paywall', { source: 'weekly_insight_teaser' })}
        />
      );
    }

    // 生成待ち（キャッシュがない場合）
    if (canGenerateInsight && !isCurrentWeekCached) {
      return (
        <View style={styles.centerContainer}>
          <View style={[styles.sparkleIcon, { backgroundColor: `${themeColors.primary}20` }]}>
            <Ionicons name="sparkles" size={40} color={themeColors.primary} />
          </View>
          <Text style={[styles.readyTitle, { color: themeColors.text.primary }]}>
            {t('createWeekly')}
          </Text>
          <Text style={[styles.readySubtext, { color: themeColors.text.secondary }]}>
            {t('introWeek', { n: currentWeekEntryCount })}
          </Text>
          {/* 日曜に今週をふりかえるとき、今日の日記がまだなら一言だけ添える（生成は止めない） */}
          {isWeekEndEntryMissing && (
            <TouchableOpacity
              style={[styles.hintRow, { backgroundColor: `${themeColors.primary}12` }]}
              onPress={handleWriteWeekEndEntry}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={t('writeToday')}
            >
              <Ionicons name="create-outline" size={16} color={themeColors.primary} />
              <Text style={[styles.hintText, { color: themeColors.text.secondary }]}>
                {t('writeBefore')}
              </Text>
              <Ionicons name="chevron-forward" size={16} color={themeColors.primary} />
            </TouchableOpacity>
          )}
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
          {t('noWeekly')}
        </Text>
        <Text style={[styles.emptyText, { color: themeColors.text.secondary }]}>
          {t('minDays', { n: MIN_ENTRIES_FOR_INSIGHT })}
        </Text>
        <Text style={[styles.emptySubtext, { color: themeColors.text.secondary }]}>
          {t('recordedWeek', { n: currentWeekEntryCount })}
        </Text>

        {/* 他の週を選択する提案 */}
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

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]} edges={['top']}>
      {/* ヘッダー（他画面と同じ戻るボタン） */}
      <ScreenHeader
        title={t('weeklyTitle')}
        leftAction={{ type: 'backIcon', onPress: handleClose }}
        rightAction={{ type: 'icon', iconName: 'time-outline', onPress: handleOpenHistory }}
      />

      {/* 週選択ナビゲーション＋本文（まとめて左右スワイプで前後の週へ） */}
      <Animated.View style={[styles.swipeArea, swipe.animatedStyle]} {...swipe.panHandlers}>
        <WeekSelector
          startDate={currentWeekInfo.startDate}
          endDate={currentWeekInfo.endDate}
          entryDates={currentWeekEntryDates}
          onPreviousWeek={swipe.goPrevious}
          onNextWeek={swipe.goNext}
          canGoToNextWeek={canGoToNextWeek}
          badgeLabel={weekBadgeLabel}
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
        currentKey={currentWeekInfo.weekKey}
        emptyDescription={t('weeklyEmpty')}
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
    paddingHorizontal: spacing.xl,
  },
  loadingText: {
    fontSize: 16,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
    marginTop: spacing.lg,
    textAlign: 'center',
  },
  loadingSubtext: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  errorText: {
    fontSize: 16,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
    marginTop: spacing.md,
    textAlign: 'center',
  },
  errorSubtext: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  retryButton: {
    marginTop: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: 20,
  },
  retryButtonText: {
    fontSize: 15,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
  },
  emptyTitle: {
    fontSize: 18,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
    marginTop: spacing.md,
    textAlign: 'center',
  },
  emptyText: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    marginTop: spacing.sm,
    textAlign: 'center',
    lineHeight: 20,
  },
  emptySubtext: {
    fontSize: 13,
    fontFamily: fonts.family.regular,
    marginTop: spacing.md,
    textAlign: 'center',
  },
  historyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: 20,
    borderWidth: 1,
  },
  historyButtonText: {
    fontSize: 15,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
    marginLeft: spacing.xs,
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
    marginTop: spacing.sm,
    textAlign: 'center',
  },
  readySubtext: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    marginTop: spacing.md,
    textAlign: 'center',
    lineHeight: 22,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 12,
  },
  hintText: {
    flex: 1,
    fontSize: 13,
    fontFamily: fonts.family.regular,
    marginHorizontal: spacing.xs,
    lineHeight: 19,
  },
  generateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xl,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: 24,
  },
  generateButtonText: {
    fontSize: 16,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
    marginLeft: spacing.sm,
  },
});

export default WeeklyInsightScreen;
