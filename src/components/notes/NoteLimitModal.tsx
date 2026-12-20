import { NOTE_KIND_ICONS } from '../../constants/lifeNotes';
import { useCopy } from '../../i18n';
/**
 * NoteLimitModal - 無料プランで人生ノートの上限に達したときのカード
 *
 * 人生ノートタブの「＋」を押したときに、書くシートの代わりに出す。
 * 表示時に notes_limit_reached を記録し、ペイウォール閲覧（source=notes_limit / wish_limit）の分母にする。
 * 書いたものを消すことは勧めない（消さないと書けない、と感じさせないため）。
 */
import React, { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { logAnalyticsEvent } from '../../services/firebase/analytics';
import type { NoteKind } from '../../types/note';
import { FREE_NOTE_LIMITS } from '../../types/note';
import { getColors, fonts, spacing, textBase } from '../../theme';

interface NoteLimitModalProps {
  /** 上限に当たった区分。null なら閉じている */
  kind: NoteKind | null;
  onClose: () => void;
  onUpgrade: () => void;
}

const NoteLimitModal: React.FC<NoteLimitModalProps> = ({ kind, onClose, onUpgrade }) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);

  useEffect(() => {
    if (kind) logAnalyticsEvent('notes_limit_reached', { kind, from: 'notes_tab' });
  }, [kind]);

  return (
    <Modal visible={kind !== null} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('close')} />
        {kind && (
          <View style={[styles.card, { backgroundColor: themeColors.surface }]}>
            <View style={[styles.iconCircle, { backgroundColor: `${themeColors.primary}25` }]}>
              <Ionicons name={NOTE_KIND_ICONS[kind]} size={20} color={themeColors.primary} />
            </View>
            <Text style={[styles.title, { color: themeColors.text.primary }]}>
              {kind === 'wish' ? t('noteMoreWishes') : t('noteMoreInsights')}
            </Text>
            <Text style={[styles.description, { color: themeColors.text.secondary }]}>
              {t(kind === 'wish' ? 'noteWishLimit' : 'noteInsightLimit', { n: FREE_NOTE_LIMITS[kind] })}{'\n'}
              {kind === 'wish'
                ? t('noteUnlimitedWishes')
                : t('noteUnlimitedInsights')}
            </Text>
            <TouchableOpacity
              style={[styles.upgradeButton, { backgroundColor: themeColors.primary }]}
              onPress={onUpgrade}
              activeOpacity={0.8}
              accessibilityRole="button"
            >
              <Text style={[styles.upgradeButtonText, { color: themeColors.text.inverse }]}>{t('notePremium')}</Text>
              <Ionicons name="chevron-forward" size={16} color={themeColors.text.inverse} />
            </TouchableOpacity>
            <TouchableOpacity onPress={onClose} style={styles.closeButton} accessibilityRole="button">
              <Text style={[styles.closeText, { color: themeColors.text.secondary }]}>{t('close')}</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.padding.screen,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: spacing.borderRadius.large,
    padding: spacing.xl,
    alignItems: 'center',
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  title: {
    fontSize: fonts.size.body,
    fontFamily: fonts.family.bold,
    textAlign: 'center',
    ...textBase,
  },
  description: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    lineHeight: 21,
    textAlign: 'center',
    marginTop: spacing.sm,
    ...textBase,
  },
  upgradeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    alignSelf: 'stretch',
    marginTop: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: spacing.borderRadius.medium,
  },
  upgradeButtonText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  closeButton: {
    marginTop: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  closeText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    ...textBase,
  },
});

export default NoteLimitModal;
