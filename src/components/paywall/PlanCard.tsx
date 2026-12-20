import { useCopy } from '../../i18n';
import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

interface PlanCardProps {
  /** 「月額プラン」「年額プラン」 */
  name: string;
  /** 「¥980/月」 */
  priceLabel: string;
  /** 割引前の価格（打ち消し線で priceLabel の前に出す） */
  originalPriceLabel?: string | null;
  /** トライアル・割引などの補足（プライマリカラーで小さく表示） */
  notes?: string[];
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}

/**
 * ペイウォールのプラン選択カード（ラジオボタン相当）
 */
export const PlanCard: React.FC<PlanCardProps> = ({
  name,
  priceLabel,
  originalPriceLabel = null,
  notes = [],
  selected,
  disabled = false,
  onPress,
}) => {
  const { english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const accent = isDark ? themeColors.primary : '#47654F';
  const accentColor = selected ? accent : themeColors.border;

  return (
    <TouchableOpacity
      style={[
        styles.card,
        { borderColor: accentColor, backgroundColor: themeColors.surface },
        selected && { backgroundColor: isDark ? '#253128' : '#EFF5EE' },
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected, disabled }}
      accessibilityLabel={[
        name,
        originalPriceLabel ? (english ? `Usually ${originalPriceLabel}` : `通常${originalPriceLabel}のところ`) : null,
        priceLabel,
        ...notes,
      ]
        .filter(Boolean)
        .join(english ? ', ' : '、')}
    >
      <View style={styles.radio}>
        <View style={[styles.radioOuter, { borderColor: accentColor }]}>
          {selected && <View style={[styles.radioInner, { backgroundColor: accent }]} />}
        </View>
      </View>
      <View style={styles.info}>
        <View style={styles.summary}>
          <Text style={[styles.name, { color: themeColors.text.primary }, textBase]}>{name}</Text>
          <View style={styles.priceRow}>
            {originalPriceLabel && (
              <Text style={[styles.originalPrice, { color: themeColors.text.secondary }, textBase]}>
                {originalPriceLabel}
              </Text>
            )}
            <Text style={[styles.price, { color: themeColors.text.primary }, textBase]}>{priceLabel}</Text>
          </View>
        </View>
        {notes.map((note) => (
          <Text key={note} style={[styles.note, { color: accent }, textBase]}>
            {note}
          </Text>
        ))}
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: spacing.borderRadius.large,
    padding: spacing.lg,
  },
  radio: {
    marginRight: spacing.md,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  info: {
    flex: 1,
  },
  summary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: spacing.sm,
  },
  name: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
  },
  priceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.sm,
    marginTop: 2,
  },
  originalPrice: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textDecorationLine: 'line-through',
  },
  price: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
  },
  note: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    marginTop: 2,
  },
});

export default PlanCard;
