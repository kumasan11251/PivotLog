import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { View, Text, Animated, StyleSheet } from 'react-native';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

interface HabitListHeaderProps {
  /** 見出し（例: 今日、やりとげたいこと） */
  title: string;
  /** 達成数（項目があるときだけ渡す） */
  count?: { completed: number; total: number };
  /** 見出しの下の補足文（操作の説明、またはつづいている日数）。常に一行だけ置く */
  hint: string;
  /** 全項目完了などで達成数・補足文をプライマリカラーにする */
  highlight?: boolean;
  /** 達成数の弾みアニメーション（省略時は動かない） */
  countScale?: Animated.Value;
  /** 補足文の入れ替わりアニメーション（省略時は動かない） */
  hintAnim?: Animated.Value;
  /** 達成数の右に置く要素（週次の開閉矢印など） */
  trailing?: React.ReactNode;
}

/**
 * 習慣カード上部の見出し。日次・週次で同じ構成（見出し＋達成数を1行、下に補足文）
 * 日付や期間は見出し・補足文で伝えるので、専用の行は置かない
 */
const HabitListHeader: React.FC<HabitListHeaderProps> = ({
  title,
  count,
  hint,
  highlight,
  countScale,
  hintAnim,
  trailing,
}) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const accent = highlight ? themeColors.primary : themeColors.text.secondary;
  return (
    <>
      <View style={styles.titleRow}>
        <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>{title}</Text>
        <View style={styles.titleTrailing}>
          {count && (
            <Animated.Text
              style={[styles.countLabel, { color: accent }, countScale && { transform: [{ scale: countScale }] }]}
            >
              {count.completed} / {count.total} {t('habitCompleted')}
            </Animated.Text>
          )}
          {trailing}
        </View>
      </View>
      <Animated.Text
        style={[
          styles.hint,
          { color: accent },
          hintAnim && {
            opacity: hintAnim,
            transform: [{ translateY: hintAnim.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
          },
        ]}
      >
        {hint}
      </Animated.Text>
    </>
  );
};

const styles = StyleSheet.create({
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  titleTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 0,
  },
  sectionTitle: {
    flexShrink: 1,
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  countLabel: {
    flexShrink: 0,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  hint: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    lineHeight: 18,
    marginBottom: spacing.md,
    ...textBase,
  },
});

export default HabitListHeader;
