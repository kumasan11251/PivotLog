import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { Text, StyleSheet, TouchableOpacity, View } from 'react-native';
import { getColors, fonts, spacing, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';

interface AIReflectionButtonProps {
  onPress: () => void;
  disabled?: boolean;
  /** 今月の残り回数（無制限の場合はnull） */
  remainingThisMonth?: number | null;
  /** プレミアムユーザーかどうか */
  isPremium?: boolean;
  /** 利用制限に達しているかどうか */
  isLimitReached?: boolean;
  /** 機能がロックされているか（プレミアム専用） */
  isFeatureLocked?: boolean;
  /** エラーメッセージ（エラー時に表示） */
  errorMessage?: string | null;
  /** リトライ可能かどうか（falseの場合はリトライボタンを無効化） */
  retryable?: boolean;
}

/**
 * AIリフレクション取得ボタン
 * 日記入力後にPivotLogからの気づきを受け取るためのボタン
 */
const AIReflectionButton: React.FC<AIReflectionButtonProps> = ({
  onPress,
  disabled = false,
  remainingThisMonth,
  isPremium = false,
  isLimitReached = false,
  isFeatureLocked = false,
  errorMessage,
  retryable = true,
}) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);

  // ボタンの無効状態を決定（isFeatureLocked時はタップ可能にする、retryable=falseの場合も無効化）
  const isButtonDisabled = isFeatureLocked
    ? disabled
    : disabled || isLimitReached || (!!errorMessage && !retryable);

  // 日記が空のまま上限に達している状態。まだ何も書いていない人に上限の話を先に出さない
  const isEmptyWhileLimited = disabled && isLimitReached && !errorMessage;

  // ボタンテキスト（初回生成のみ表示されるので、再生成関連のテキストは不要）
  const buttonText = useMemo(() => {
    if (errorMessage) {
      return retryable ? t('retryAI') : t('generationFailed');
    }
    if (isLimitReached && !disabled) {
      return t('limitReached');
    }
    return t('getInsight');
  }, [disabled, isLimitReached, errorMessage, retryable, t]);

  const buttonBackgroundColor = isButtonDisabled
    ? themeColors.border
    : `${themeColors.primary}20`;

  const buttonBorderColor = isButtonDisabled
    ? themeColors.border
    : themeColors.primary;

  // ヒントテキストを決定
  const hintText = useMemo(() => {
    // 日記が空で上限にも達しているとき（無料）は、やわらかく事実だけ添える
    if (isEmptyWhileLimited && !isPremium) {
      return t('limitFree');
    }
    // 日記未入力時は無料・プレミアム問わずヒントを表示
    if (disabled) {
      return t('writeFirst');
    }

    if (isFeatureLocked) {
      return null;
    }

    // 残り回数の表示（無料ユーザーのみ）
    if (!isPremium && remainingThisMonth !== null && remainingThisMonth !== undefined) {
      if (remainingThisMonth <= 0) {
        return t('premiumDaily');
      }
      return t('aiRemaining', { n: remainingThisMonth });
    }

    return null;
  }, [disabled, isPremium, remainingThisMonth, isFeatureLocked, isEmptyWhileLimited, t]);

  return (
    <View style={styles.container}>
      {errorMessage && (
        <Text style={[styles.errorText, { color: themeColors.error }]}>
          {errorMessage}
        </Text>
      )}
      <TouchableOpacity
        style={[
          styles.button,
          {
            backgroundColor: buttonBackgroundColor,
            borderColor: buttonBorderColor,
          },
        ]}
        onPress={onPress}
        disabled={isButtonDisabled}
        activeOpacity={0.7}
      >
        <View style={styles.leftSection}>
          <Text style={styles.icon}>✨</Text>
        </View>
        <View style={styles.centerSection}>
          <Text
            style={[
              styles.buttonText,
              { color: themeColors.primary },
              isButtonDisabled && { color: themeColors.text.secondary },
            ]}
          >
            {buttonText}
          </Text>
          {isFeatureLocked && !isEmptyWhileLimited && (
            <View style={[styles.proBadge, { backgroundColor: themeColors.primary }]}>
              <Text style={styles.proBadgeText}>PRO</Text>
            </View>
          )}
        </View>
        <View style={styles.rightSection} />
      </TouchableOpacity>

      {hintText && (
        <Text style={[styles.hintText, { color: themeColors.text.secondary }]}>
          {hintText}
        </Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginTop: spacing.lg,
    marginHorizontal: spacing.padding.screen,
  },
  button: {
    borderRadius: spacing.borderRadius.medium,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  leftSection: {
    flex: 1,
    alignItems: 'flex-end',
    paddingRight: spacing.sm,
  },
  centerSection: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rightSection: {
    flex: 1,
  },
  icon: {
    fontSize: 18,
  },
  buttonText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  proBadge: {
    marginLeft: spacing.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  proBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  hintText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    marginTop: spacing.sm,
    ...textBase,
  },
  errorText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    marginBottom: spacing.sm,
    ...textBase,
  },
});

export default AIReflectionButton;
