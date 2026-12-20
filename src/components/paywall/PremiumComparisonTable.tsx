import { useCopy } from '../../i18n';
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { EN_COMPARISON_ROWS, PAYWALL_COMPARISON_ROWS, type PaywallFeatureKey } from '../../constants/paywall';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

/**
 * 無料／プレミアムの比較表
 *
 * 「何がもらえるか」ではなく「今、何が足りないか」が一目で分かるように、
 * 無料の値とプレミアムの値を横に並べる。
 */
export const PremiumComparisonTable = ({ feature }: { feature?: PaywallFeatureKey }) => {
  const { english } = useCopy();
  const priority = feature && ['notes', 'cover', 'perspective'].includes(feature)
    ? [feature, 'notes', 'cover', 'perspective']
    : feature ? [feature] : [];
  const rank = (key: PaywallFeatureKey) => priority.includes(key) ? priority.indexOf(key) : priority.length;
  const rows = [...(english ? EN_COMPARISON_ROWS : PAYWALL_COMPARISON_ROWS)].sort((a, b) => rank(a.key) - rank(b.key));
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const accent = isDark ? themeColors.primary : '#47654F';

  return (
    <View style={[styles.card, { backgroundColor: themeColors.surface }]}>
      <View style={[styles.row, styles.headerRow, { borderBottomColor: themeColors.border }]}>
        <View style={styles.labelCell} />
        <Text style={[styles.headerText, styles.freeCell, { color: themeColors.text.secondary }, textBase]}>
          {english ? 'Free' : '無料'}
        </Text>
        <Text style={[styles.headerText, styles.premiumCell, { color: accent }, textBase]}>
          {english ? 'Premium' : 'プレミアム'}
        </Text>
      </View>
      {rows.map((row, index) => {
        const isLast = index === rows.length - 1;
        const isFreeUnavailable = row.free === '—';
        return (
          <View
            key={row.key}
            accessible
            accessibilityLabel={(english ? `${row.label}. Free: ${isFreeUnavailable ? 'Not included' : row.free}. Premium: ${row.premium}` : `${row.label}。無料は${isFreeUnavailable ? '利用できません' : row.free}、プレミアムは${row.premium}`)}
            style={[
              styles.row,
              row.key === feature && { backgroundColor: `${accent}10` },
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
              style={[styles.valueText, styles.premiumText, styles.premiumCell, { color: accent }, textBase]}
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
