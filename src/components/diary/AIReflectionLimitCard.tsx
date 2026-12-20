import { useCopy } from '../../i18n';
/**
 * AIReflectionLimitCard - 今月の無料枠（AIリフレクション）を使い切った無料ユーザー向けの導線カード
 *
 * 日記を書き終えた直後に「利用上限に達しました」という灰色のボタンだけが出る状態を置き換える。
 * プレミアムの価値をひとこと添え、そのままペイウォールへ進めるようにする。
 * 表示時に ai_limit_reached を記録し、ペイウォール閲覧（source=limit_reached）の分母にする。
 */
import React, { useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { logAnalyticsEvent } from '../../services/firebase/analytics';
import { getColors, fonts, spacing, textBase } from '../../theme';

interface AIReflectionLimitCardProps {
  /** 表示している日記の日付（YYYY-MM-DD）。日付ごとに1回だけ計測する */
  dateString: string;
  /** 無料プランの月間上限回数 */
  monthlyLimit: number;
  /** 今月すでに受け取った回数 */
  usedThisMonth: number;
  /** ペイウォールへの遷移 */
  onUpgrade: () => void;
}

const AIReflectionLimitCard: React.FC<AIReflectionLimitCardProps> = ({
  dateString,
  monthlyLimit,
  usedThisMonth,
  onUpgrade,
}) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);

  useEffect(() => {
    logAnalyticsEvent('ai_limit_reached', { used_this_month: usedThisMonth });
    // 日付ごとに1回だけ記録する（回数の更新で再送しない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateString]);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: `${themeColors.primary}12`, borderColor: `${themeColors.primary}55` },
      ]}
    >
      <View style={styles.header}>
        <View style={[styles.iconCircle, { backgroundColor: `${themeColors.primary}25` }]}>
          <Ionicons name="sparkles" size={18} color={themeColors.primary} />
        </View>
        <View style={styles.headerText}>
          <Text style={[styles.title, { color: themeColors.text.primary }]}>
            {t('quotaUsed', { n: monthlyLimit })}
          </Text>
          <Text style={[styles.description, { color: themeColors.text.secondary }]}>
            {t('sameDay')}{'\n'}
            {t('ownPace')}
          </Text>
        </View>
      </View>
      <TouchableOpacity
        style={[styles.upgradeButton, { backgroundColor: themeColors.primary }]}
        onPress={onUpgrade}
        activeOpacity={0.8}
      >
        <Text style={[styles.upgradeButtonText, { color: themeColors.text.inverse }]}>
          {t('viewPremium')}
        </Text>
        <Ionicons name="chevron-forward" size={16} color={themeColors.text.inverse} />
      </TouchableOpacity>
      <Text style={[styles.note, { color: themeColors.text.placeholder }]}>
        {t('quotaNext', { n: monthlyLimit })}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.padding.screen,
    padding: spacing.lg,
    borderRadius: spacing.borderRadius.large,
    borderWidth: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  description: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    lineHeight: 19,
    marginTop: spacing.xs,
    ...textBase,
  },
  upgradeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: 24,
  },
  upgradeButtonText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  note: {
    fontSize: 11,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    marginTop: spacing.sm,
    ...textBase,
  },
});

export default AIReflectionLimitCard;
