import { useCopy } from '../../i18n';
/**
 * WeeklyInsightCard - 週次インサイト詳細表示カード
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, getColors, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import { InsightPatternCard } from './InsightPatternCard';
import type { WeeklyInsightData } from '../../types/weeklyInsight';
import SelectableText from '../common/SelectableText';

// サマリーの背景色
const SUMMARY_BG = {
  light: '#F9F9F9',
  dark: '#1A1A1A',
} as const;

interface WeeklyInsightCardProps {
  insight: WeeklyInsightData;
  /** 再生成コールバック */
  onRegenerate?: () => void;
  /** 再生成可能かどうか */
  canRegenerate?: boolean;
  /** 再生成中かどうか */
  isRegenerating?: boolean;
  /** プレミアムユーザーかどうか */
  isPremium?: boolean;
  /** false のとき縦スクロールを止める（画面の左右スワイプ中の上下の揺れを防ぐ） */
  scrollEnabled?: boolean;
}

export const WeeklyInsightCard: React.FC<WeeklyInsightCardProps> = ({
  insight,
  onRegenerate,
  canRegenerate = false,
  isRegenerating = false,
  isPremium = false,
  scrollEnabled = true,
}) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const summaryBgColor = isDark ? SUMMARY_BG.dark : SUMMARY_BG.light;
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  // 再生成ボタン押下時
  const handleRegeneratePress = () => {
    if (!isPremium) {
      onRegenerate?.();
      return;
    }
    setShowConfirmModal(true);
  };

  // 再生成確認
  const handleConfirmRegenerate = () => {
    setShowConfirmModal(false);
    onRegenerate?.();
  };

  return (
    <ScrollView
      style={styles.container}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.contentContainer}
      scrollEnabled={scrollEnabled}
    >
      {/* 再生成確認モーダル */}
      <Modal
        visible={showConfirmModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowConfirmModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { backgroundColor: themeColors.surface }]}>
            <Text style={[styles.modalTitle, { color: themeColors.text.primary }]}>
              {t('regenerateTitle')}
            </Text>
            <Text style={[styles.modalMessage, { color: themeColors.text.secondary }]}>
              {t('redoWeek')}
            </Text>
            <View style={styles.modalButtons}>
              <TouchableOpacity
                onPress={() => setShowConfirmModal(false)}
                style={[styles.modalButton, styles.modalButtonCancel]}
              >
                <Text style={[styles.modalButtonText, { color: themeColors.text.secondary }]}>
                  {t('cancel')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleConfirmRegenerate}
                style={[styles.modalButton, styles.modalButtonConfirm, { backgroundColor: themeColors.primary }]}
              >
                <Text style={[styles.modalButtonText, { color: themeColors.text.inverse }]}>
                  {t('regenerate')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* サマリー */}
      <View style={[styles.summaryContainer, { backgroundColor: summaryBgColor }]}>
        <SelectableText style={[styles.summaryText, { color: themeColors.text.primary }]}>
          {insight.summary}
        </SelectableText>
      </View>

      {/* パターン一覧 */}
      <View style={styles.patternsSection}>
        <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
          {t('patterns')}
        </Text>
        {insight.patterns.map((pattern, index) => (
          <InsightPatternCard key={index} pattern={pattern} />
        ))}
      </View>

      {/* 問いかけ */}
      <View style={[styles.questionContainer, { backgroundColor: `${themeColors.primary}15`, borderColor: themeColors.primary }]}>
        <View style={styles.questionHeader}>
          <Ionicons name="chatbubble-ellipses" size={18} color={themeColors.primary} />
          <Text style={[styles.questionLabel, { color: themeColors.text.primary }]}>
            {t('weekQuestion')}
          </Text>
        </View>
        <SelectableText style={[styles.questionText, { color: themeColors.text.primary }]}>
          {insight.question}
        </SelectableText>
      </View>

      {/* 再生成: 読み終えた位置に控えめなテキストボタンとして置く（見出し・期間・日数は週ストリップに集約） */}
      {canRegenerate && onRegenerate && !isRegenerating && (
        <TouchableOpacity
          onPress={handleRegeneratePress}
          style={styles.regenerateFooter}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={t('regenA11y')}
        >
          <Ionicons name="refresh-outline" size={16} color={themeColors.text.secondary} />
          <Text style={[styles.regenerateFooterText, { color: themeColors.text.secondary }]}>
            {t('fresh')}
          </Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  summaryContainer: {
    padding: spacing.md,
    borderRadius: 12,
    marginBottom: spacing.xl,
  },
  summaryText: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },
  patternsSection: {
    marginBottom: spacing.xl,
  },
  sectionTitle: {
    fontSize: 16,
    fontFamily: fonts.family.bold,
    fontWeight: '500',
    marginBottom: spacing.md,
  },
  questionContainer: {
    padding: spacing.md,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: spacing.md,
  },
  questionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  questionLabel: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.bold,
    fontWeight: '500',
    marginLeft: spacing.xs,
  },
  questionText: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },
  regenerateFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginTop: spacing.xs,
  },
  regenerateFooterText: {
    ...textBase,
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    marginLeft: spacing.xs,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  modalContent: {
    width: '100%',
    maxWidth: 320,
    borderRadius: 16,
    padding: spacing.lg,
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: fonts.family.bold,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  modalMessage: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    textAlign: 'center',
    marginBottom: spacing.lg,
    lineHeight: 20,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  modalButton: {
    flex: 1,
    paddingVertical: spacing.sm,
    borderRadius: 8,
    alignItems: 'center',
  },
  modalButtonCancel: {
    backgroundColor: 'transparent',
  },
  modalButtonConfirm: {
    // backgroundColor is set dynamically
  },
  modalButtonText: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
  },
});
