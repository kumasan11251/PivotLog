import { EN_WEEKDAYS } from '../../i18n/dates';
import { useCopy } from '../../i18n';
import React, { useMemo, useEffect, forwardRef, useImperativeHandle } from 'react';
import { View, Text, Pressable, StyleSheet, Animated } from 'react-native';
import { useHorizontalSwipe } from '../../hooks/useHorizontalSwipe';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import {
  parseLocalDateString,
  getMonthGridWeeks,
  addDaysToDateString,
  WEEKDAY_LABELS_FROM_MONDAY,
  SATURDAY_COLUMN,
  SUNDAY_COLUMN,
} from '../../utils/dateUtils';
import { getHabitAchievementLevel, getHabitFillOpacity, getHabitChainLink } from '../../utils/habitAchievement';
import type { HabitSummaryByDate } from '../../hooks/useDailyHabits';
import type { HabitCalendarMode } from '../../types/habit';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

// 月曜始まり（記録一覧のカレンダー・週の目標・週次インサイトと同じ区切り）

const SUNDAY_COLOR = '#E57373';
const SATURDAY_COLOR = '#64B5F6';
/** 一部達成が絡む鎖の淡さ */
const LIGHT_CHAIN_OPACITY = 0.45;

const weekdayLabelColor = (weekdayIndex: number, fallback: string): string =>
  weekdayIndex === SUNDAY_COLUMN ? SUNDAY_COLOR : weekdayIndex === SATURDAY_COLUMN ? SATURDAY_COLOR : fallback;

/** ヘッダー下バーの矢印から、スワイプと同じ演出で期間を移動させるためのハンドル */
export interface HabitCalendarHandle {
  goPrevious: () => void;
  goNext: () => void;
}

/** 最後の1つを完了した瞬間の演出の合図。tick が変わるたびに date の丸を塗り直す */
export interface HabitCalendarCelebration {
  date: string;
  tick: number;
}

interface HabitCalendarProps {
  mode: HabitCalendarMode;
  /** 月曜始まりの7日分の日付（YYYY-MM-DD）。週モードで使用 */
  weekDates: string[];
  selectedDate: string;
  today: string;
  summary: HabitSummaryByDate;
  celebration?: HabitCalendarCelebration | null;
  onSelectDate: (date: string) => void;
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  onPreviousMonth: () => void;
  onNextMonth: () => void;
  onGoToToday: () => void;
  /** 横スワイプ中は親ScrollViewの縦スクロールを止めるための通知 */
  onSwipeActiveChange?: (isSwiping: boolean) => void;
}

const HabitCalendar = forwardRef<HabitCalendarHandle, HabitCalendarProps>(
  (
    {
      mode,
      weekDates,
      selectedDate,
      today,
      summary,
      celebration,
      onSelectDate,
      onPreviousWeek,
      onNextWeek,
      onPreviousMonth,
      onNextMonth,
      onGoToToday,
      onSwipeActiveChange,
    },
    ref
  ) => {
    const { t, english, locale } = useCopy();
    const WEEKDAYS = english ? EN_WEEKDAYS : WEEKDAY_LABELS_FROM_MONDAY;
    const { isDark } = useTheme();
    const themeColors = useMemo(() => getColors(isDark), [isDark]);
    const isMonthMode = mode === 'month';
    const isViewingToday = selectedDate === today;
    const reduceMotion = useReduceMotion();

    // 完了の瞬間: その日の丸の塗りが中心からふわっと広がり、少し遅れて鎖の線が現れる
    // 紙のカレンダーに丸をつける手触りに寄せて、静かに1回だけ動かす
    const fillScale = useMemo(() => new Animated.Value(1), []);
    const chainOpacity = useMemo(() => new Animated.Value(1), []);
    const celebrationDate = celebration?.date;
    const celebrationTick = celebration?.tick;
    useEffect(() => {
      if (!celebrationTick || reduceMotion) return;
      fillScale.setValue(0.5);
      chainOpacity.setValue(0);
      Animated.parallel([
        Animated.spring(fillScale, {
          toValue: 1,
          damping: 12,
          stiffness: 180,
          mass: 0.8,
          // 丸の外へはみ出さない（選択中の輪に重ならないように）
          overshootClamping: true,
          useNativeDriver: true,
        }),
        Animated.timing(chainOpacity, {
          toValue: 1,
          duration: 360,
          delay: 200,
          useNativeDriver: true,
        }),
      ]).start();
    }, [celebrationTick, reduceMotion, fillScale, chainOpacity]);

    // 横スワイプで前後の週/月へ（習慣カードの日送りと同じ演出・同じ方向の約束）
    const swipe = useHorizontalSwipe({
      onPrevious: isMonthMode ? onPreviousMonth : onPreviousWeek,
      onNext: isMonthMode ? onNextMonth : onNextWeek,
      onSwipeActiveChange,
    });

    useImperativeHandle(
      ref,
      () => ({
        goPrevious: swipe.goPrevious,
        goNext: swipe.goNext,
      }),
      [swipe.goPrevious, swipe.goNext]
    );

    const monthWeeks = useMemo(() => (isMonthMode ? getMonthGridWeeks(selectedDate) : []), [isMonthMode, selectedDate]);

    const linkTo = (date: string, neighbor: string | null | undefined) =>
      neighbor ? getHabitChainLink(summary[date], summary[neighbor]) : 'none';

    /** 鎖の線のスタイル。全部達成同士は太く濃く、一部達成が絡むと細く淡く。演出中はふわっと現れる */
    const chainLineStyle = (link: 'light' | 'strong', animate: boolean) => [
      styles.chainLine,
      compactChainStyle(link),
      { backgroundColor: themeColors.primary },
      link === 'light'
        ? { opacity: animate ? Animated.multiply(chainOpacity, LIGHT_CHAIN_OPACITY) : LIGHT_CHAIN_OPACITY }
        : animate && { opacity: chainOpacity },
    ];

    const compactChainStyle = (link: 'light' | 'strong') =>
      isMonthMode
        ? link === 'strong'
          ? styles.chainLineCompact
          : styles.chainLineLightCompact
        : link === 'strong'
          ? null
          : styles.chainLineLight;

    /**
     * 1日分のマス。週モードは曜日ラベル付きの大きめ、月モードはコンパクト
     * - 達成度は日付の丸そのものの塗りで表す（1件でも達成すれば薄く、全部達成で濃く）
     * - 項目があって未達成の日は細い輪、項目のない日は数字だけ
     * - 1つでもやりとげた日が隣り合うと、丸同士を鎖の線でつなぐ（全部達成同士は太く、一部達成が絡むと細く）
     * - 選択中は外側の輪、今日は数字の下の小さな点
     */
    const renderDayCell = (
      date: string,
      weekdayIndex: number,
      compact: boolean,
      previousDate: string | null | undefined,
      nextDate: string | null | undefined
    ) => {
      const parsed = parseLocalDateString(date);
      const dayNumber = parsed ? parsed.getDate() : 0;
      const monthNumber = parsed ? parsed.getMonth() + 1 : 0;
      const isSelected = date === selectedDate;
      const isToday = date === today;
      const isFuture = date > today;
      const weekdayColor = weekdayLabelColor(weekdayIndex, themeColors.text.secondary);

      const day = summary[date];
      const level = getHabitAchievementLevel(day);
      const fillOpacity = getHabitFillOpacity(day);
      const isFull = level === 'full';
      const dayColor = isFull
        ? themeColors.text.inverse
        : isFuture
          ? themeColors.text.placeholder
          : isToday
            ? themeColors.primary
            : themeColors.text.primary;
      const selectionRingColor = isSelected ? themeColors.primary : 'transparent';
      const plannedRingColor = level === 'planned' ? themeColors.text.placeholder : 'transparent';
      const linkLeft = linkTo(date, previousDate);
      const linkRight = linkTo(date, nextDate);
      // 演出中の日に触れている塗り・鎖だけを動かす
      const isCelebrating = date === celebrationDate;
      const animateLeftLink = isCelebrating || previousDate === celebrationDate;
      const animateRightLink = isCelebrating || nextDate === celebrationDate;
      const todayDotColor = isToday ? themeColors.primary : 'transparent';
      const achievementLabel =
        level === 'none'
          ? ''
          : isFull
            ? (english ? ` All ${day.total} complete` : ` ${day.total}件すべて達成`)
            : (english ? ` ${day.completed} of ${day.total} complete` : ` ${day.total}件中${day.completed}件達成`);

      return (
        <Pressable
          key={date}
          style={[styles.dayCell, compact && styles.dayCellCompact]}
          onPress={() => onSelectDate(date)}
          accessibilityRole="button"
          accessibilityState={{ selected: isSelected }}
          accessibilityLabel={(english ? `${parsed?.toLocaleDateString(locale, { weekday: 'long', month: 'short', day: 'numeric' })}${isToday ? ' Today' : ''}${achievementLabel}` : `${monthNumber}月${dayNumber}日 ${WEEKDAYS[weekdayIndex]}曜日${isToday ? ' 今日' : ''}${achievementLabel}`)}
        >
          {!compact && <Text style={[styles.weekdayText, { color: weekdayColor }]}>{WEEKDAYS[weekdayIndex]}</Text>}
          <View style={[styles.circleRow, compact && styles.circleRowCompact]}>
            {/* 鎖: 丸の背面、マスの端から中心まで */}
            {linkLeft !== 'none' && (
              <Animated.View style={[...chainLineStyle(linkLeft, animateLeftLink), styles.chainLeft]} />
            )}
            {linkRight !== 'none' && (
              <Animated.View style={[...chainLineStyle(linkRight, animateRightLink), styles.chainRight]} />
            )}
            <View
              style={[
                styles.selectionRing,
                compact && styles.selectionRingCompact,
                { borderColor: selectionRingColor },
              ]}
            >
              <View
                style={[
                  styles.dayCircle,
                  compact && styles.dayCircleCompact,
                  // 枠の太さは常に1のまま色だけ切り替える（枠の有無で塗りや数字の位置を揺らさない）
                  styles.plannedRing,
                  { borderColor: plannedRingColor },
                ]}
              >
                {fillOpacity > 0 && (
                  <Animated.View
                    style={[
                      styles.dayFill,
                      compact && styles.dayFillCompact,
                      { backgroundColor: themeColors.primary, opacity: fillOpacity },
                      isCelebrating && { transform: [{ scale: fillScale }] },
                    ]}
                  />
                )}
                <Text
                  style={[
                    styles.dayText,
                    compact && styles.dayTextCompact,
                    { color: dayColor },
                    (isSelected || isToday) && { fontFamily: fonts.family.bold },
                  ]}
                >
                  {dayNumber}
                </Text>
              </View>
            </View>
          </View>
          {/* 今日の印。他の日は同じ高さの透明な点で高さを揃える */}
          <View
            style={[
              styles.todayDot,
              compact && styles.todayDotCompact,
              { backgroundColor: todayDotColor },
            ]}
          />
        </Pressable>
      );
    };

    return (
      <View style={styles.container}>
        {/* 月モードの曜日ヘッダー（日付だけがスワイプで動くよう固定） */}
        {isMonthMode && (
          <View style={styles.weekdayHeader}>
            {WEEKDAYS.map((label, index) => (
              <View key={label} style={styles.weekdayHeaderCell}>
                <Text
                  style={[
                    styles.weekdayText,
                    styles.weekdayHeaderText,
                    { color: weekdayLabelColor(index, themeColors.text.secondary) },
                  ]}
                >
                  {label}
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* 日付マス（横スワイプで前後の週/月へ） */}
        <Animated.View style={swipe.animatedStyle} {...swipe.panHandlers}>
          {isMonthMode ? (
            monthWeeks.map((week, weekIndex) => (
              <View key={weekIndex} style={styles.daysRow}>
                {week.map((date, dayIndex) =>
                  date ? (
                    renderDayCell(date, dayIndex, true, week[dayIndex - 1], week[dayIndex + 1])
                  ) : (
                    <View key={`empty-${weekIndex}-${dayIndex}`} style={styles.dayCell} />
                  )
                )}
              </View>
            ))
          ) : (
            <View style={styles.daysRow}>
              {weekDates.map((date, index) =>
                // 週の端は前後の週の日と比べる（つづきが見えるよう、線は端まで伸ばす）
                renderDayCell(date, index, false, addDaysToDateString(date, -1), addDaysToDateString(date, 1))
              )}
            </View>
          )}
        </Animated.View>

        {/* 下段: 今日以外を見ているときだけ「今日に戻る」を右寄せで出す */}
        {!isViewingToday && (
          <View style={styles.footerRow}>
            <Pressable onPress={onGoToToday} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('habitReturn')}>
              <Text style={[styles.todayLink, { color: themeColors.primary }]}>{t('habitReturn')}</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }
);

HabitCalendar.displayName = 'HabitCalendar';

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  weekdayHeader: {
    flexDirection: 'row',
    marginBottom: 2,
  },
  weekdayHeaderCell: {
    flex: 1,
    alignItems: 'center',
  },
  weekdayHeaderText: {
    marginBottom: 0,
  },
  daysRow: {
    flexDirection: 'row',
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.xs,
  },
  dayCellCompact: {
    paddingVertical: 3,
  },
  weekdayText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    marginBottom: spacing.xs,
    ...textBase,
  },
  circleRow: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  circleRowCompact: {
    marginBottom: 2,
  },
  chainLine: {
    position: 'absolute',
    top: '50%',
    marginTop: -1,
    height: 2,
  },
  chainLineCompact: {
    marginTop: -0.75,
    height: 1.5,
  },
  chainLineLight: {
    marginTop: -0.5,
    height: 1,
  },
  chainLineLightCompact: {
    marginTop: -0.5,
    height: 1,
  },
  chainLeft: {
    left: 0,
    right: '50%',
  },
  chainRight: {
    left: '50%',
    right: 0,
  },
  // 選択中の外側の輪。非選択時も透明な輪を置いて位置を揺らさない
  selectionRing: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2,
    padding: 1,
  },
  selectionRingCompact: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1.5,
    padding: 1,
  },
  dayCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCircleCompact: {
    width: 27,
    height: 27,
    borderRadius: 13.5,
  },
  plannedRing: {
    borderWidth: 1,
  },
  // 透明な枠（plannedRing の 1）の下まで塗り、丸の大きさを枠なしのときと揃える。
  // 親の overflow: hidden で丸く切り抜かず、塗り自身を丸くする。Android（New Architecture）では、
  // 隣の日との鎖が増減したときに切り抜きが崩れて四角くなったり、数字が消えたりするため
  dayFill: {
    position: 'absolute',
    top: -1,
    left: -1,
    right: -1,
    bottom: -1,
    borderRadius: 16,
  },
  dayFillCompact: {
    borderRadius: 13.5,
  },
  dayText: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  dayTextCompact: {
    fontSize: fonts.size.label,
  },
  todayDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  todayDotCompact: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  todayLink: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
});

export default HabitCalendar;
