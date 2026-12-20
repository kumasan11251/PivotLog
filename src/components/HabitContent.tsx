import { useCopy } from '../i18n';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Pressable,
  ScrollView,
  StyleSheet,
  Keyboard,
  Animated,
  Easing,
  LayoutAnimation,
  Platform,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import ScreenHeader from './common/ScreenHeader';
import PeriodSelectorBar, { type PeriodSelectorSegment } from './common/PeriodSelectorBar';
import YearMonthPickerModal from './diary/YearMonthPickerModal';
import HabitCalendar, { type HabitCalendarHandle, type HabitCalendarCelebration } from './habit/HabitCalendar';
import HabitList, { type HabitListHandle } from './habit/HabitList';
import HabitListHeader from './habit/HabitListHeader';
import WeeklyGoalsSection, { type WeeklyGoalsSectionHandle } from './habit/WeeklyGoalsSection';
import { useAuth } from '../contexts/AuthContext';
import { weeklyGoalKey } from '../utils/weeklyGoalOps';
import { useDailyHabits } from '../hooks/useDailyHabits';
import { useHorizontalSwipe } from '../hooks/useHorizontalSwipe';
import { useReduceMotion } from '../hooks/useReduceMotion';
import { addDaysToDateString, formatJapaneseMonthDay, parseLocalDateString } from '../utils/dateUtils';
import { formatHabitStreakLine } from '../utils/habitAchievement';
import type { HomeScreenNavigationProp } from '../types/navigation';
import type { HabitCalendarMode } from '../types/habit';
import { spacing, getColors } from '../theme';
import { useTheme } from '../contexts/ThemeContext';

/** 外から「この日を開いて」と頼まれたとき（週末のふりかえりカードなど）。nonce が変わるたびに適用する */
export interface HabitTabRequest {
  /** 選択する日（YYYY-MM-DD） */
  date: string;
  /** その週の「やりとげたいこと」を開いた状態にする */
  expandWeeklyGoals: boolean;
  nonce: number;
}

interface HabitContentProps {
  /** タブが表示中かどうか（表示されたタイミングで再読み込みする） */
  isActive: boolean;
  /** 外からの日付指定。null なら通常どおり */
  request?: HabitTabRequest | null;
}

const HabitContent: React.FC<HabitContentProps> = ({ isActive, request = null }) => {
  const navigation = useNavigation<HomeScreenNavigationProp>();
  const { user } = useAuth();
  const { t, english, locale } = useCopy();
  /** ヘッダー下バーの表示切り替え。記録一覧はアイコン、習慣は「週」「月」の文字 */
  const CALENDAR_MODE_SEGMENTS: PeriodSelectorSegment<HabitCalendarMode>[] = [
    { value: 'week', label: t('habitWeek'), accessibilityLabel: t('habitWeekView') },
    { value: 'month', label: t('habitMonth'), accessibilityLabel: t('habitMonthView') },
  ];

  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const dailyListRef = useRef<HabitListHandle>(null);
  const weeklySectionRef = useRef<WeeklyGoalsSectionHandle>(null);
  const calendarRef = useRef<HabitCalendarHandle>(null);
  const scrollViewRef = useRef<ScrollView>(null);
  const scrollContentRef = useRef<View>(null);
  // フォーカス中の入力行（追加行・編集行）。blur で null に戻す
  const focusedRowRef = useRef<React.RefObject<View | null> | null>(null);
  const scrollToRowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 「はみ出していたら寄せる」判定用に、スクロール位置と表示領域の高さを控えておく
  const scrollOffsetRef = useRef(0);
  const scrollViewportHeightRef = useRef(0);
  const reduceMotion = useReduceMotion();
  const [isYearMonthPickerVisible, setYearMonthPickerVisible] = useState(false);
  // カレンダーや習慣カードを横スワイプしている間は縦スクロールを止める（記録一覧と同じ）
  const [isHorizontalSwiping, setIsHorizontalSwiping] = useState(false);

  // 全項目完了時の演出: ヒント文がふわっと入れ替わり、カウント表示が少し弾む
  const hintAnim = useMemo(() => new Animated.Value(1), []);
  const countScale = useMemo(() => new Animated.Value(1), []);

  // 最後の1つを完了した瞬間、カレンダーのその日の丸が塗られ、鎖がつながる演出の合図
  const [celebration, setCelebration] = useState<HabitCalendarCelebration | null>(null);

  const handleAllCompleted = () => {
    setCelebration((prev) => ({ date: selectedDate, tick: (prev?.tick ?? 0) + 1 }));
    if (reduceMotion) return;
    hintAnim.setValue(0);
    countScale.setValue(1);
    Animated.parallel([
      Animated.timing(hintAnim, {
        toValue: 1,
        duration: 480,
        delay: 120,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.timing(countScale, {
          toValue: 1.15,
          duration: 140,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.spring(countScale, {
          toValue: 1,
          damping: 10,
          stiffness: 220,
          mass: 0.7,
          useNativeDriver: true,
        }),
      ]),
    ]).start();
  };

  const {
    today,
    selectedDate,
    isToday,
    isFuture,
    weekDates,
    summary,
    streakStats,
    calendarMode,
    items,
    completedCount,
    canAdd,
    maxCount,
    suggestions,
    selectDate,
    goToToday,
    goToPreviousDay,
    goToNextDay,
    goToPreviousWeek,
    goToNextWeek,
    goToPreviousMonth,
    goToNextMonth,
    goToMonth,
    setCalendarMode,
    addHabit,
    addHabits,
    toggleHabit,
    updateHabitTitle,
    removeHabit,
    reload,
  } = useDailyHabits({
    onBeforeDateChange: () => {
      dailyListRef.current?.commitPending();
      weeklySectionRef.current?.commitPending();
      Keyboard.dismiss();
    },
  });

  // タブが表示されたら再読み込み（日付が変わっている可能性があるため）
  useEffect(() => {
    if (isActive) {
      void reload();
    }
  }, [isActive, reload]);

  // 外からの日付指定（週末のふりかえりカードなど）。その日を選び、頼まれていれば週の目標を開く。
  // 開く依頼は週ごとに持ち、別の週へ移ったら捨てる（あとでその週に戻ってきても勝手に開かない）
  const [weeklyExpandRequest, setWeeklyExpandRequest] = useState<{ week: string; nonce: number } | null>(null);
  const requestNonce = request?.nonce ?? 0;
  useEffect(() => {
    if (!request || !requestNonce) return;
    dailyListRef.current?.commitPending();
    weeklySectionRef.current?.commitPending();
    Keyboard.dismiss();
    selectDate(request.date);
    setWeeklyExpandRequest(request.expandWeeklyGoals ? { week: weeklyGoalKey(request.date), nonce: requestNonce } : null);
    // request の中身は nonce が変わるときにだけ読む
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestNonce, selectDate]);
  const selectedWeek = weeklyGoalKey(selectedDate);
  if (weeklyExpandRequest && weeklyExpandRequest.week !== selectedWeek) {
    setWeeklyExpandRequest(null);
  }

  // フォーカス中の入力行を画面上部へ寄せて、キーボードに隠れないようにする（日記入力画面と同じ考え方）
  const scrollFocusedRowIntoView = useCallback(() => {
    const row = focusedRowRef.current?.current;
    const content = scrollContentRef.current;
    if (!row || !content) return;
    row.measureLayout(
      content as unknown as React.ElementRef<typeof View>,
      (_fx, fy) => scrollViewRef.current?.scrollTo({ y: Math.max(0, fy - spacing.lg), animated: true }),
      () => undefined
    );
  }, []);

  // 要素の下端が表示領域の外にあるときだけ、下端が見える位置までスクロールする
  // （週次候補の選択肢のように、画面最下部で開いて隠れてしまう要素向け。見えていれば動かさない）
  const revealViewIfHidden = useCallback((viewRef: React.RefObject<View | null>) => {
    const view = viewRef.current;
    const content = scrollContentRef.current;
    const viewportHeight = scrollViewportHeightRef.current;
    if (!view || !content || viewportHeight <= 0) return;
    view.measureLayout(
      content as unknown as React.ElementRef<typeof View>,
      (_fx, fy, _width, height) => {
        const bottom = fy + height + spacing.lg;
        const visibleBottom = scrollOffsetRef.current + viewportHeight;
        if (bottom <= visibleBottom) return;
        scrollViewRef.current?.scrollTo({ y: Math.max(0, bottom - viewportHeight), animated: true });
      },
      () => undefined
    );
  }, []);

  const clearScrollToRowTimer = () => {
    if (scrollToRowTimerRef.current) {
      clearTimeout(scrollToRowTimerRef.current);
      scrollToRowTimerRef.current = null;
    }
  };

  // 入力欄がフォーカスされたら少し待ってスクロール（行のレイアウト確定とキーボード表示を待つ）
  const handleInputFocus = (rowRef: React.RefObject<View | null>) => {
    focusedRowRef.current = rowRef;
    clearScrollToRowTimer();
    scrollToRowTimerRef.current = setTimeout(() => {
      scrollToRowTimerRef.current = null;
      scrollFocusedRowIntoView();
    }, Platform.OS === 'ios' ? 50 : 150);
  };

  const handleInputBlur = () => {
    focusedRowRef.current = null;
    clearScrollToRowTimer();
  };

  // キーボードが出きったあとにも一度寄せ直す（表示前のスクロールでは可動域が足りず届かないことがある）
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidShow', () => {
      if (focusedRowRef.current) scrollFocusedRowIntoView();
    });
    return () => subscription.remove();
  }, [scrollFocusedRowIntoView]);

  // 保険: キーボードが閉じたら「入力中」の印を必ず消す
  // （入力行がアンマウントされて onBlur が届かなかった場合でも、カードの左右スワイプが止まったままにならないように）
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidHide', () => {
      focusedRowRef.current = null;
      clearScrollToRowTimer();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => () => clearScrollToRowTimer(), []);

  // 日付を切り替える前に、入力中・編集中の内容を確定しておく
  const commitPendingInput = () => {
    dailyListRef.current?.commitPending();
    weeklySectionRef.current?.commitPending();
    Keyboard.dismiss();
  };

  const withCommit = (action: () => void) => () => {
    commitPendingInput();
    action();
  };

  const handleSelectDate = (date: string) => {
    commitPendingInput();
    selectDate(date);
  };

  // カレンダーより下（週の目標＋習慣カード）の左右スワイプで前後の日へ（左＝翌日、右＝前日。カレンダーと同じ約束）
  // 入力中は書きかけの行き先が曖昧になるので受け付けない
  const cardSwipe = useHorizontalSwipe({
    onPrevious: withCommit(goToPreviousDay),
    onNext: withCommit(goToNextDay),
    onSwipeActiveChange: setIsHorizontalSwiping,
    canStart: () => focusedRowRef.current === null,
  });

  // 週⇄月の切り替え（一覧側がなめらかに押し下がる/戻るようにレイアウトをアニメーション）
  const handleChangeCalendarMode = (mode: HabitCalendarMode) => {
    if (mode === calendarMode) return;
    commitPendingInput();
    if (!reduceMotion) {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    }
    setCalendarMode(mode);
  };

  const handleConfirmYearMonth = (year: number, month: number) => {
    commitPendingInput();
    goToMonth(year, month);
  };

  // ヘッダー下バーに出す年月（選択日の月）
  const selectedParsed = parseLocalDateString(selectedDate);
  const selectedYear = selectedParsed?.getFullYear() ?? new Date().getFullYear();
  const selectedMonth = (selectedParsed?.getMonth() ?? new Date().getMonth()) + 1;
  const isMonthMode = calendarMode === 'month';

  const allCompleted = items.length > 0 && completedCount === items.length;

  // 選択日に応じた見出し（今日 / 明日 / 昨日 / 9月3日）
  // 日付の行は置かないので、遠い日はここで日付を示す
  const dayLabel = isToday
    ? t('habitToday')
    : selectedDate === addDaysToDateString(today, 1)
      ? t('habitTomorrow')
      : selectedDate === addDaysToDateString(today, -1)
        ? t('habitYesterday')
        : english ? parseLocalDateString(selectedDate)?.toLocaleDateString(locale, { month: 'short', day: 'numeric' }) : formatJapaneseMonthDay(selectedDate);

  // 候補は直近14日の項目から集めるので、日付ではなく「最近」と言う（1日外した習慣も戻しやすいように）
  const suggestionLabel = t('habitRecent');

  // つづいている日数は「今」のことなので、今日を見ているときだけ
  const streakLine = isToday ? formatHabitStreakLine(streakStats, english) : null;

  // 見出し下は一行だけ。項目がまだ無いときは書き方を、項目があれば操作説明の代わりにつづいている日数を出す
  const hintText = (() => {
    if (isFuture) {
      return items.length === 0
        ? (english ? `Tap + to plan up to ${maxCount} goals. Check them off on the day.` : `予定として＋から${maxCount}つまで書けます。チェックは当日になってから。`)
        : t('habitFuture');
    }
    if (items.length === 0) {
      return (english ? `Tap + to add up to ${maxCount} goals. Tap a goal when it’s done.` : `＋から${maxCount}つまで書けます。やりとげたら項目をタップしてチェック。`);
    }
    if (streakLine) return streakLine;
    if (allCompleted) {
      return (english ? `All goals complete!` : `${dayLabel}のやりとげたいこと、すべて完了しました。`);
    }
    return t('habitTap');
  })();

  // カードの上部に置く見出し（HabitList がカードの中に描く）
  const listHeader = (
    <HabitListHeader
      title={(english ? `${dayLabel} · Goals` : `${dayLabel}、やりとげたいこと`)}
      count={items.length > 0 ? { completed: completedCount, total: items.length } : undefined}
      hint={hintText}
      highlight={allCompleted}
      countScale={countScale}
      hintAnim={hintAnim}
    />
  );

  return (
    <View style={[styles.container, { backgroundColor: themeColors.background }]}>
      {/*
        ヘッダーと年月バーの余白をタップしたらキーボードを閉じる。
        画面全体を Pressable で包んではいけない: 見出し文字などボタンでない場所に触れると Pressable が
        JS レスポンダーになり、iOS の RCTScrollView は「自分より上の階層に JS レスポンダーがある」と判断して
        縦スクロールを止めてしまう（touchesShouldCancelInContentView）。
        ScrollView の中は keyboardShouldPersistTaps="handled" が同じ役目を果たすので、包むのはスクロールしない上部だけにする
      */}
      <Pressable onPress={Keyboard.dismiss} accessible={false}>
        <ScreenHeader
          title={t('habit')}
          rightAction={{
            type: 'settings',
            onPress: () => navigation.navigate('Settings'),
          }}
        />
        {/* 記録一覧と同じ構成のバー: 年月ナビ ＋ 週/月切り替え。矢印は表示中の単位で動く */}
        <PeriodSelectorBar
          selectedYear={selectedYear}
          selectedMonth={selectedMonth}
          onPrevious={() => calendarRef.current?.goPrevious()}
          onNext={() => calendarRef.current?.goNext()}
          onMonthPress={() => {
            commitPendingInput();
            setYearMonthPickerVisible(true);
          }}
          previousAccessibilityLabel={isMonthMode ? t('prevMonth') : t('previousWeek')}
          nextAccessibilityLabel={isMonthMode ? t('nextMonth') : t('nextWeek')}
          segments={CALENDAR_MODE_SEGMENTS}
          value={calendarMode}
          onChange={handleChangeCalendarMode}
        />
      </Pressable>
      {/*
        記録一覧と同じく、年月バーより下はカレンダーも含めて全体をスクロール。
        キーボードが出たときにカレンダーを上へ送って、記入スペースを確保できるようにする
      */}
      <ScrollView
        ref={scrollViewRef}
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        scrollEnabled={!isHorizontalSwiping}
        automaticallyAdjustKeyboardInsets
        scrollEventThrottle={16}
        onScroll={(event) => {
          scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
        }}
        onLayout={(event) => {
          scrollViewportHeightRef.current = event.nativeEvent.layout.height;
        }}
      >
        <View ref={scrollContentRef}>
          <HabitCalendar
            ref={calendarRef}
            mode={calendarMode}
            weekDates={weekDates}
            selectedDate={selectedDate}
            today={today}
            summary={summary}
            celebration={celebration}
            onSelectDate={handleSelectDate}
            onPreviousWeek={withCommit(goToPreviousWeek)}
            onNextWeek={withCommit(goToNextWeek)}
            onPreviousMonth={withCommit(goToPreviousMonth)}
            onNextMonth={withCommit(goToNextMonth)}
            onGoToToday={withCommit(goToToday)}
            onSwipeActiveChange={setIsHorizontalSwiping}
          />

          {/*
            カレンダーより下（週の目標＋今日のカード）はひとまとまりで左右スワイプ → 前後の日へ。
            週の目標は選択日の週を映すので、週をまたいだときだけ中身が入れ替わる
          */}
          <Animated.View style={cardSwipe.animatedStyle} {...cardSwipe.panHandlers}>
            {/* 週の目標を先に置く。「今日」は週の意図を受けて動く、という並び */}
            <View style={[styles.weeklySection, { borderTopColor: themeColors.border }]}>
              <WeeklyGoalsSection
                ref={weeklySectionRef}
                key={`${user?.uid ?? 'guest'}/${weeklyGoalKey(selectedDate)}`}
                uid={user?.uid ?? null}
                week={weeklyGoalKey(selectedDate)}
                today={today}
                isActive={isActive}
                expandRequest={weeklyExpandRequest?.week === selectedWeek ? weeklyExpandRequest.nonce : 0}
                onInputFocus={handleInputFocus}
                onInputBlur={handleInputBlur}
                onRevealView={revealViewIfHidden}
              />
            </View>

            <View style={styles.dailySection}>
              <HabitList
                ref={dailyListRef}
                header={listHeader}
                items={items}
                canAdd={canAdd}
                maxCount={maxCount}
                canToggle={!isFuture}
                itemNoun={t('habitGoal')}
                removeContextLabel={(english ? `${dayLabel} · Goals` : `${dayLabel}のやりとげたいこと`)}
                suggestions={suggestions}
                suggestionLabel={suggestionLabel}
                onAdd={addHabit}
                onAddMany={addHabits}
                onToggle={toggleHabit}
                onUpdateTitle={updateHabitTitle}
                onRemove={removeHabit}
                onAllCompleted={handleAllCompleted}
                onInputFocus={handleInputFocus}
                onInputBlur={handleInputBlur}
              />
            </View>
          </Animated.View>
        </View>
      </ScrollView>

      <YearMonthPickerModal
        visible={isYearMonthPickerVisible}
        initialYear={selectedYear}
        initialMonth={selectedMonth}
        allowFuture
        onClose={() => setYearMonthPickerVisible(false)}
        onConfirm={handleConfirmYearMonth}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: spacing.xxl,
  },
  // カレンダーとの間は記録一覧のカード上部と同じ細い区切り線
  weeklySection: {
    marginHorizontal: spacing.padding.screen,
    marginTop: spacing.sm,
    paddingTop: spacing.lg,
    borderTopWidth: spacing.borderWidth,
  },
  // 日次カードは週のカードの下に置く（候補チップは各カードの中にあるので、カード同士の間隔だけ空ける）
  dailySection: {
    marginHorizontal: spacing.padding.screen,
    marginTop: spacing.lg,
  },
});

export default HabitContent;
