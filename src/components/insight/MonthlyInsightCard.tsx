import { monthYear } from '../../i18n/dates';
import { useCopy } from '../../i18n';
/**
 * MonthlyInsightCard - 月次インサイト詳細表示カード（新構造対応）
 *
 * 週間インサイトとの差別化：
 * - 人生の中のこの月（Life Context）
 * - 月のストーリーライン（Narrative Arc）
 * - 価値観の発見（Value Discovery）
 * - 未来の自分への手紙（Letter to Future Self）
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fonts, spacing, getColors, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import { MonthlyHighlightCard } from './MonthlyHighlightCard';
import type { MonthlyInsightData, StorylineMood } from '../../types/monthlyInsight';
import SelectableText from '../common/SelectableText';

// スタイル用の固定カラー
const COLORS = {
  // 基本
  improvement: '#10B981',
  challenge: '#6366F1',
  highlight: '#F59E0B',
  // ストーリーライン
  storylineConnector: '#D1D5DB',
  // 手紙セクション
  letterAccent: '#6366F1',
  letterRuleLight: '#E8E8F0',
  letterRuleDark: '#2A3550',
} as const;

// ムードに対応するアイコンと色
const MOOD_CONFIG: Record<StorylineMood, { icon: keyof typeof Ionicons.glyphMap; color: string }> = {
  busy: { icon: 'time-outline', color: '#EF4444' },
  peaceful: { icon: 'leaf-outline', color: '#10B981' },
  challenging: { icon: 'fitness-outline', color: '#F59E0B' },
  growing: { icon: 'trending-up-outline', color: '#8B5CF6' },
  joyful: { icon: 'happy-outline', color: '#EC4899' },
  reflective: { icon: 'bulb-outline', color: '#6366F1' },
};

interface MonthlyInsightCardProps {
  insight: MonthlyInsightData;
  /** 再生成コールバック */
  onRegenerate?: () => void;
  /** 再生成可能かどうか */
  canRegenerate?: boolean;
  /** false のとき縦スクロールを止める（画面の左右スワイプ中の上下の揺れを防ぐ） */
  scrollEnabled?: boolean;
}

/**
 * 日付範囲を読みやすい形式に変換
 */
function formatDateRange(startDate: string, _endDate: string): string {
  const [startYear, startMonth] = startDate.split('-').map(Number);
  return `${startYear}年${startMonth}月`;
}

export const MonthlyInsightCard: React.FC<MonthlyInsightCardProps> = ({
  insight,
  onRegenerate,
  canRegenerate = false,
  scrollEnabled = true,
}) => {
  const { t, english, locale } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  // 再生成ボタン押下時
  const handleRegeneratePress = () => {
    setShowConfirmModal(true);
  };

  // 再生成確認
  const handleConfirmRegenerate = () => {
    setShowConfirmModal(false);
    onRegenerate?.();
  };

  const letterRuleColor = isDark ? COLORS.letterRuleDark : COLORS.letterRuleLight;
  const quoteContainerStyle = isDark ? styles.quoteContainerDark : styles.quoteContainerLight;

  // 新構造かどうかを判定（lifeContextSummaryがあれば新構造）
  const isNewStructure = !!insight.lifeContextSummary;

  // サマリーテキスト（後方互換性対応）
  const summaryText = insight.lifeContextSummary || insight.summary || '';

  // --- 手紙セクション用ヘルパー関数 ---

  /** ヘッダーテキスト生成（例: 「1年後の自分へ -- 2025年1月の手紙」） */
  const formatLetterHeader = (): string => {
    const [startYear, startMonth] = insight.monthStartDate.split('-').map(Number);
    if (english) return t('letterDate', { date: monthYear(startYear, startMonth, locale) });
    return `1年後の自分へ ── ${startYear}年${startMonth}月の手紙`;
  };

  /** 差出人検出用の正規表現 */
  const senderPattern = /(\d{4}年\d{1,2}月の[自分あなた私わたし]+より)[。\s]*$/m;
  // 英語の手紙は「Me in December 2026」のような短い署名で終わる（文として続く行は拾わない）
  const fallbackSenderPattern = /^(?:.{1,30}より[。\s]*|[—–-]?\s*(?:Me|You|Yours|Love|With)\b[^.!?]{0,40}\b\d{4}\.?)$/;

  /** 本文を改行で分割し、罫線付き段落としてレンダリング */
  const renderLetterLines = (text: string): React.ReactNode => {
    // 差出人行を除外したテキストを取得
    const senderMatch = text.match(senderPattern);
    let bodyText = text;
    if (senderMatch) {
      bodyText = text.slice(0, senderMatch.index).trimEnd();
    } else {
      const lines = text.split('\n').filter(l => l.trim());
      const lastLine = lines[lines.length - 1]?.trim() || '';
      if (fallbackSenderPattern.test(lastLine)) {
        bodyText = lines.slice(0, -1).join('\n').trimEnd();
      }
    }

    // 空行をフィルタリング
    const lines = bodyText.split('\n').filter(l => l.trim());

    // 改行なし・1行のみ・20行超の場合は罫線なしで通常表示
    if (lines.length <= 1 || lines.length > 20) {
      return (
        <SelectableText style={[styles.letterBodyText, { color: themeColors.text.primary }]}>
          {bodyText}
        </SelectableText>
      );
    }

    return lines.map((line, idx) => (
      <View
        key={idx}
        style={[
          styles.letterLine,
          idx < lines.length - 1 && {
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: letterRuleColor,
          },
        ] as ViewStyle[]}
      >
        <SelectableText style={[styles.letterBodyText, { color: themeColors.text.primary }]}>
          {line.trim()}
        </SelectableText>
      </View>
    ));
  };

  /** 差出人を正規表現で抽出し、右寄せ表示 */
  const renderLetterFooter = (text: string): React.ReactNode => {
    const senderMatch = text.match(senderPattern);
    if (senderMatch) {
      return (
        <SelectableText style={[styles.letterSender, { color: themeColors.text.secondary }]}>
          {senderMatch[1]}
        </SelectableText>
      );
    }
    // フォールバック: 最終行が短く「より」で終わる場合
    const lines = text.split('\n').filter(l => l.trim());
    const lastLine = lines[lines.length - 1]?.trim() || '';
    if (fallbackSenderPattern.test(lastLine)) {
      return (
        <SelectableText style={[styles.letterSender, { color: themeColors.text.secondary }]}>
          {lastLine.replace(/[。\s]+$/, '')}
        </SelectableText>
      );
    }
    return null;
  };

  return (
    <ScrollView
      style={styles.container}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.contentContainer}
      scrollEnabled={scrollEnabled}
    >
      {/* ヘッダー */}
      <View style={styles.header}>
        <View style={[styles.iconContainer, { backgroundColor: `${themeColors.primary}20` }]}>
          <Ionicons name="calendar" size={24} color={themeColors.primary} />
        </View>
        <View style={styles.headerText}>
          <Text style={[styles.title, { color: themeColors.text.primary }]}>
            {t('monthlyTitle')}
          </Text>
          <Text style={[styles.dateRange, { color: themeColors.text.secondary }]}>
            {english ? new Date(insight.monthStartDate + 'T12:00:00').toLocaleDateString(locale, { year: 'numeric', month: 'long' }) : formatDateRange(insight.monthStartDate, insight.monthEndDate)}
          </Text>
        </View>
        {/* 再生成ボタン */}
        {canRegenerate && onRegenerate && (
          <TouchableOpacity
            onPress={handleRegeneratePress}
            style={styles.regenerateButton}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Text style={[styles.regenerateIcon, { color: themeColors.text.secondary }]}>
              ↻
            </Text>
          </TouchableOpacity>
        )}
        <View style={[styles.entryCountBadge, { backgroundColor: themeColors.primary }]}>
          <Text style={[styles.entryCountText, { color: themeColors.text.inverse }]}>
            {t('entryDays', { count: insight.entryCount })}
          </Text>
        </View>
      </View>

      {/* セクション1: 人生の中のこの月 */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="hourglass-outline" size={18} color={themeColors.primary} />
          <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
            {t('lifeMonth')}
          </Text>
        </View>
        <View style={[styles.lifeContextContainer, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
          <SelectableText style={[styles.summaryText, { color: themeColors.text.primary }]}>
            {summaryText}
          </SelectableText>
        </View>
      </View>

      {/* セクション2: 月のストーリーライン（新構造のみ・3時期） */}
      {isNewStructure && insight.storyline && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="git-branch-outline" size={18} color={themeColors.primary} />
            <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
              {t('storyMonth')}
            </Text>
          </View>
          <View style={styles.storylineContainer}>
            {/* Beginning/Opening - 月初 (後方互換性: openingもサポート) */}
            <StorylinePhaseItem
              phase={insight.storyline.beginning || (insight.storyline as unknown as { opening?: typeof insight.storyline.beginning }).opening}
              label={t('earlyIcon')}
              sublabel={t('early')}
              isLast={false}
              themeColors={themeColors}
              isDark={isDark}
            />
            {/* Middle/Development - 月中 (後方互換性: developmentもサポート) */}
            <StorylinePhaseItem
              phase={insight.storyline.middle || (insight.storyline as unknown as { development?: typeof insight.storyline.middle }).development}
              label={t('midIcon')}
              sublabel={t('mid')}
              isLast={false}
              themeColors={themeColors}
              isDark={isDark}
            />
            {/* End/Conclusion - 月末 (後方互換性: conclusionもサポート) */}
            <StorylinePhaseItem
              phase={insight.storyline.end || (insight.storyline as unknown as { conclusion?: typeof insight.storyline.end }).conclusion}
              label={t('lateIcon')}
              sublabel={t('late')}
              isLast={true}
              themeColors={themeColors}
              isDark={isDark}
            />
          </View>
        </View>
      )}

      {/* セクション3: 価値観の発見（新構造のみ） */}
      {isNewStructure && insight.valueDiscovery && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="heart-outline" size={18} color="#EC4899" />
            <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
              {t('values')}
            </Text>
          </View>

          {/* 主要な価値観（パーセンテージ・プログレスバー廃止） */}
          <View style={[styles.primaryValueContainer, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
            <View style={styles.primaryValueHeader}>
              <View style={styles.primaryValueRank}>
                <Text style={[styles.rankNumber, { color: themeColors.primary }]}>1</Text>
              </View>
              <SelectableText style={[styles.primaryValueName, { color: themeColors.text.primary }]}>
                {insight.valueDiscovery.primaryValue.name}
              </SelectableText>
            </View>
            <SelectableText style={[styles.primaryValueInsight, { color: themeColors.text.primary }]}>
              {insight.valueDiscovery.primaryValue.insight}
            </SelectableText>
            {insight.valueDiscovery.primaryValue.evidence.length > 0 && (
              <View style={styles.evidenceContainer}>
                {insight.valueDiscovery.primaryValue.evidence.slice(0, 2).map((ev, idx) => (
                  <View key={idx} style={[styles.quoteContainer, quoteContainerStyle]}>
                    <SelectableText style={[styles.evidenceText, { color: themeColors.text.primary }]}>
                      {t('quoted', { text: ev })}
                    </SelectableText>
                  </View>
                ))}
              </View>
            )}
          </View>

          {/* 副次的な価値観（パーセンテージ・プログレスバー廃止） */}
          {insight.valueDiscovery.secondaryValues.length > 0 && (
            <View style={styles.secondaryValuesContainer}>
              {insight.valueDiscovery.secondaryValues.map((value, idx) => (
                <View key={idx} style={[styles.secondaryValueItem, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
                  <View style={styles.secondaryValueHeader}>
                    <View style={styles.secondaryValueRank}>
                      <Text style={[styles.smallRankNumber, { color: themeColors.text.secondary }]}>{idx + 2}</Text>
                    </View>
                    <SelectableText style={[styles.secondaryValueName, { color: themeColors.text.primary }]}>
                      {value.name}
                    </SelectableText>
                  </View>
                  <SelectableText style={[styles.secondaryValueEvidence, { color: themeColors.text.primary }]}>
                    {value.briefEvidence}
                  </SelectableText>
                </View>
              ))}
            </View>
          )}

          {/* 隠れた発見 */}
          {insight.valueDiscovery.hiddenInsight && (
            <View style={[styles.hiddenInsightContainer, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
              <Ionicons name="bulb" size={16} color="#F59E0B" />
              <SelectableText style={[styles.hiddenInsightText, { color: themeColors.text.primary }]}>
                {insight.valueDiscovery.hiddenInsight}
              </SelectableText>
            </View>
          )}
        </View>
      )}

      {/* セクション4: ハイライト */}
      {insight.highlights && insight.highlights.length > 0 && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="star" size={18} color={COLORS.highlight} />
            <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
              {t('highlights')}
            </Text>
          </View>
          {insight.highlights.map((highlight, index) => (
            <MonthlyHighlightCard
              key={index}
              highlight={highlight}
              isLast={index === insight.highlights.length - 1}
            />
          ))}
        </View>
      )}

      {/* セクション5: 未来の自分への手紙（新構造のみ） */}
      {isNewStructure && insight.letterToFutureSelf?.trim() && (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="mail-outline" size={18} color={COLORS.letterAccent} />
            <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
              {t('letter')}
            </Text>
          </View>
          <View style={[styles.letterContainer, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
            {/* ヘッダー装飾 */}
            <View style={styles.letterHeader}>
              <Text style={[styles.letterHeaderText, { color: themeColors.text.primary }]}>
                {formatLetterHeader()}
              </Text>
            </View>
            {/* 本文（罫線付き段落） */}
            <View style={styles.letterBody}>
              {renderLetterLines(insight.letterToFutureSelf)}
            </View>
            {/* 差出人（右寄せ） */}
            {renderLetterFooter(insight.letterToFutureSelf)}
          </View>
        </View>
      )}

      {/* セクション6: 成長と課題 */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="trending-up" size={18} color={COLORS.improvement} />
          <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
            {t('monthlyGrowth')}
          </Text>
        </View>

        {/* 成長した点 */}
        <View style={[styles.improvementBox, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
          <Text style={[styles.improvementLabel, { color: themeColors.text.primary }]}>
            {t('improved')}
          </Text>
          {insight.growth.improvements.map((item, index) => (
            <View key={index} style={styles.growthItem}>
              <Ionicons name="checkmark-circle" size={16} color={COLORS.improvement} style={styles.growthIcon} />
              <SelectableText style={[styles.growthText, { color: themeColors.text.primary }]}>
                {item}
              </SelectableText>
            </View>
          ))}
        </View>

        {/* 次の月の課題 */}
        <View style={[styles.challengeBox, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
          <Text style={[styles.challengeLabel, { color: themeColors.text.primary }]}>
            {t('challenge')}
          </Text>
          {insight.growth.challenges.map((item, index) => (
            <View key={index} style={styles.growthItem}>
              <Ionicons name="flag" size={16} color={COLORS.challenge} style={styles.growthIcon} />
              <SelectableText style={[styles.growthText, { color: themeColors.text.primary }]}>
                {item}
              </SelectableText>
            </View>
          ))}
        </View>

        {/* 変化 */}
        {insight.growth.transformation && (
          <View style={[styles.transformationBox, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
            <Text style={[styles.transformationLabel, { color: themeColors.text.secondary }]}>
              {t('transformation')}
            </Text>
            <SelectableText style={[styles.transformationText, { color: themeColors.text.primary }]}>
              {insight.growth.transformation}
            </SelectableText>
          </View>
        )}
      </View>

      {/* セクション7: 問いかけ */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="chatbubble-ellipses" size={18} color={themeColors.primary} />
          <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>
            {t('monthQuestion')}
          </Text>
        </View>
        <View style={[styles.questionContainer, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
          <SelectableText style={[styles.questionText, { color: themeColors.text.primary }]}>
            {insight.question}
          </SelectableText>
        </View>
      </View>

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
              {t('redoMonth')}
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

    </ScrollView>
  );
};

/**
 * ストーリーラインの各フェーズを表示するコンポーネント
 */
interface StorylinePhaseItemProps {
  phase: {
    period: string;
    summary: string;
    keyQuote?: string;
    mood: StorylineMood;
  };
  label: string;
  sublabel: string;
  isLast: boolean;
  themeColors: ReturnType<typeof getColors>;
  isDark: boolean;
}

const StorylinePhaseItem: React.FC<StorylinePhaseItemProps> = ({
  phase,
  label,
  sublabel,
  isLast,
  themeColors,
  isDark,
}) => {
  const { t } = useCopy();
  // phaseがundefinedの場合は何も表示しない
  if (!phase) {
    return null;
  }

  const moodConfig = MOOD_CONFIG[phase.mood] || MOOD_CONFIG.reflective;

  return (
    <View style={styles.storylinePhaseContainer}>
      {/* 左側: ラベルと接続線 */}
      <View style={styles.storylineLeft}>
        <View style={[styles.storylineLabel, { backgroundColor: moodConfig.color }]}>
          <Text style={styles.storylineLabelText}>{label}</Text>
        </View>
        {!isLast && <View style={[styles.storylineConnector, { backgroundColor: COLORS.storylineConnector }]} />}
      </View>

      {/* 右側: コンテンツ */}
      <View style={[styles.storylineContent, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
        <View style={styles.storylineContentHeader}>
          <Text style={[styles.storylinePeriod, { color: themeColors.text.secondary }]}>
            {phase.period || sublabel}
          </Text>
          <View style={[styles.moodBadge, { backgroundColor: `${moodConfig.color}20` }]}>
            <Ionicons name={moodConfig.icon} size={12} color={moodConfig.color} />
          </View>
        </View>
        <SelectableText style={[styles.storylineSummary, { color: themeColors.text.primary }]}>
          {phase.summary}
        </SelectableText>
        {phase.keyQuote && (
          <View style={[styles.quoteContainer, isDark ? styles.quoteContainerDark : styles.quoteContainerLight]}>
            <SelectableText style={[styles.storylineQuote, { color: themeColors.text.primary }]}>
              {t('quoted', { text: phase.keyQuote })}
            </SelectableText>
          </View>
        )}
      </View>
    </View>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.xl,
  },
  iconContainer: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 20,
    fontFamily: fonts.family.bold,
    fontWeight: '700',
    marginBottom: 2,
  },
  dateRange: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightSub,
  },
  entryCountBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: 16,
  },
  entryCountText: {
    ...textBase,
    fontSize: 12,
    fontFamily: fonts.family.regular,
    fontWeight: '500',
  },

  // セクション1: 人生の中のこの月
  lifeContextContainer: {
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
  },
  summaryText: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },

  // 共通セクション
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

  // セクション2: ストーリーライン
  storylineContainer: {
    marginLeft: spacing.xs,
  },
  storylinePhaseContainer: {
    flexDirection: 'row',
    marginBottom: spacing.sm,
  },
  storylineLeft: {
    alignItems: 'center',
    width: 32,
    marginRight: spacing.sm,
  },
  storylineLabel: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storylineLabelText: {
    fontSize: 14,
    fontFamily: fonts.family.bold,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  storylineConnector: {
    flex: 1,
    width: 2,
    minHeight: 20,
    marginTop: 4,
  },
  storylineContent: {
    flex: 1,
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
  },
  storylineContentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  storylinePeriod: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightSub,
  },
  moodBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  storylineSummary: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },
  storylineQuote: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },

  // セクション3: 価値観の発見
  primaryValueContainer: {
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: spacing.sm,
  },
  primaryValueHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  primaryValueName: {
    fontSize: 16,
    fontFamily: fonts.family.bold,
    fontWeight: '600',
  },
  primaryValueRank: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#8B9D8320',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.xs,
  },
  rankNumber: {
    fontSize: 14,
    fontFamily: fonts.family.bold,
    fontWeight: '700',
  },
  primaryValueInsight: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
    marginBottom: spacing.xs,
  },
  evidenceContainer: {
    marginTop: spacing.xs,
  },
  evidenceText: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },
  quoteContainer: {
    padding: spacing.sm,
    borderRadius: 8,
    marginTop: spacing.xs,
  },
  quoteContainerLight: {
    backgroundColor: '#F8F8F8',
  },
  quoteContainerDark: {
    backgroundColor: '#2A2A2A',
  },
  secondaryValuesContainer: {
    gap: spacing.xs,
  },
  secondaryValueItem: {
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
  },
  secondaryValueHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  secondaryValueRank: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#8B9D8320',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.xs,
  },
  smallRankNumber: {
    fontSize: 14,
    fontFamily: fonts.family.bold,
    fontWeight: '700',
  },
  secondaryValueName: {
    fontSize: 16,
    fontFamily: fonts.family.bold,
    fontWeight: '600',
  },
  secondaryValueEvidence: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },
  hiddenInsightContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: spacing.sm,
    borderRadius: 8,
    borderWidth: 1,
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  hiddenInsightText: {
    flex: 1,
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },

  // セクション5: 未来の自分への手紙（便箋風）
  letterContainer: {
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
  },
  letterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#D6DEFF',
  },
  letterHeaderText: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.bold,
    fontWeight: '500',
  },
  letterBody: {
    marginBottom: spacing.sm,
  },
  letterLine: {
    paddingVertical: 6,
  },
  letterBodyText: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
    letterSpacing: 0.3,
  },
  letterSender: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightSub,
    textAlign: 'right',
    marginTop: spacing.xs,
  },
  // セクション6: 成長と課題
  improvementBox: {
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: spacing.md,
  },
  challengeBox: {
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: spacing.md,
  },
  improvementLabel: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.bold,
    fontWeight: '500',
    marginBottom: spacing.sm,
  },
  challengeLabel: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.bold,
    fontWeight: '500',
    marginBottom: spacing.sm,
  },
  growthItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  growthIcon: {
    marginTop: 5,
  },
  growthText: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    marginLeft: spacing.xs,
    flex: 1,
    lineHeight: fonts.lineHeight.insightBody,
  },
  transformationBox: {
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: spacing.xs,
  },
  transformationLabel: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightSub,
    marginBottom: spacing.xs,
  },
  transformationText: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },

  // セクション7: 問いかけ
  questionContainer: {
    padding: spacing.lg,
    borderRadius: 12,
    borderWidth: 1,
  },
  questionText: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },

  // 再生成ボタン
  regenerateButton: {
    padding: spacing.xs,
    marginRight: spacing.sm,
  },
  regenerateIcon: {
    fontSize: 20,
    fontWeight: '300',
  },

  // 再生成確認モーダル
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
