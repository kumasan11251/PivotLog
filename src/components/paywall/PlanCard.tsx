import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

interface PlanCardProps {
  /** 「月額プラン」「年額プラン」 */
  name: string;
  /** 「¥980/月」 */
  priceLabel: string;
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
  notes = [],
  selected,
  disabled = false,
  onPress,
}) => {
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const accentColor = selected ? themeColors.primary : themeColors.border;

  return (
    <TouchableOpacity
      style={[
        styles.card,
        { borderColor: accentColor, backgroundColor: themeColors.surface },
        selected && styles.cardSelected,
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected, disabled }}
      accessibilityLabel={[name, priceLabel, ...notes].join('、')}
    >
      <View style={styles.radio}>
        <View style={[styles.radioOuter, { borderColor: accentColor }]}>
          {selected && <View style={[styles.radioInner, { backgroundColor: themeColors.primary }]} />}
        </View>
      </View>
      <View style={styles.info}>
        <Text style={[styles.name, { color: themeColors.text.primary }, textBase]}>{name}</Text>
        <Text style={[styles.price, { color: themeColors.text.primary }, textBase]}>{priceLabel}</Text>
        {notes.map((note) => (
          <Text key={note} style={[styles.note, { color: themeColors.primary }, textBase]}>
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
    borderWidth: 1,
    borderRadius: spacing.borderRadius.large,
    padding: spacing.lg,
  },
  cardSelected: {
    borderWidth: 2,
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
  name: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
  },
  price: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    marginTop: 2,
  },
  note: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    marginTop: 2,
  },
});

export default PlanCard;
