import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, textBase, getColors } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

/** 候補チップに必要な最小の形（日次の HabitItem・週次の WeeklyGoal の両方が満たす） */
export interface SuggestionItem {
  id: string;
  title: string;
}

interface ChipProps {
  label: string;
  onPress: () => void;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  selected?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  /** 控えめな見た目（小さめ・文字とアイコンを薄く）。候補の一覧で使い、本文の項目より目立たせない */
  subtle?: boolean;
}

/**
 * 候補や選択肢を並べるための丸いチップ
 * 日次の「最近の項目から」と、週次の「先週の目標から」「続ける／終える」で同じ見た目を使う
 */
export const SuggestionChip: React.FC<ChipProps> = ({
  label,
  onPress,
  icon,
  selected,
  disabled,
  accessibilityLabel,
  subtle = false,
}) => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected ? `${themeColors.primary}1A` : themeColors.surface,
          borderColor: selected ? themeColors.primary : themeColors.border,
        },
        !icon && styles.chipNoIcon,
        subtle && styles.chipSubtle,
        (pressed || disabled) && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: !!selected, disabled: !!disabled }}
    >
      {icon && (
        <Ionicons
          name={icon}
          size={subtle ? 14 : 16}
          color={subtle && !selected ? themeColors.text.secondary : themeColors.primary}
        />
      )}
      <Text
        style={[
          styles.chipText,
          { color: subtle && !selected ? themeColors.text.secondary : themeColors.text.primary },
          !!icon && styles.chipTextWithIcon,
          subtle && styles.chipTextSubtle,
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
};

interface HabitSuggestionsProps<T extends SuggestionItem> {
  /** 見出し（例: 最近の項目から） */
  label: string;
  items: T[];
  onPressItem: (item: T) => void;
  /** 指定すると「すべて追加」を右上に出す（候補が2つ以上のとき） */
  onAddAll?: () => void;
  /** 見出し行の右端に置く要素（習慣リストの「＋」ボタン） */
  accessory?: React.ReactNode;
  /** 強調表示する候補（週次で「どう扱うか」を選んでいる最中の候補） */
  selectedId?: string | null;
  /** チップの読み上げ名（既定は「〜を追加」） */
  itemAccessibilityLabel?: (item: T) => string;
  /**
   * チップ左のアイコン（既定は「＋」＝押すとすぐ追加）
   * 押しても追加されず選択肢が開く週次では、「＋」だと挙動が食い違うので別のアイコンを渡す
   */
  itemIcon?: (item: T) => React.ComponentProps<typeof Ionicons>['name'];
  /**
   * 選択中の候補（selectedId と一致）をチップの代わりにその場で描く（週次の「全文＋追加する／選ばない」カード）。
   * 候補と選択肢が離れないよう、一覧の中の同じ位置に一行まるごと使って出す
   */
  renderSelected?: (item: T) => React.ReactNode;
}

/**
 * 引き継ぎ候補のセクション（見出し＋チップ）
 * カードの最下段（HabitList の footer）に置く。余白は置き場所側で決めるので、ここでは外側の余白を持たない
 */
function HabitSuggestions<T extends SuggestionItem>({
  label,
  items,
  onPressItem,
  onAddAll,
  accessory,
  selectedId,
  itemAccessibilityLabel,
  itemIcon,
  renderSelected,
}: HabitSuggestionsProps<T>) {
  const { t, english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  if (items.length === 0) return null;
  return (
    <View>
      <View style={styles.header}>
        <Text style={[styles.title, { color: themeColors.text.secondary }]}>{label}</Text>
        {accessory}
      </View>
      <View style={styles.chips}>
        {items.map((item) => {
          const selected = selectedId === item.id;
          if (selected && renderSelected) {
            return (
              <View key={item.id} style={styles.selectedSlot}>
                {renderSelected(item)}
              </View>
            );
          }
          return (
            <SuggestionChip
              key={item.id}
              label={item.title}
              icon={itemIcon ? itemIcon(item) : 'add'}
              selected={selected}
              onPress={() => onPressItem(item)}
              subtle
              accessibilityLabel={itemAccessibilityLabel ? itemAccessibilityLabel(item) : (english ? `Add ${item.title}` : `${item.title}を追加`)}
            />
          );
        })}
      </View>
      {/* 「すべて追加」は候補の下に置く（見出し行の右端は「＋」に譲る） */}
      {onAddAll && items.length > 1 && (
        <Pressable
          onPress={onAddAll}
          hitSlop={8}
          style={styles.addAllButton}
          accessibilityRole="button"
          accessibilityLabel={t('addAllGoals')}
        >
          <Text style={[styles.addAll, { color: themeColors.text.secondary }]}>{t('addAllGoals')}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  title: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
  addAllButton: {
    alignSelf: 'flex-start',
    marginTop: spacing.md,
  },
  addAll: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textDecorationLine: 'underline',
    ...textBase,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  // 選択中の候補はチップ列の中で一行まるごと使う
  selectedSlot: {
    width: '100%',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: spacing.borderWidth,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.sm,
    paddingRight: spacing.md,
    maxWidth: '100%',
  },
  chipNoIcon: {
    paddingLeft: spacing.md,
  },
  // 候補の一覧用: ひとまわり小さく、本文の項目より一段控える
  chipSubtle: {
    paddingVertical: 6,
    borderRadius: 16,
  },
  chipText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    flexShrink: 1,
    ...textBase,
  },
  chipTextWithIcon: {
    marginLeft: spacing.xs,
  },
  chipTextSubtle: {
    fontSize: fonts.size.labelSmall,
  },
  pressed: {
    opacity: 0.7,
  },
});

export default HabitSuggestions;
