import React, { useMemo } from 'react';
import { Platform, StyleSheet, Text, TextInput } from 'react-native';
import type { StyleProp, TextStyle } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { getColors } from '../../theme';

interface SelectableTextProps {
  style?: StyleProp<TextStyle>;
  children?: React.ReactNode;
  testID?: string;
}

/**
 * 子要素が文字列・数値だけなら1つの文字列にまとめる。
 * ネストした要素が混ざっている場合は null を返す
 */
const flattenToString = (children: React.ReactNode): string | null => {
  let result = '';
  let isPlain = true;
  React.Children.forEach(children, (child) => {
    if (!isPlain || child === null || child === undefined || typeof child === 'boolean') {
      return;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      result += String(child);
      return;
    }
    isPlain = false;
  });
  return isPlain ? result : null;
};

/**
 * 範囲選択してコピーできるテキスト（AIが生成した文章向け）
 *
 * - iOS: `<Text selectable>` は長押しで「コピー」（全文）しか出ないため、
 *   編集不可の複数行 TextInput で描き、標準の選択ハンドルで範囲を選べるようにする
 * - Android: `<Text selectable>` が最初から範囲選択に対応しているのでそのまま使う
 */
const SelectableText: React.FC<SelectableTextProps> = ({ style, children, testID }) => {
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const plainText = useMemo(() => flattenToString(children), [children]);

  if (Platform.OS === 'ios' && plainText !== null) {
    return (
      <TextInput
        // RN の iOS 複数行 TextInput は既定で paddingTop: 5 が入るため打ち消す（呼び出し側の style が優先）
        style={[styles.iosReset, style]}
        value={plainText}
        editable={false}
        multiline
        scrollEnabled={false}
        // iOS の TextInput は既定でタッチを親に譲らない。編集しないので譲り、
        // 文字の上から払っても画面の左右スワイプ・縦スクロールが効くようにする（範囲選択はネイティブ側なので影響しない）
        rejectResponderTermination={false}
        selectionColor={themeColors.primary}
        accessibilityLabel={plainText}
        testID={testID}
      />
    );
  }

  return (
    <Text selectable style={style} testID={testID}>
      {children}
    </Text>
  );
};

const styles = StyleSheet.create({
  iosReset: {
    paddingTop: 0,
    paddingBottom: 0,
    paddingHorizontal: 0,
  },
});

export default SelectableText;
