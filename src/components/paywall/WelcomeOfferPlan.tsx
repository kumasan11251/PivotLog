import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

/**
 * ウェルカムオファー（年額・はじめの1年半額）用のペイウォール部品
 *
 * 半額の案内中は、迷う場所を減らすため年額だけを大きく見せる。
 * 月額は小さなリンクから選べるようにする（隠しきらない）。
 */

interface WelcomeOfferTimerBandProps {
  /** 「あと21時間」 */
  remainingLabel: string;
}

/** 画面いちばん上の「半額は あと〇時間 で終わります」の帯 */
export const WelcomeOfferTimerBand: React.FC<WelcomeOfferTimerBandProps> = ({ remainingLabel }) => {
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const accent = isDark ? themeColors.primary : themeColors.primaryDark;

  return (
    <View
      style={[styles.band, { backgroundColor: `${themeColors.primary}26` }]}
      accessible
      accessibilityLabel={`半額は${remainingLabel}で終わります`}
    >
      <Ionicons name="time-outline" size={18} color={accent} />
      <Text style={[styles.bandText, { color: themeColors.text.primary }, textBase]}>
        半額は
        <Text style={[styles.bandEmphasis, { color: accent }]}> {remainingLabel} </Text>
        で終わります
      </Text>
    </View>
  );
};

interface WelcomeOfferPlanProps {
  /** 「¥2,400」 */
  introPriceString: string;
  /** 「¥4,800/年」 */
  regularPriceLabel: string;
  /** 「1日あたり約7円」（日本円以外は null） */
  perDayLabel: string | null;
  /** 「¥480/月」（月額が無ければ null。リンクも出さない） */
  monthlyPriceLabel: string | null;
  onShowMonthly: () => void;
  disabled?: boolean;
  /** 価格と月額リンクのあいだに置くもの（無料／プレミアムの比較表） */
  children?: React.ReactNode;
}

/** 半額の価格（定価→半額）と、比較表（children）、月額へのリンク */
export const WelcomeOfferPlan: React.FC<WelcomeOfferPlanProps> = ({
  introPriceString,
  regularPriceLabel,
  perDayLabel,
  monthlyPriceLabel,
  onShowMonthly,
  disabled = false,
  children,
}) => {
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);

  return (
    <View>
      <View
        style={[styles.priceCard, { backgroundColor: themeColors.surface, borderColor: themeColors.primary }]}
        accessible
        accessibilityLabel={`年額プラン。通常${regularPriceLabel}のところ、はじめの1年は${introPriceString}${perDayLabel ? `。${perDayLabel}` : ''}`}
      >
        <Text style={[styles.planName, { color: themeColors.text.secondary }, textBase]}>
          年額プラン・はじめの1年
        </Text>
        <View style={styles.priceRow}>
          <Text style={[styles.originalPrice, { color: themeColors.text.secondary }, textBase]}>
            {regularPriceLabel}
          </Text>
          <Ionicons name="arrow-forward" size={18} color={themeColors.text.secondary} />
          <Text style={[styles.introPrice, { color: themeColors.text.primary }, textBase]}>
            {introPriceString}
          </Text>
        </View>
        {perDayLabel && (
          <Text style={[styles.perDay, { color: themeColors.text.secondary }, textBase]}>
            （{perDayLabel}）
          </Text>
        )}
      </View>

      {children && <View style={styles.details}>{children}</View>}

      {monthlyPriceLabel && (
        <TouchableOpacity
          style={styles.monthlyLink}
          onPress={onShowMonthly}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={`月額プラン（${monthlyPriceLabel}）も見る`}
        >
          <Text style={[styles.monthlyLinkText, { color: themeColors.text.secondary }, textBase]}>
            月額プラン（{monthlyPriceLabel}）も見る
          </Text>
          <Ionicons name="chevron-forward" size={14} color={themeColors.text.secondary} />
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  band: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: spacing.borderRadius.medium,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    marginTop: spacing.sm,
  },
  bandText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
  },
  bandEmphasis: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
  },
  priceCard: {
    borderWidth: 2,
    borderRadius: spacing.borderRadius.large,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
  },
  planName: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  originalPrice: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.regular,
    textDecorationLine: 'line-through',
  },
  introPrice: {
    fontSize: fonts.size.heading + 4,
    fontFamily: fonts.family.bold,
  },
  perDay: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    marginTop: spacing.xs,
  },
  details: {
    marginTop: spacing.lg,
  },
  monthlyLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    marginTop: spacing.lg,
    minHeight: 44,
  },
  monthlyLinkText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    textDecorationLine: 'underline',
  },
});
