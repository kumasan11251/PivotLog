import { useCopy } from '../../i18n';
/**
 * 「今日の1枚」に添えるひとこと（書いても書かなくてもよい）
 *
 * - 写真のすぐ下に、枠のない小さめの文字で置く（4つめの問いに見せない）
 * - 解約後も、付けてある写真のひとことは直す・消すができる
 */
import React, { forwardRef, useCallback, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '../../contexts/ThemeContext';
import { DIARY_PHOTO_CAPTION_MAX } from '../../types/diaryPhoto';
import { fonts, getColors, spacing, textBase } from '../../theme';
import type { DiaryInputFieldRef } from './DiaryInputField';

interface Props {
  value: string;
  disabled: boolean;
  onChangeText: (text: string) => void;
  onFocus: () => void;
}

const DiaryPhotoCaption = forwardRef<DiaryInputFieldRef, Props>(({ value, disabled, onChangeText, onFocus }, ref) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);
  const inputRef = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const remaining = DIARY_PHOTO_CAPTION_MAX - value.length;

  const activate = useCallback(() => {
    if (!disabled) inputRef.current?.focus();
  }, [disabled]);

  useImperativeHandle(ref, () => ({
    focus: activate,
    blur: () => inputRef.current?.blur(),
    isFocused: () => inputRef.current?.isFocused() ?? false,
    measureInWindow: callback => inputRef.current?.measureInWindow(callback),
  }), [activate]);

  return (
    <View style={styles.container}>
      <TextInput
        ref={inputRef}
        style={[styles.input, { color: themeColors.text.primary }]}
        value={value}
        // 折り返しはするが改行は入れない（貼り付けた文の改行は空白にする）
        onChangeText={text => onChangeText(text.replace(/[\r\n]+/g, ' '))}
        onFocus={() => {
          setFocused(true);
          onFocus();
        }}
        onBlur={() => setFocused(false)}
        pointerEvents={focused ? 'auto' : 'none'}
        placeholder={t('caption')}
        placeholderTextColor={themeColors.text.placeholder}
        accessibilityLabel={t('captionLabel')}
        multiline
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
        maxLength={DIARY_PHOTO_CAPTION_MAX}
      />
      {focused && remaining <= 10 && (
        <Text style={[styles.count, { color: themeColors.text.secondary }]}>{t('chars', { n: remaining })}</Text>
      )}
      {/* 欄の上から始めた横スワイプで日付を移れるよう、押したときだけ入力に切り替える（日記の欄と同じ） */}
      {!focused && (
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={activate}
          disabled={disabled}
          pressRetentionOffset={8}
          accessible={false}
        />
      )}
    </View>
  );
});

DiaryPhotoCaption.displayName = 'DiaryPhotoCaption';

const styles = StyleSheet.create({
  container: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.sm,
  },
  input: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    lineHeight: 20,
    minHeight: 20,
    padding: 0,
    paddingTop: 0,
    paddingBottom: 0,
    ...textBase,
  },
  count: {
    alignSelf: 'flex-end',
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
});

export default DiaryPhotoCaption;
