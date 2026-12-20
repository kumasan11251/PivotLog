import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getColors, fonts, spacing, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

interface RecordStatsCardProps {
  /** 連続記録日数 */
  streakDays: number;
  /** 記録の総日数 */
  totalDays: number;
}

type StatProps = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  unit: string;
  value: number | null;
  /** value が null のとき数字の代わりに出す言葉（途切れても「0日」とは出さない） */
  emptyText: string;
  accent: string;
  accentBg: string;
  textPrimary: string;
  textSecondary: string;
};

const Stat: React.FC<StatProps> = ({ icon, label, unit, value, emptyText, accent, accentBg, textPrimary, textSecondary }) => (
  <View style={styles.stat}>
    <View style={styles.labelRow}>
      <View style={[styles.iconBadge, { backgroundColor: accentBg }]}>
        <Ionicons name={icon} size={12} color={accent} />
      </View>
      <Text style={[styles.label, { color: textSecondary }]}>{label}</Text>
    </View>
    {value !== null ? (
      <View style={styles.valueRow}>
        <Text style={[styles.value, { color: textPrimary }]}>{value.toLocaleString()}</Text>
        <Text style={[styles.unit, { color: textSecondary }]}>{unit}</Text>
      </View>
    ) : (
      <View style={styles.valueRow}>
        <Text style={[styles.emptyText, { color: accent }]}>{emptyText}</Text>
      </View>
    )}
  </View>
);

/**
 * ホームの記録カード：連続記録日数と記録の総日数を並べて見せる。
 * 静かなトーンに合わせ、数字を主役に、アイコンと色は控えめにする
 */
const RecordStatsCard: React.FC<RecordStatsCardProps> = ({ streakDays, totalDays }) => {
  const { t, english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const unit = (days: number) => english ? (days === 1 ? 'day' : 'days') : '日';
  const accent = isDark ? themeColors.primary : themeColors.primaryDark;
  const accentBg = isDark ? 'rgba(163, 184, 153, 0.16)' : 'rgba(139, 157, 131, 0.14)';
  const borderColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0, 0, 0, 0.04)';
  const dividerColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: themeColors.card,
          borderColor,
        },
      ]}
      accessible
      accessibilityLabel={english
        ? `Streak: ${streakDays} ${unit(streakDays)}. Total: ${totalDays} ${unit(totalDays)}.`
        : `${streakDays > 0 ? `${streakDays}日連続で記録中` : '連続記録はここから'}、これまで${totalDays}日記録`}
    >
      <Stat
        unit={unit(streakDays)}
        icon="flame-outline"
        label={t('streakTitle')}
        value={streakDays > 0 ? streakDays : null}
        emptyText={t('startAgain')}
        accent={accent}
        accentBg={accentBg}
        textPrimary={themeColors.text.primary}
        textSecondary={themeColors.text.secondary}
      />
      <View style={[styles.divider, { backgroundColor: dividerColor }]} />
      <Stat
        unit={unit(totalDays)}
        icon="book-outline"
        label={t('totalTitle')}
        value={totalDays}
        emptyText=""
        accent={accent}
        accentBg={accentBg}
        textPrimary={themeColors.text.primary}
        textSecondary={themeColors.text.secondary}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: spacing.borderRadius.large,
    borderWidth: 1,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    // iOS shadow
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    // Android shadow
    elevation: 3,
  },
  stat: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.xs,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    letterSpacing: 0.5,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 2,
    minHeight: 36,
  },
  value: {
    ...textBase,
    fontSize: 28,
    lineHeight: 36,
    fontFamily: fonts.family.bold,
    letterSpacing: 0.5,
    fontVariant: ['tabular-nums'],
  },
  unit: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
  },
  emptyText: {
    ...textBase,
    fontSize: fonts.size.label,
    lineHeight: 36,
    fontFamily: fonts.family.regular,
    letterSpacing: 0.5,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: spacing.xs,
  },
});

export default RecordStatsCard;
