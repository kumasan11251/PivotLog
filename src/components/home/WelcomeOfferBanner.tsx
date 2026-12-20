import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import type { PaidIntroOffer } from '../../utils/paywall';
import { fonts, spacing, textBase, getColors } from '../../theme';

interface WelcomeOfferBannerProps {
  paidIntro: PaidIntroOffer;
  /** 「あと47時間」 */
  remainingLabel: string | null;
  onOpen: () => void;
}

/**
 * 「年額・はじめの1年半額」の案内バナー（ホームのいちばん上、日付の上）
 * 全体がボタン。押すと半額のペイウォールが開く。期限内はずっと出す（閉じるボタンは置かない）
 */
const WelcomeOfferBanner: React.FC<WelcomeOfferBannerProps> = ({ paidIntro, remainingLabel, onOpen }) => {
  const { english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const background = isDark ? themeColors.primaryDark : themeColors.primary;
  const textColor = '#FFFFFF';
  const discount = paidIntro.discountLabel ?? (english ? 'Special offer' : '特別価格');

  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [styles.banner, { backgroundColor: background }, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={(english ? `${discount} for the first year, ${paidIntro.priceString}. ${remainingLabel ? `Ends in ${remainingLabel}. ` : ''}See details` : `${paidIntro.periodLabel}が${discount}、${paidIntro.priceString}。${remainingLabel ? `${remainingLabel}で終わります。` : ''}くわしく見る`)}
    >
      <Ionicons name="gift" size={22} color={textColor} />
      <View style={styles.texts}>
        <Text style={[styles.title, { color: textColor }]} numberOfLines={english ? 2 : 1}>
          {english ? `${discount} for the first year · ${paidIntro.priceString}` : `${paidIntro.periodLabel}が${discount} ${paidIntro.priceString}`}
        </Text>
        {remainingLabel && (
          <Text style={[styles.remaining, { color: textColor }]} numberOfLines={english ? 2 : 1}>
            {english ? `Ends in ${remainingLabel}` : `${remainingLabel}で終わります`}
          </Text>
        )}
      </View>
      <Ionicons name="chevron-forward" size={20} color={textColor} />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: spacing.borderRadius.large,
    paddingVertical: spacing.sm + 4,
    paddingLeft: spacing.md,
    paddingRight: spacing.md,
  },
  texts: {
    flex: 1,
  },
  title: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  remaining: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    opacity: 0.9,
    marginTop: 2,
    ...textBase,
  },
  pressed: {
    opacity: 0.7,
  },
});

export default WelcomeOfferBanner;
