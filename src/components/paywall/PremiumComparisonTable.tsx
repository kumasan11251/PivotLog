import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { PAYWALL_COMPARISON_ROWS } from '../../constants/paywall';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

/**
 * 無料／プレミアムの比較表
 *
 * 「何がもらえるか」ではなく「今、何が足りないか」が一目で分かるように、
 * 無料の値とプレミアムの値を横に並べる。
 */
export const PremiumComparisonTable: React.FC = () => {
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);

  return (
    <View style={[styles.card, { backgroundColor: themeColors.surface }]}>
      <View style={[styles.row, styles.headerRow, { borderBottomColor: themeColors.border }]}>
        <View style={styles.labelCell} />
        <Text style={[styles.headerText, styles.freeCell, { color: themeColors.text.secondary }, textBase]}>
          無料
        </Text>
        <Text style={[styles.headerText, styles.premiumCell, { color: themeColors.primary }, textBase]}>
          プレミアム
        </Text>
      </View>
      {PAYWALL_COMPARISON_ROWS.map((row, index) => {
        const isLast = index === PAYWALL_COMPARISON_ROWS.length - 1;
        const isFreeUnavailable = row.free === '—';
        return (
          <View
            key={row.key}
            accessible
            accessibilityLabel={`${row.label}。無料は${isFreeUnavailable ? '利用できません' : row.free}、プレミアムは${row.premium}`}
            style={[
              styles.row,
              !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: themeColors.border },
            ]}
          >
            <Text style={[styles.labelText, styles.labelCell, { color: themeColors.text.primary }, textBase]}>
              {row.label}
            </Text>
            <Text
              style={[
                styles.valueText,
                styles.freeCell,
                { color: isFreeUnavailable ? themeColors.text.placeholder : themeColors.text.secondary },
                textBase,
              ]}
            >
              {row.free}
            </Text>
            <Text
              style={[styles.valueText, styles.premiumText, styles.premiumCell, { color: themeColors.primary }, textBase]}
            >
              {row.premium}
            </Text>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: spacing.borderRadius.large,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md + 2,
    paddingHorizontal: spacing.lg,
  },
  headerRow: {
    paddingVertical: spacing.sm + 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    textAlign: 'center',
  },
  labelCell: {
    flex: 1,
  },
  freeCell: {
    width: 64,
  },
  premiumCell: {
    width: 84,
  },
  labelText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
  },
  valueText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
  },
  premiumText: {
    fontFamily: fonts.family.bold,
  },
});

export default PremiumComparisonTable;
