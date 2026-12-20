import { useCopy } from '../i18n';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated, ScrollView } from 'react-native';
import { useNavigation, useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Ionicons, Feather } from '@expo/vector-icons';
import type { HomeScreenNavigationProp } from '../types/navigation';
import { colors, fonts, spacing, textBase, getColors } from '../theme';
import { useTheme } from '../contexts/ThemeContext';
import ScreenHeader, { HEADER_HEIGHT } from './common/ScreenHeader';
import CountdownSection from './home/CountdownSection';
import ProgressSection from './home/ProgressSection';
import PerspectiveSection from './home/PerspectiveSection';
import LifeMilestoneCard from './home/LifeMilestoneCard';
import RecordStatsCard from './home/RecordStatsCard';
import LifeCardVeil from './home/LifeCardVeil';
import WeekendReviewCard from './home/WeekendReviewCard';
import ReminderSuggestionCard from './home/ReminderSuggestionCard';
import WelcomeOfferBanner from './home/WelcomeOfferBanner';
import SeasonalBackdrop from './home/SeasonalBackdrop';
import NightMoon from './home/NightMoon';
import { useTimeCalculation } from '../hooks/useTimeCalculation';
import { useProgressAnimation } from '../hooks/useProgressAnimation';
import { useDisplaySettings } from '../hooks/useDisplaySettings';
import { useTodayDiary } from '../hooks/useTodayDiary';
import { useAppResume } from '../hooks/useAppResume';
import { useHomeAnimations } from '../hooks/useHomeAnimations';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useReviewRequest } from '../hooks/useReviewRequest';
import { useWeekendReview } from '../hooks/useWeekendReview';
import { useReminderSuggestion } from '../hooks/useReminderSuggestion';
import { useWelcomeOffer } from '../hooks/useWelcomeOffer';
import { useLifeCardsVeil } from '../hooks/useLifeCardsVeil';
import { logAnalyticsEvent } from '../services/firebase/analytics';
import type { WeekendReviewStepKey } from '../utils/weekendReview';
import { deriveReviewPromptTrigger, AI_REFLECTION_REVIEW_MIN_TOTAL_DAYS } from '../utils/reviewPrompt';
import { peekPendingReviewPromptTrigger, takePendingReviewPromptTrigger } from '../utils/reviewPromptQueue';
import { loadUserSettings } from '../utils/storage';
import { getTodayDateString } from '../utils/homeHelpers';
import { getEffectiveToday } from '../utils/dateUtils';
import { getLifeMilestoneForDate } from '../utils/lifeMilestones';

// 右下に固定する記録ボタン（丸型）の大きさ
const RECORD_FAB_SIZE = 60;

interface HomeContentProps {
  isActive?: boolean;
}

/**
 * ホーム画面のメインコンテンツ
 * 残り時間のカウントダウンと人生の進捗を表示
 */
const HomeContent: React.FC<HomeContentProps> = ({ isActive = true }) => {
  const navigation = useNavigation<HomeScreenNavigationProp>();
  const { t, english, locale } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const insets = useSafeAreaInsets();

  // 1日の開始時刻（設定から読み込み）
  const [dayStartHour, setDayStartHour] = useState(0);
  const [isDayStartHourLoaded, setIsDayStartHourLoaded] = useState(false);

  // カスタムフックで状態管理を分離
  const { timeLeft, lifeProgress, targetLifespan, birthday, currentAge } = useTimeCalculation();
  const { countdownMode, progressMode, seasonalBackdropEnabled, isLoading: isSettingsLoading, toggleCountdownMode, toggleProgressMode, refreshDisplaySettings } = useDisplaySettings();
  const { animatedValues, triggerAnimation } = useProgressAnimation(lifeProgress);
  const {
    hasTodayEntry,
    streakDays,
    totalDays,
    isLoading: isStreakLoading,
    justCompleted,
    achievedMilestone,
    achievedTotalMilestone,
    isRestarting,
    clearJustCompleted,
    refresh: refreshTodayDiary
  } = useTodayDiary({ dayStartHour });

  // レビュー依頼（純正 StoreReview）— マイルストーン演出完了後に発火
  const { isOffline } = useNetworkStatus();
  const { requestReviewIfEligible } = useReviewRequest({ isActive, isOffline });

  // マイルストーン演出完了時にレビュー依頼トリガーを導出して試行する
  const handleMilestoneCelebrationComplete = useCallback(
    (streakMilestone: number | null, totalMilestone: number | null) => {
      const trigger = deriveReviewPromptTrigger(streakMilestone, totalMilestone);
      if (trigger) {
        requestReviewIfEligible(trigger);
      }
    },
    [requestReviewIfEligible]
  );

  // アニメーション管理をカスタムフックに委譲
  const {
    celebrationAnim,
    milestoneAnim,
    milestoneScaleAnim,
    pulseAnim,
    countdownFadeAnim,
    progressFadeAnim,
    celebrationMessage,
    activeMilestone,
    milestoneMessage,
    handleToggleProgressMode,
    handleToggleCountdownMode,
    triggerFocusAnimation,
  } = useHomeAnimations({
    justCompleted,
    achievedMilestone,
    achievedTotalMilestone,
    isRestarting,
    clearJustCompleted,
    isSettingsLoading,
    hasTodayEntry,
    triggerProgressAnimation: triggerAnimation,
    toggleCountdownMode,
    toggleProgressMode,
    onMilestoneCelebrationComplete: handleMilestoneCelebrationComplete,
  });

  // 設定読み込み（dayStartHour）
  useEffect(() => {
    const loadSettings = async () => {
      const settings = await loadUserSettings();
      if (settings) {
        setDayStartHour(settings.dayStartHour ?? 0);
      }
      setIsDayStartHourLoaded(true);
    };
    loadSettings();
  }, []);

  // 画面フォーカス時にデータを再読み込み＆フェードインアニメーション＆設定再読み込み
  useFocusEffect(
    useCallback(() => {
      // 設定を再読み込み（dayStartHourの変更を反映）
      const reloadSettings = async () => {
        const settings = await loadUserSettings();
        if (settings) {
          setDayStartHour(settings.dayStartHour ?? 0);
        }
      };
      reloadSettings();
      // 表示設定を再読み込み（設定画面での季節の背景ON/OFFを反映）
      refreshDisplaySettings();
      refreshTodayDiary();
      triggerFocusAnimation();

      // 画面を離れる時に祝福メッセージをクリア（再表示防止）
      return () => {
        clearJustCompleted();
      };
    }, [refreshDisplaySettings, refreshTodayDiary, triggerFocusAnimation, clearJustCompleted])
  );

  // タブ切り替えで非アクティブ → アクティブに変化した時に再読み込み
  // （MainTabScreen では display: none で両タブがマウントされ続けるため、
  //  useFocusEffect だけでは記録一覧タブでの削除反映を捕捉できない）
  const prevIsActiveRef = useRef<boolean>(isActive);
  useEffect(() => {
    if (!prevIsActiveRef.current && isActive) {
      refreshTodayDiary();
    }
    prevIsActiveRef.current = isActive;
  }, [isActive, refreshTodayDiary]);

  // 別画面で預けられたレビュー依頼トリガー（AIの気づき・週間ふりかえり）を、
  // ホームが実際に見えている（スタック上で最前面 かつ ホームタブ）ときに取り出して試行する。
  // ai_reflection は記録がまだ少ない人には出さない（初日の人に聞いても書けることがない）
  const isFocused = useIsFocused();

  // アプリ復帰時: 日付が変わっていれば今日の記録・連続日数を計算し直す（別の端末で書いた分も反映する）。
  // ホームが見えていないときは、戻ってきたときの再読み込みに任せる（完了の演出を見えない所で使い切らないため）
  useAppResume(() => {
    if (isFocused && isActive) void refreshTodayDiary({ silentIfSameDay: true });
  });

  useEffect(() => {
    if (!isFocused || !isActive || isStreakLoading) return;
    if (!peekPendingReviewPromptTrigger()) return;
    const pending = takePendingReviewPromptTrigger();
    if (!pending) return;
    if (pending === 'ai_reflection' && totalDays < AI_REFLECTION_REVIEW_MIN_TOTAL_DAYS) return;
    requestReviewIfEligible(pending);
  }, [isFocused, isActive, isStreakLoading, totalDays, requestReviewIfEligible]);

  // 最初の記録のあと一度だけ「毎晩のお知らせ」を提案する（リマインダーは既定オフで、設定の奥にしか入口がなかった）
  const reminderSuggestion = useReminderSuggestion({
    enabled: isFocused && isActive && !isStreakLoading,
    totalDays,
  });

  // 累計3日記録した無料ユーザーに1回だけ、年額のはじめの1年半額を48時間案内する。
  // お知らせの提案カードが出ている間は重ねない（待っている間は48時間も始まらない）
  const welcomeOffer = useWelcomeOffer({
    enabled: isFocused && isActive && !isStreakLoading && !reminderSuggestion.visible,
    totalDays,
    hasTodayEntry,
  });

  const handleOpenWelcomeOffer = useCallback(() => {
    logAnalyticsEvent('welcome_offer_card_tapped', { source: 'home' });
    navigation.navigate('Paywall', { source: 'welcome_offer' });
  }, [navigation]);

  // 半額が始まった瞬間に1回だけ、半額の画面を画面いっぱいに開く（以後はホームのバナーだけ）
  const { shouldAutoOpen: shouldAutoOpenWelcomeOffer, markAutoOpened: markWelcomeOfferAutoOpened } = welcomeOffer;
  useEffect(() => {
    if (!shouldAutoOpenWelcomeOffer) return;
    markWelcomeOfferAutoOpened();
    logAnalyticsEvent('welcome_offer_auto_opened');
    navigation.navigate('Paywall', { source: 'welcome_offer' });
  }, [shouldAutoOpenWelcomeOffer, markWelcomeOfferAutoOpened, navigation]);

  // ナビゲーションハンドラ
  const handleNavigateToSettings = useCallback(() => {
    navigation.navigate('Settings');
  }, [navigation]);

  const handleNavigateToDiaryEntry = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    // dayStartHour を考慮した「今日」の日付を渡す
    const effectiveToday = getEffectiveToday(dayStartHour);
    navigation.navigate('DiaryEntry', { initialDate: effectiveToday });
  }, [navigation, dayStartHour]);

  // 今日の日付とストリーク情報
  const todayDate = english
    ? new Date().toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' })
    : getTodayDateString();
  const effectiveToday = getEffectiveToday(dayStartHour);

  // 週末のふりかえり（日曜のステップカード。月曜は先週が未生成のときだけ1行版）
  const weekendReview = useWeekendReview({
    today: effectiveToday,
    hasTodayEntry,
    isActive: isActive && isDayStartHourLoaded,
  });

  const handleWeekendReviewStep = useCallback(
    (step: WeekendReviewStepKey) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      switch (step) {
        case 'diary':
          logAnalyticsEvent('weekend_review_step_tapped', { step: 'diary', from: 'card' });
          navigation.navigate('DiaryEntry', { initialDate: effectiveToday });
          return;
        case 'habits':
          logAnalyticsEvent('weekend_review_step_tapped', { step: 'habits', from: 'card' });
          weekendReview.markViewed('habits');
          navigation.navigate('Home', { initialTab: 'habit', habitDate: effectiveToday });
          return;
        case 'weeklyGoals':
          logAnalyticsEvent('weekend_review_step_tapped', { step: 'weekly_goals', from: 'card' });
          weekendReview.markViewed('weeklyGoals');
          navigation.navigate('Home', { initialTab: 'habit', habitDate: effectiveToday, expandWeeklyGoals: true });
          return;
        case 'generate':
          logAnalyticsEvent('weekend_review_step_tapped', { step: 'generate', from: 'card' });
          navigation.navigate('WeeklyInsight', { weekKey: weekendReview.reviewWeekKey });
          return;
        case 'nextWeek':
          logAnalyticsEvent('weekend_review_step_tapped', { step: 'next_week', from: 'card' });
          // 来週の目標は習慣タブの来週の週で決める（前週のふりかえりの候補もそこに並ぶ）
          navigation.navigate('Home', { initialTab: 'habit', habitDate: weekendReview.nextWeekStart, expandWeeklyGoals: true });
          return;
      }
    },
    [navigation, effectiveToday, weekendReview]
  );

  // 残りの時間・人生の進捗は、見慣れて背景にならないよう、その日最初だけぼかしてタップでめくってもらう
  const lifeCardsVeil = useLifeCardsVeil({
    today: effectiveToday,
    isDayStartHourLoaded,
    isStreakLoading,
    totalDays,
  });

  // 人生の節目（生後○日・残り○日・進捗○%など）。該当日は視点メッセージ枠を節目カードに差し替える
  const lifeMilestone = useMemo(
    () => (birthday && targetLifespan > 0 ? getLifeMilestoneForDate(birthday, targetLifespan, effectiveToday) : null),
    [birthday, targetLifespan, effectiveToday],
  );

  return (
    <View style={[styles.container, { backgroundColor: themeColors.background, paddingTop: insets.top }]}>
      {/* ステータスバー・ヘッダーの裏まで季節のグラデーションを伸ばし、ヘッダーとコンテンツの背景をひと続きにする。
          絵柄はこれまでどおりヘッダーの下から描く。MainTabScreen がタブバーの高さを除外済み。 */}
      {seasonalBackdropEnabled && (
        <SeasonalBackdrop
          date={effectiveToday}
          isDark={isDark}
          artworkTopInset={insets.top + HEADER_HEIGHT}
        />
      )}
      <ScreenHeader
        title={t('home')}
        transparent
        showBorder={false}
        rightAction={{
          type: 'settings',
          onPress: handleNavigateToSettings,
        }}
      />

      <View style={styles.body}>
        {/* 夜間帯の月は季節の背景より手前、カード（ScrollView）より背面に置く。
            スクロールしてもカードが月の上を通るように、背景と同じ層で描く */}
        {seasonalBackdropEnabled && <NightMoon isDark={isDark} />}
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          bounces={true}
        >
          {/* 年額・はじめの1年半額の案内（累計3日の人に1回だけ・48時間）。いちばん目に入る日付の上に置く */}
          {welcomeOffer.visible && welcomeOffer.paidIntro && !reminderSuggestion.visible && (
            <View style={styles.sectionWrapper}>
              <WelcomeOfferBanner
                paidIntro={welcomeOffer.paidIntro}
                remainingLabel={welcomeOffer.remainingLabel}
                onOpen={handleOpenWelcomeOffer}
              />
            </View>
          )}

          {/* 日付 */}
          <View style={styles.dateContainer}>
            <Text style={[styles.dateText, { color: themeColors.text.secondary }]}>{todayDate}</Text>
          </View>

          {/* 週末のふりかえり（日曜・月曜だけ）。下のほうだと気づかれにくいので、残りの時間より上に置く */}
          {weekendReview.variant && isDayStartHourLoaded && (
            <View style={styles.sectionWrapper}>
              <WeekendReviewCard
                variant={weekendReview.variant}
                loading={weekendReview.loading}
                steps={weekendReview.steps}
                generate={weekendReview.generate}
                complete={weekendReview.complete}
                reviewWeekStart={weekendReview.reviewWeekStart}
                entryCount={weekendReview.entryCount}
                onPressStep={handleWeekendReviewStep}
              />
            </View>
          )}

          {/* 上部セクション：残り時間カウントダウン */}
          <View style={styles.sectionWrapper}>
            <CountdownSection
              timeLeft={timeLeft}
              countdownMode={countdownMode}
              onToggleMode={lifeCardsVeil.isVeiled ? lifeCardsVeil.reveal : handleToggleCountdownMode}
              contentOpacity={countdownFadeAnim}
              overlay={lifeCardsVeil.isVeilShown && (
                <LifeCardVeil
                  progress={lifeCardsVeil.veilProgress}
                  isVeiled={lifeCardsVeil.isVeiled}
                  hint={english ? 'Tap to view' : 'タップして見る'}
                  onReveal={lifeCardsVeil.reveal}
                />
              )}
            />
          </View>

          {/* 中央セクション：人生の進捗 */}
          <View style={styles.sectionWrapper}>
            <ProgressSection
              lifeProgress={lifeProgress}
              targetLifespan={targetLifespan}
              currentAge={currentAge}
              progressMode={progressMode}
              animatedValues={animatedValues}
              onToggleMode={lifeCardsVeil.isVeiled ? lifeCardsVeil.reveal : handleToggleProgressMode}
              contentOpacity={progressFadeAnim}
              overlay={lifeCardsVeil.isVeilShown && (
                <LifeCardVeil
                  progress={lifeCardsVeil.veilProgress}
                  isVeiled={lifeCardsVeil.isVeiled}
                  hint={english ? 'Tap to view' : 'タップして見る'}
                  onReveal={lifeCardsVeil.reveal}
                />
              )}
            />
          </View>

          {/* 日替わり視点メッセージ（節目の日は節目カードに差し替え） */}
          <View style={styles.sectionWrapper}>
            {lifeMilestone ? (
              <LifeMilestoneCard key={`${effectiveToday}:${lifeMilestone.key}`} milestone={lifeMilestone} date={effectiveToday} />
            ) : (
              <PerspectiveSection
                remainingYears={timeLeft.totalYears}
                remainingDays={timeLeft.totalDays}
                remainingWeeks={timeLeft.totalWeeks}
                currentAge={currentAge}
                progressPercent={lifeProgress}
                birthday={birthday ?? undefined}
                streakDays={streakDays}
                hasTodayEntry={hasTodayEntry}
                date={effectiveToday}
                isReady={isDayStartHourLoaded && birthday !== null && !isStreakLoading}
              />
            )}
          </View>

          {/* 連続記録日数と記録の総日数（記録が1日もないうちは出さない） */}
          {!isStreakLoading && totalDays > 0 && (
            <View style={styles.sectionWrapper}>
              <RecordStatsCard streakDays={streakDays} totalDays={totalDays} />
            </View>
          )}

          {/* 毎晩のお知らせの提案（最初の記録のあと一度だけ） */}
          {reminderSuggestion.visible && (
            <View style={styles.sectionWrapper}>
              <ReminderSuggestionCard
                busy={reminderSuggestion.busy}
                onAccept={reminderSuggestion.accept}
                onDismiss={reminderSuggestion.dismiss}
              />
            </View>
          )}
        </ScrollView>

        {/* 記録ボタン：右下に固定の丸型（パルスアニメーション付き）。記録済みの日は鉛筆で「見る・直す」 */}
        <Animated.View style={[styles.recordFabWrapper, { transform: [{ scale: pulseAnim }] }]}>
          <TouchableOpacity
            style={[
              styles.recordFab,
              { backgroundColor: themeColors.primary },
              hasTodayEntry && styles.recordFabCompleted,
            ]}
            onPress={handleNavigateToDiaryEntry}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={hasTodayEntry ? t('view') : t('write')}
          >
            {hasTodayEntry ? (
              <Feather name="edit-3" size={24} color={themeColors.text.inverse} />
            ) : (
              <Ionicons name="add" size={34} color={themeColors.text.inverse} />
            )}
          </TouchableOpacity>
        </Animated.View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  body: {
    flex: 1,
    overflow: 'hidden',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    padding: spacing.padding.screen,
    // 右下に固定した記録ボタンに最後のカードやストリークが隠れないよう、ボタンの分だけ余白を取る
    paddingBottom: RECORD_FAB_SIZE + spacing.lg + spacing.md,
    gap: spacing.lg,
  },
  sectionWrapper: {
    width: '100%',
  },
  dateContainer: {
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  dateText: {
    fontSize: fonts.size.body,
    color: colors.text.secondary,
    fontFamily: fonts.family.regular,
    letterSpacing: 0.5,
    ...textBase,
  },
  recordFabWrapper: {
    position: 'absolute',
    right: spacing.padding.screen,
    bottom: spacing.lg,
  },
  recordFab: {
    width: RECORD_FAB_SIZE,
    height: RECORD_FAB_SIZE,
    borderRadius: RECORD_FAB_SIZE / 2,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  recordFabCompleted: {
    opacity: 0.9,
  },
});

export default HomeContent;
