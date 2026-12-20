import { periodLabel, EN_WEEKDAYS } from '../../i18n/dates';
import { useCopy } from '../../i18n';
/**
 * WeekSelector - 週選択ナビゲーションコンポーネント
 *
 * 前週/次週への移動と、選択中の週を月〜日の7日ストリップで表示する。
 * 日付の並びで「いつの週か」が直感的に分かるようにし、
 * 日記を書いた日は丸を塗って「どの日に書いたか」も同時に見せる。
 * 前後の週への左右スワイプは、このセレクターだけでなく本文まで含めて
 * 画面側（WeeklyInsightScreen）が受け持つ。矢印ボタンにはその画面から
 * スワイプと同じ演出で動くハンドラを渡す。
 */

import React, { useMemo } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, getColors, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import {
  parseLocalDateString,
  getWeekDateStrings,
  WEEKDAY_LABELS_FROM_MONDAY,
  SATURDAY_COLUMN,
  SUNDAY_COLUMN,
} from '../../utils/dateUtils';
import { formatDateString } from '../../utils/weekUtils';

// 習慣カレンダー・記録一覧カレンダーと同じ土日色
const SUNDAY_COLOR = '#E57373';
const SATURDAY_COLOR = '#64B5F6';

interface WeekSelectorProps {
  /** 週の開始日 (YYYY-MM-DD、月曜) */
  startDate: string;
  /** 週の終了日 (YYYY-MM-DD、日曜) */
  endDate: string;
  /** この週に日記を書いた日付 (YYYY-MM-DD) の一覧 */
  entryDates?: string[];
  /** 今日の日付 (YYYY-MM-DD)。省略時は端末の今日 */
  todayDate?: string;
  /** 前の週に移動（矢印ボタン。画面側のスワイプと同じ演出で動かす） */
  onPreviousWeek: () => void;
  /** 次の週に移動（矢印ボタン） */
  onNextWeek: () => void;
  /** 次の週に移動可能か */
  canGoToNextWeek: boolean;
  /** 週の横に出す短いバッジ（「先週」「今週」など。省略時は非表示） */
  badgeLabel?: string | null;
}

const weekdayLabelColor = (weekdayIndex: number, fallback: string): string =>
  weekdayIndex === SUNDAY_COLUMN ? SUNDAY_COLOR : weekdayIndex === SATURDAY_COLUMN ? SATURDAY_COLOR : fallback;

/**
 * 週の見出し（年月）を作る
 * 例: "2026年9月" / 月をまたぐ週は "2026年9月〜10月" / 年をまたぐ週は "2025年12月〜2026年1月"
 */
function formatMonthLabel(startDate: string, endDate: string): string {
  const start = parseLocalDateString(startDate);
  const end = parseLocalDateString(endDate);
  if (!start || !end) return '';
  const startLabel = `${start.getFullYear()}年${start.getMonth() + 1}月`;
  if (start.getMonth() === end.getMonth()) return startLabel;
  if (start.getFullYear() === end.getFullYear()) return `${startLabel}〜${end.getMonth() + 1}月`;
  return `${startLabel}〜${end.getFullYear()}年${end.getMonth() + 1}月`;
}

/** 読み上げ用: "9月14日（月）から9月20日（日）の週" */
function formatRangeForAccessibility(startDate: string, endDate: string): string {
  const fmt = (dateString: string, weekday: string) => {
    const date = parseLocalDateString(dateString);
    if (!date) return dateString;
    return `${date.getMonth() + 1}月${date.getDate()}日（${weekday}）`;
  };
  return `${fmt(startDate, '月')}から${fmt(endDate, '日')}の週`;
}

export const WeekSelector: React.FC<WeekSelectorProps> = ({
  startDate,
  endDate,
  entryDates = [],
  todayDate,
  onPreviousWeek,
  onNextWeek,
  canGoToNextWeek,
  badgeLabel = null,
}) => {
  const { t, locale, english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);

  const today = todayDate ?? formatDateString(new Date());
  const weekDates = useMemo(() => getWeekDateStrings(startDate), [startDate]);
  const entrySet = useMemo(() => new Set(entryDates), [entryDates]);
  const monthLabel = english ? periodLabel(startDate, endDate, locale) : formatMonthLabel(startDate, endDate);
  const entryCount = weekDates.filter((d) => entrySet.has(d)).length;

  const containerBgStyle = { backgroundColor: isDark ? '#1A1A1A' : '#F5F5F5' };
  const navButtonBgStyle = { backgroundColor: themeColors.background };

  return (
    <View style={[styles.container, containerBgStyle]}>
      {/* 見出し行: ‹ 年月 [バッジ] › */}
      <View style={styles.headerRow}>
        <TouchableOpacity
          style={[styles.navButton, navButtonBgStyle]}
          onPress={onPreviousWeek}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={t('previousWeek')}
        >
          <Ionicons name="chevron-back" size={20} color={themeColors.text.primary} />
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Text style={[styles.monthLabel, { color: themeColors.text.primary }]}>{monthLabel}</Text>
          {badgeLabel && (
            <View style={[styles.weekBadge, { backgroundColor: themeColors.primary }]}>
              <Text style={[styles.weekBadgeText, { color: themeColors.text.inverse }]}>
                {badgeLabel}
              </Text>
            </View>
          )}
        </View>

        <TouchableOpacity
          style={[
            styles.navButton,
            navButtonBgStyle,
            !canGoToNextWeek && styles.navButtonDisabled,
          ]}
          onPress={onNextWeek}
          disabled={!canGoToNextWeek}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={t('nextWeek')}
          accessibilityState={{ disabled: !canGoToNextWeek }}
        >
          <Ionicons
            name="chevron-forward"
            size={20}
            color={canGoToNextWeek ? themeColors.text.primary : themeColors.text.secondary}
          />
        </TouchableOpacity>
      </View>

      {/* 週ストリップ: 月〜日の7日 */}
      <View
        style={styles.stripRow}
        accessible
        accessibilityLabel={english ? `${monthLabel}, ${t('entryDays', { count: entryCount })}` : `${formatRangeForAccessibility(startDate, endDate)}、記録${entryCount}日分`}
      >
        {weekDates.map((dateString, index) => {
          const date = parseLocalDateString(dateString);
          const dayNumber = date ? date.getDate() : '';
          const isToday = dateString === today;
          const isFuture = dateString > today;
          const hasEntry = entrySet.has(dateString);

          return (
            <View key={dateString} style={styles.dayCell}>
              <Text
                style={[
                  styles.weekdayLabel,
                  { color: weekdayLabelColor(index, themeColors.text.secondary) },
                ]}
              >
                {(english ? EN_WEEKDAYS : WEEKDAY_LABELS_FROM_MONDAY)[index]}
              </Text>
              <View
                style={[
                  styles.dayCircle,
                  isToday && { backgroundColor: themeColors.primary },
                ]}
              >
                <Text
                  style={[
                    styles.dayNumber,
                    { color: isToday ? themeColors.text.inverse : themeColors.text.primary },
                    isFuture && !isToday && styles.dayNumberFuture,
                  ]}
                >
                  {dayNumber}
                </Text>
              </View>
              <View
                style={[
                  styles.entryDot,
                  hasEntry
                    ? { backgroundColor: themeColors.primary }
                    : isFuture
                      ? styles.entryDotHidden
                      : { backgroundColor: themeColors.border },
                ]}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: 12,
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  headerCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  navButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  navButtonDisabled: {
    opacity: 0.4,
    shadowOpacity: 0,
    elevation: 0,
  },
  monthLabel: {
    ...textBase,
    fontSize: 15,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
  },
  weekBadge: {
    marginLeft: spacing.xs,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  weekBadgeText: {
    ...textBase,
    fontSize: 10,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
  },
  stripRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.xs,
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
  },
  weekdayLabel: {
    ...textBase,
    fontSize: 10,
    fontFamily: fonts.family.regular,
    marginBottom: 2,
  },
  dayCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumber: {
    ...textBase,
    fontSize: 14,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
  },
  dayNumberFuture: {
    opacity: 0.35,
  },
  entryDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 3,
  },
  entryDotHidden: {
    opacity: 0,
  },
});
