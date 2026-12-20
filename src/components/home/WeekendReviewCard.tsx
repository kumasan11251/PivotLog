import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { formatJapaneseMonthDay, addDaysToDateString } from '../../utils/dateUtils';
import {
  getGenerateStepDetail,
  type GenerateAvailability,
  type WeekendReviewStep,
  type WeekendReviewStepKey,
  type WeekendReviewVariant,
} from '../../utils/weekendReview';
import { MIN_ENTRIES_FOR_INSIGHT } from '../../utils/weekUtils';
import { fonts, spacing, textBase, getColors } from '../../theme';

interface WeekendReviewCardProps {
  variant: WeekendReviewVariant;
  loading: boolean;
  steps: WeekendReviewStep[];
  /** 生成の行の右側に出す状態のもと */
  generate: GenerateAvailability;
  /** 全ステップ済み */
  complete: boolean;
  /** 対象週の月曜（YYYY-MM-DD） */
  reviewWeekStart: string;
  /** 対象週の日記の日数 */
  entryCount: number;
  onPressStep: (step: WeekendReviewStepKey) => void;
}

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const STATUS_ICON: Record<WeekendReviewStep['status'], IconName> = {
  done: 'checkmark-circle',
  todo: 'ellipse-outline',
  none: 'remove-circle-outline',
};

/**
 * 週末のふりかえりカード（日曜のホーム）
 * 5つのステップを推奨の順に並べ、状態を映すハブ。5行とも同じ形で、どの行からでもタップで進める。
 * 生成の行も週間ふりかえり画面へ進むだけ（生成ボタンはその画面にひとつ）。
 * 月曜は「先週のふりかえり、まだです」の1行版だけ
 */
const WeekendReviewCard: React.FC<WeekendReviewCardProps> = ({
  variant,
  loading,
  steps,
  generate,
  complete,
  reviewWeekStart,
  entryCount,
  onPressStep,
}) => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const { t, locale, english } = useCopy();
  const shortDate = (day: string) => new Date(day + 'T12:00:00').toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  const rangeLabel = english
    ? `${shortDate(reviewWeekStart)} – ${shortDate(addDaysToDateString(reviewWeekStart, 6))}`
    : `${formatJapaneseMonthDay(reviewWeekStart)}〜${formatJapaneseMonthDay(addDaysToDateString(reviewWeekStart, 6))}`;

  const cardStyle = [
    styles.card,
    { backgroundColor: themeColors.surface, borderColor: `${themeColors.primary}66` },
  ];

  if (variant === 'monday') {
    return (
      <View style={cardStyle} accessibilityRole="summary">
        <View style={styles.mondayRow}>
          <Ionicons name="sparkles-outline" size={18} color={themeColors.primary} />
          <View style={styles.mondayText}>
            <Text style={[styles.mondayTitle, { color: themeColors.text.primary }]}>{t('lastWeek')}</Text>
            <Text style={[styles.mondayHint, { color: themeColors.text.secondary }]}>{rangeLabel} · {t('weekHint')}</Text>
          </View>
          <Pressable
            onPress={() => onPressStep('generate')}
            style={({ pressed }) => [styles.smallButton, { backgroundColor: themeColors.primary }, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t('reviewLast')}
          >
            <Text style={[styles.smallButtonText, { color: themeColors.text.inverse }]}>{t('review')}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const subtitle = complete
    ? t('weekDone')
    : t('weekStart');

  return (
    <View style={cardStyle} accessibilityRole="summary">
      <View style={styles.header}>
        <View style={[styles.headerIcon, { backgroundColor: `${themeColors.primary}20` }]}>
          <Ionicons name="calendar-outline" size={18} color={themeColors.primary} />
        </View>
        <View style={styles.headerText}>
          <Text style={[styles.title, { color: themeColors.text.primary }]}>{t('weekTitle')}</Text>
          <Text style={[styles.range, { color: themeColors.text.secondary }]}>{rangeLabel}</Text>
        </View>
      </View>
      <Text style={[styles.subtitle, { color: complete ? themeColors.primary : themeColors.text.secondary }]}>{subtitle}</Text>

      {loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={themeColors.primary} />
        </View>
      ) : (
        <View style={styles.steps}>
          {steps.map((step, index) => {
            // 生成の行は、右側の状態だけ生成の可否（生成中・記録不足・無料枠）で差し替える
            const detail = step.key === 'generate' ? getGenerateStepDetail(generate, entryCount, MIN_ENTRIES_FOR_INSIGHT, t) : step.detail;
            const iconColor =
              step.status === 'done' ? themeColors.primary : step.status === 'none' ? themeColors.text.placeholder : themeColors.text.secondary;
            const titleColor = step.status === 'none' ? themeColors.text.secondary : themeColors.text.primary;
            return (
              <Pressable
                key={step.key}
                onPress={() => onPressStep(step.key)}
                style={({ pressed }) => [styles.stepRow, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={`${index + 1}. ${step.title}${detail ? (english ? `, ${detail}` : `（${detail}）`) : ''}`}
              >
                {generate === 'generating' && step.key === 'generate' ? (
                  <ActivityIndicator size="small" color={themeColors.primary} style={styles.stepSpinner} />
                ) : (
                  <Ionicons name={STATUS_ICON[step.status]} size={20} color={iconColor} />
                )}
                <Text style={[styles.stepNumber, { color: themeColors.text.secondary }]}>{index + 1}</Text>
                <Text style={[styles.stepTitle, { color: titleColor }]} numberOfLines={1}>
                  {step.title}
                </Text>
                {!!detail && (
                  <Text style={[styles.stepDetail, { color: step.status === 'done' ? themeColors.primary : themeColors.text.secondary }]}>
                    {detail}
                  </Text>
                )}
                <Ionicons name="chevron-forward" size={16} color={themeColors.text.placeholder} />
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: spacing.borderRadius.large,
    borderWidth: 1.5,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  headerIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
  },
  title: {
    ...textBase,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
  },
  range: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
  },
  subtitle: {
    ...textBase,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: fonts.family.regular,
  },
  loadingRow: {
    paddingVertical: spacing.lg,
    alignItems: 'center',
  },
  steps: {
    marginTop: spacing.xs,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm + 2,
  },
  stepNumber: {
    ...textBase,
    width: 12,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
  },
  stepTitle: {
    ...textBase,
    flex: 1,
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
  },
  stepDetail: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
  },
  stepSpinner: {
    width: 20,
    height: 20,
  },
  mondayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  mondayText: {
    flex: 1,
  },
  mondayTitle: {
    ...textBase,
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
  },
  mondayHint: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    marginTop: 2,
  },
  smallButton: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 16,
  },
  smallButtonText: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.7,
  },
});

export default WeekendReviewCard;
