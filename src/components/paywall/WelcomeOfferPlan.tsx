import { useCopy } from '../../i18n';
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
  const { english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const accent = isDark ? themeColors.primary : themeColors.primaryDark;

  return (
    <View
      style={[styles.band, { backgroundColor: `${themeColors.primary}26` }]}
      accessible
      accessibilityLabel={(english ? `50% off ends in ${remainingLabel}` : `半額は${remainingLabel}で終わります`)}
    >
      <Ionicons name="time-outline" size={18} color={accent} />
      <Text style={[styles.bandText, { color: themeColors.text.primary }, textBase]}>
        {english ? '50% off ends in' : '半額は'}
        <Text style={[styles.bandEmphasis, { color: accent }]}> {remainingLabel} </Text>
        {english ? '' : 'で終わります'}
      </Text>
    </View>
  );
};

interface WelcomeOfferPlanProps {
  /** 「半額」（価格の枠の上に付けるラベル。計算できなければ null） */
  discountLabel: string | null;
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
}

/** 半額の価格（定価→半額）と、月額へのリンク */
export const WelcomeOfferPlan: React.FC<WelcomeOfferPlanProps> = ({
  discountLabel,
  introPriceString,
  regularPriceLabel,
  perDayLabel,
  monthlyPriceLabel,
  onShowMonthly,
  disabled = false,
}) => {
  const { english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);

  return (
    <View>
      <View
        style={[styles.priceCard, { backgroundColor: themeColors.surface, borderColor: themeColors.primary }]}
        accessible
        accessibilityLabel={(english ? `Annual plan. ${introPriceString} for the first year, then ${regularPriceLabel}.` : `年額プラン。${discountLabel ? `${discountLabel}。` : ''}通常${regularPriceLabel}のところ、はじめの1年は${introPriceString}${perDayLabel ? `。${perDayLabel}` : ''}`)}
      >
        {discountLabel && (
          <View style={[styles.discountBadge, { backgroundColor: isDark ? themeColors.primary : '#47654F' }]}>
            <Text style={[styles.discountBadgeText, { color: themeColors.text.inverse }, textBase]}>
              {discountLabel}
            </Text>
          </View>
        )}
        <Text style={[styles.planName, { color: themeColors.text.secondary }, textBase]}>
          {english ? 'Annual plan · First year' : '年額プラン・はじめの1年'}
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

      {monthlyPriceLabel && (
        <TouchableOpacity
          style={styles.monthlyLink}
          onPress={onShowMonthly}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={(english ? `See monthly plan (${monthlyPriceLabel})` : `月額プラン（${monthlyPriceLabel}）も見る`)}
        >
          <Text style={[styles.monthlyLinkText, { color: themeColors.text.secondary }, textBase]}>
            {english ? `See monthly plan (${monthlyPriceLabel})` : `月額プラン（${monthlyPriceLabel}）も見る`}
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
  // 枠の上の線に重ねる
  discountBadge: {
    position: 'absolute',
    top: -15,
    alignSelf: 'center',
    borderRadius: 999,
    paddingVertical: 3,
    paddingHorizontal: spacing.md,
  },
  discountBadgeText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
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
