/**
 * WeeklyInsightScreen - 週次インサイト詳細画面
 *
 * 週選択ナビゲーションと履歴表示機能を持つフル機能のインサイト画面
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, getColors } from '../theme';
import { useTheme } from '../contexts/ThemeContext';
import { useSubscription } from '../contexts/SubscriptionContext';
import { useWeeklyInsight, isLastWeek, isCurrentWeek, MIN_ENTRIES_FOR_INSIGHT } from '../hooks/useWeeklyInsight';
import { WeeklyInsightCard, WeekSelector, InsightHistoryList, InsightTeaserCard } from '../components/insight';
import { WeeklyInsightCardV2 } from '../components/insight/WeeklyInsightCardV2';
import { WeeklyInsightCardV3 } from '../components/insight/WeeklyInsightCardV3';
import { isWeeklyInsightV2, isWeeklyInsightV3 } from '../types/weeklyInsight';
import { weeklyToHistoryItem } from '../utils/insightHistoryAdapters';
import type { RootStackParamList } from '../types/navigation';

type WeeklyInsightScreenRouteProp = RouteProp<RootStackParamList, 'WeeklyInsight'>;

const WeeklyInsightScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<WeeklyInsightScreenRouteProp>();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const { isPremium } = useSubscription();
  const { weekKey: initialWeekKey } = route.params || {};
  const [historyVisible, setHistoryVisible] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);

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

  // 閉じるハンドラ
  const handleClose = () => {
    navigation.goBack();
  };

  // 生成ハンドラ
  const handleGenerate = () => {
    loadOrGenerateCurrentWeekInsight();
  };

  // 再生成ハンドラ
  const handleRegenerate = async () => {
    setIsRegenerating(true);
    try {
      await regenerateCurrentWeekInsight();
    } finally {
      setIsRegenerating(false);
    }
  };

  // 週セレクターのバッジ（日曜は今週もふりかえり対象になる）
  const weekBadgeLabel = isCurrentWeek(currentWeekInfo.weekKey)
    ? '今週'
    : isLastWeek(currentWeekInfo.weekKey)
      ? '先週'
      : null;

  // 履歴アイテムを変換
  const historyItems = useMemo(
    () => recentInsights.map(weeklyToHistoryItem),
    [recentInsights]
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
        ? 'ふりかえりを再生成中...'
        : isLoadingFromCache
          ? '保存されたふりかえりを読み込み中...'
          : 'AIが1週間の記録を分析しています...';
      return (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={themeColors.primary} />
          <Text style={[styles.loadingText, { color: themeColors.text.secondary }]}>
            {loadingMessage}
          </Text>
          {!isLoadingFromCache && !isRegenerating && (
            <Text style={[styles.loadingSubtext, { color: themeColors.text.secondary }]}>
              良かったこと・変えたいことを見つけています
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
            ふりかえりの生成に失敗しました
          </Text>
          <Text style={[styles.errorSubtext, { color: themeColors.text.secondary }]}>
            {error}
          </Text>
          <TouchableOpacity
            style={[styles.retryButton, { backgroundColor: themeColors.primary }]}
            onPress={handleGenerate}
          >
            <Text style={[styles.retryButtonText, { color: themeColors.text.inverse }]}>
              再試行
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
            記録が足りません
          </Text>
          <Text style={[styles.emptyText, { color: themeColors.text.secondary }]}>
            週間ふりかえりを生成するには、{'\n'}
            1週間に最低{MIN_ENTRIES_FOR_INSIGHT}日分の記録が必要です。
          </Text>
          <Text style={[styles.emptySubtext, { color: themeColors.text.secondary }]}>
            この週の記録: {currentWeekEntryCount}日分
          </Text>

          {/* 他の週を選択する提案 */}
          {recentInsights.length > 0 && (
            <TouchableOpacity
              style={[styles.historyButton, { borderColor: themeColors.primary }]}
              onPress={handleOpenHistory}
            >
              <Ionicons name="time-outline" size={18} color={themeColors.primary} />
              <Text style={[styles.historyButtonText, { color: themeColors.primary }]}>
                履歴から選ぶ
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
        />
      ) : (
        <WeeklyInsightCard
          insight={insight}
          onRegenerate={handleRegenerate}
          canRegenerate={canRegenerate}
          isRegenerating={false}
          isPremium={isPremium}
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
            週間ふりかえりを生成
          </Text>
          <Text style={[styles.readySubtext, { color: themeColors.text.secondary }]}>
            {currentWeekEntryCount}日分の記録と習慣をAIが読み、{'\n'}
            良かったこと・変えたいこと・来週やりとげたいことをまとめます
          </Text>
          {/* 日曜に今週をふりかえるとき、今日の日記がまだなら一言だけ添える（生成は止めない） */}
          {isWeekEndEntryMissing && (
            <View style={[styles.hintRow, { backgroundColor: `${themeColors.primary}12` }]}>
              <Ionicons name="create-outline" size={16} color={themeColors.primary} />
              <Text style={[styles.hintText, { color: themeColors.text.secondary }]}>
                今日の日記を書いてからだと、1週間まるごと振り返れます
              </Text>
            </View>
          )}
          <TouchableOpacity
            style={[styles.generateButton, { backgroundColor: themeColors.primary }]}
            onPress={handleGenerate}
          >
            <Ionicons name="analytics" size={20} color={themeColors.text.inverse} />
            <Text style={[styles.generateButtonText, { color: themeColors.text.inverse }]}>
              ふりかえりを生成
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
          この週のふりかえりはありません
        </Text>
        <Text style={[styles.emptyText, { color: themeColors.text.secondary }]}>
          ふりかえりを生成するには{'\n'}
          {MIN_ENTRIES_FOR_INSIGHT}日以上の記録が必要です
        </Text>
        <Text style={[styles.emptySubtext, { color: themeColors.text.secondary }]}>
          この週の記録: {currentWeekEntryCount}日分
        </Text>

        {/* 他の週を選択する提案 */}
        {recentInsights.length > 0 && (
          <TouchableOpacity
            style={[styles.historyButton, { borderColor: themeColors.primary }]}
            onPress={handleOpenHistory}
          >
            <Ionicons name="time-outline" size={18} color={themeColors.primary} />
            <Text style={[styles.historyButtonText, { color: themeColors.primary }]}>
              履歴から選ぶ
            </Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: themeColors.background }]} edges={['top']}>
      {/* ヘッダー */}
      <View style={[styles.header, { borderBottomColor: themeColors.border }]}>
        <TouchableOpacity onPress={handleClose} style={styles.closeButton}>
          <Ionicons name="close" size={24} color={themeColors.text.primary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: themeColors.text.primary }]}>
          週間ふりかえり
        </Text>
        <TouchableOpacity onPress={handleOpenHistory} style={styles.historyIconButton}>
          <Ionicons name="time-outline" size={22} color={themeColors.text.primary} />
        </TouchableOpacity>
      </View>

      {/* 週選択ナビゲーション */}
      <WeekSelector
        startDate={currentWeekInfo.startDate}
        endDate={currentWeekInfo.endDate}
        entryDates={currentWeekEntryDates}
        onPreviousWeek={goToPreviousWeek}
        onNextWeek={goToNextWeek}
        canGoToNextWeek={canGoToNextWeek}
        badgeLabel={weekBadgeLabel}
      />

      {/* コンテンツ */}
      <View style={styles.content}>
        {renderContent()}
      </View>

      {/* 履歴モーダル */}
      <InsightHistoryList
        visible={historyVisible}
        onClose={() => setHistoryVisible(false)}
        items={historyItems}
        onSelectItem={handleSelectFromHistory}
        currentKey={currentWeekInfo.weekKey}
        emptyDescription={'週間ふりかえりを生成すると\nここに表示されます'}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
  },
  closeButton: {
    padding: spacing.xs,
  },
  headerTitle: {
    fontSize: 17,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
  },
  historyIconButton: {
    padding: spacing.xs,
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
    marginLeft: spacing.xs,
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
