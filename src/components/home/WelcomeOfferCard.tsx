import React, { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import type { PaidIntroOffer } from '../../utils/paywall';
import { fonts, spacing, textBase, getColors } from '../../theme';

interface WelcomeOfferCardProps {
  /** 今日より前の記録日数 */
  recordedDays: number;
  paidIntro: PaidIntroOffer;
  /** 定価（「¥4,800」） */
  regularPriceString: string | null;
  /** 「あと47時間」 */
  remainingLabel: string | null;
  onOpen: () => void;
  onDismiss: () => void;
}

/**
 * 「年額・はじめの1年半額」の案内カード（ホーム）
 * 続けてくれた人へのお礼として、1人1回・48時間だけ出す。急かす言い方はしない
 */
const WelcomeOfferCard: React.FC<WelcomeOfferCardProps> = ({
  recordedDays,
  paidIntro,
  regularPriceString,
  remainingLabel,
  onOpen,
  onDismiss,
}) => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const discount = paidIntro.discountLabel ? `${paidIntro.discountLabel}の` : '';

  return (
    <View
      style={[styles.card, { backgroundColor: themeColors.surface, borderColor: `${themeColors.primary}66` }]}
      accessibilityRole="summary"
    >
      <View style={styles.header}>
        <View style={[styles.headerIcon, { backgroundColor: `${themeColors.primary}20` }]}>
          <Ionicons name="gift-outline" size={18} color={themeColors.primary} />
        </View>
        <Text style={[styles.title, { color: themeColors.text.primary }]}>
          {recordedDays}日分の記録、ありがとうございます
        </Text>
      </View>
      <Text style={[styles.body, { color: themeColors.text.secondary }]}>
        これからも続けていけるように、年額プランを{paidIntro.periodLabel}だけ{discount}
        {paidIntro.priceString}でご案内します
        {regularPriceString ? `（通常${regularPriceString}/年）` : ''}。
      </Text>
      {remainingLabel && (
        <Text style={[styles.remaining, { color: themeColors.primary }]}>この案内は{remainingLabel}</Text>
      )}
      <View style={styles.actions}>
        <Pressable
          onPress={onDismiss}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <Text style={[styles.buttonText, { color: themeColors.text.secondary }]}>閉じる</Text>
        </Pressable>
        <Pressable
          onPress={onOpen}
          style={({ pressed }) => [styles.button, styles.primaryButton, { backgroundColor: themeColors.primary }, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <Text style={[styles.buttonText, styles.primaryButtonText, { color: themeColors.text.inverse }]}>くわしく見る</Text>
        </Pressable>
      </View>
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
  title: {
    ...textBase,
    flex: 1,
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
  },
  body: {
    ...textBase,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: fonts.family.regular,
  },
  remaining: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  button: {
    minWidth: 96,
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButton: {
    paddingHorizontal: spacing.lg,
  },
  buttonText: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
  },
  primaryButtonText: {
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.7,
  },
});

export default WelcomeOfferCard;
