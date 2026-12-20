import { useCopy } from '../../i18n';
/**
 * WeeklyInsightCardV2 - 週次インサイトV2詳細表示カード
 * 3セクション構成：意図追跡 + パターン + アクション
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, getColors, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import { IntentionToActionCard } from './IntentionToActionCard';
import { InsightPatternCard } from './InsightPatternCard';
import { ActionSuggestionCard } from './ActionSuggestionCard';
import type { WeeklyInsightDataV2 } from '../../types/weeklyInsight';

interface WeeklyInsightCardV2Props {
  insight: WeeklyInsightDataV2;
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

type SectionIconName = React.ComponentProps<typeof Ionicons>['name'];

export const WeeklyInsightCardV2: React.FC<WeeklyInsightCardV2Props> = ({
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
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  // 意図追跡で達成があるかどうか
  const hasAchievements = insight.intentionToAction.achieved.length > 0;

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

  const renderSectionHeader = (icon: SectionIconName, title: string) => (
    <View style={styles.sectionHeader}>
      <Ionicons name={icon} size={18} color={themeColors.primary} />
      <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
        {title}
      </Text>
    </View>
  );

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

      {/* セクション1: 想いを行動に変えた瞬間（達成がある場合のみ） */}
      {hasAchievements && (
        <View style={styles.section}>
          {renderSectionHeader('leaf', t('takingAction'))}
          <IntentionToActionCard intentionToAction={insight.intentionToAction} />
        </View>
      )}

      {/* セクション2: 発見されたパターン */}
      <View style={styles.section}>
        {renderSectionHeader('bulb', t('foundPatterns'))}
        {insight.patterns.map((pattern, index) => (
          <InsightPatternCard
            key={index}
            pattern={pattern}
            isLast={index === insight.patterns.length - 1}
          />
        ))}
      </View>

      {/* セクション3: 来週へのアクション */}
      <View style={styles.section}>
        {renderSectionHeader('rocket', t('nextWeekHeading'))}
        <ActionSuggestionCard actionSuggestion={insight.actionSuggestion} />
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
  section: {
    marginBottom: spacing.xl + spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  sectionTitle: {
    fontSize: 16,
    fontFamily: fonts.family.bold,
    fontWeight: '600',
    marginLeft: spacing.sm,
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
