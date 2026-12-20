import { useCopy } from '../../i18n';
import React, { useMemo } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { fonts, spacing, textBase, getColors } from '../../theme';

interface ReminderSuggestionCardProps {
  /** 通知の許可・設定中 */
  busy: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}

/**
 * 「毎晩のお知らせ」提案カード（ホーム）
 * リマインダーは既定オフで、設定の奥からしか有効にできなかった。
 * 最初の記録を書いたあとに一度だけ、OS の許可ダイアログの前にこのカードで意向を聞く
 */
const ReminderSuggestionCard: React.FC<ReminderSuggestionCardProps> = ({ busy, onAccept, onDismiss }) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = useMemo(() => getColors(isDark), [isDark]);

  return (
    <View
      style={[styles.card, { backgroundColor: themeColors.surface, borderColor: `${themeColors.primary}66` }]}
      accessibilityRole="summary"
    >
      <View style={styles.header}>
        <View style={[styles.headerIcon, { backgroundColor: `${themeColors.primary}20` }]}>
          <Ionicons name="notifications-outline" size={18} color={themeColors.primary} />
        </View>
        <Text style={[styles.title, { color: themeColors.text.primary }]}>{t('inviteTime')}</Text>
      </View>
      <Text style={[styles.body, { color: themeColors.text.secondary }]}>
        {t('inviteHelp')}
      </Text>
      <View style={styles.actions}>
        <Pressable
          onPress={onDismiss}
          disabled={busy}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <Text style={[styles.buttonText, { color: themeColors.text.secondary }]}>{t('laterReminder')}</Text>
        </Pressable>
        <Pressable
          onPress={onAccept}
          disabled={busy}
          style={({ pressed }) => [styles.button, styles.primaryButton, { backgroundColor: themeColors.primary }, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          {busy ? (
            <ActivityIndicator size="small" color={themeColors.text.inverse} />
          ) : (
            <Text style={[styles.buttonText, styles.primaryButtonText, { color: themeColors.text.inverse }]}>{t('enableReminder')}</Text>
          )}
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

export default ReminderSuggestionCard;
