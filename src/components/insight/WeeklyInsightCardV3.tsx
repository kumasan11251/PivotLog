import { useCopy } from '../../i18n';
import { EN_MONTHS } from '../../i18n/dates';
/**
 * WeeklyInsightCardV3 - 週次インサイトV3詳細表示カード
 * 3項目構成：良かったこと／変えたいこと／来週、やりとげたいこと
 * 「来週、やりとげたいこと」の候補は、本人が選んで習慣タブの「今週、やりとげたいこと」へ追加できる
 */

import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { fonts, spacing, getColors, textBase } from '../../theme';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { useWeeklyGoals } from '../../hooks/useWeeklyGoals';
import { SuggestionChip } from '../habit/HabitSuggestions';
import { logAnalyticsEvent } from '../../services/firebase/analytics';
import { MAX_WEEKLY_GOALS } from '../../types/weeklyGoal';
import type { WeeklyInsightDataV3, WeeklyInsightSectionV3 } from '../../types/weeklyInsight';
import type { RootStackParamList } from '../../types/navigation';
import { formatDateToString } from '../../utils/dateUtils';
import { getWeekKey } from '../../utils/weekUtils';
import { weeklyGoalKey } from '../../utils/weeklyGoalOps';
import SelectableText from '../common/SelectableText';
import {
  adoptInsightCandidate,
  dismissInsightCandidate,
  getInsightGoalCandidates,
  nextWeekGoalKey,
  type InsightGoalCandidate,
} from '../../utils/weeklyInsightGoals';

interface WeeklyInsightCardV3Props {
  insight: WeeklyInsightDataV3;
  /** 再生成コールバック */
  onRegenerate?: () => void;
  /** 再生成可能かどうか */
  canRegenerate?: boolean;
  /** 再生成中かどうか */
  isRegenerating?: boolean;
  /** プレミアムユーザーかどうか */
  isPremium?: boolean;
  /**
   * 候補を週の目標へ追加する操作を出すか（既定: 出す）。
   * チラ見せなど、操作できない場面では false にして読み取り専用にする
   */
  allowAdopt?: boolean;
  /** false のとき縦スクロールを止める（画面の左右スワイプ中の上下の揺れを防ぐ） */
  scrollEnabled?: boolean;
}

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** 引用の日付を M/D に（英語は Dec 18） */
function formatQuoteDate(dateStr: string, english: boolean): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return '';
  if (english) return `${EN_MONTHS[parts[1] - 1] ?? ''} ${parts[2]}`.trim();
  return `${parts[1]}/${parts[2]}`;
}

const newGoalId = () => `${Date.now()}_${Math.random().toString(36).slice(2)}`;

/**
 * 良かったこと／変えたいこと の1項目（見出し＋本文＋引用）
 */
const SectionCard: React.FC<{ section: WeeklyInsightSectionV3 }> = ({ section }) => {
  const { t, english } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  return (
    <View style={[styles.card, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
      {!!section.headline && (
        <SelectableText style={[styles.headline, { color: themeColors.text.primary }]}>
          {section.headline}
        </SelectableText>
      )}
      <SelectableText style={[styles.body, { color: themeColors.text.primary }]}>
        {section.body}
      </SelectableText>
      {section.quotes.length > 0 && (
        <View style={[styles.quotes, { borderTopColor: themeColors.border }]}>
          {section.quotes.map((quote, index) => (
            <View key={`${quote.date}-${index}`} style={styles.quoteRow}>
              <Text style={[styles.quoteDate, english && styles.quoteDateEnglish, { color: themeColors.text.secondary }]}>
                {formatQuoteDate(quote.date, english)}
              </Text>
              <SelectableText style={[styles.quoteText, { color: themeColors.text.secondary }]}>
                {t('quoted', { text: quote.quote })}
              </SelectableText>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

/** 候補1件の表示（操作部分は呼び出し側から差し込む） */
const CandidateRow: React.FC<{
  candidate: InsightGoalCandidate;
  isLast: boolean;
  footer?: React.ReactNode;
}> = ({ candidate, isLast, footer }) => {
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  return (
    <View style={[styles.candidate, !isLast && styles.candidateDivider, !isLast && { borderBottomColor: themeColors.border }]}>
      <View style={styles.candidateTitleRow}>
        <Ionicons name="flag-outline" size={16} color={themeColors.primary} style={styles.candidateIcon} />
        <SelectableText style={[styles.candidateTitle, { color: themeColors.text.primary }]}>
          {candidate.title}
        </SelectableText>
      </View>
      {!!candidate.reason && (
        <SelectableText style={[styles.candidateReason, { color: themeColors.text.secondary }]}>
          {candidate.reason}
        </SelectableText>
      )}
      {footer}
    </View>
  );
};

/**
 * 候補を来週の目標へ追加できる版。
 * 対象週の「来週」が今週以降のときだけ操作を出す（過去の週のふりかえりでは読むだけ）
 */
const AdoptableCandidates: React.FC<{ insight: WeeklyInsightDataV3; candidates: InsightGoalCandidate[] }> = ({
  insight,
  candidates,
}) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  const targetWeek = nextWeekGoalKey(insight);
  const thisWeek = weeklyGoalKey(formatDateToString(new Date()));
  const isAdoptable = targetWeek >= thisWeek;
  const { current, loading, saving, mutate } = useWeeklyGoals(uid, targetWeek, isAdoptable);

  const canAdd = !loading && current.goals.length < MAX_WEEKLY_GOALS;
  const targetLabel = targetWeek === thisWeek ? t('thisWeek') : t('nextWeekLabel');

  const resolve = (candidate: InsightGoalCandidate, action: 'adopt' | 'dismiss') => {
    if (saving || loading) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const update = action === 'adopt'
      ? (value: typeof current) => adoptInsightCandidate(value, candidate, candidate.title, newGoalId())
      : (value: typeof current) => dismissInsightCandidate(value, candidate);
    // 結果は押した候補の直下のステータス行で伝える（カード下部に出すと別の候補の説明に見えるため）
    void mutate(update).then((changed) => {
      if (!changed) return;
      logAnalyticsEvent('weekly_insight_goal_resolved', { action, from: 'insight' });
    });
  };

  return (
    <View style={[styles.card, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
      {candidates.map((candidate, index) => {
        const resolution = current.resolutions[candidate.id];
        const footer = !isAdoptable ? null : resolution ? (
          <View style={styles.resolvedRow}>
            <Ionicons
              name={resolution === 'end' ? 'remove-circle-outline' : 'checkmark-circle'}
              size={16}
              color={resolution === 'end' ? themeColors.text.secondary : themeColors.primary}
            />
            <Text style={[styles.resolvedText, { color: resolution === 'end' ? themeColors.text.secondary : themeColors.primary }]}>
              {resolution === 'end' ? t('notChosen') : t('goalSaved', { week: targetLabel })}
            </Text>
          </View>
        ) : (
          <View style={styles.choiceRow}>
            <SuggestionChip
              label={t('goalAdd', { week: targetLabel })}
              icon="add"
              disabled={saving || loading || !canAdd}
              onPress={() => resolve(candidate, 'adopt')}
              accessibilityLabel={t('goalAddLabel', { week: targetLabel, title: candidate.title })}
            />
            <SuggestionChip
              label={t('skipGoal')}
              disabled={saving || loading}
              onPress={() => resolve(candidate, 'dismiss')}
              accessibilityLabel={t('goalSkipLabel', { title: candidate.title })}
            />
          </View>
        );
        return (
          <CandidateRow key={candidate.id} candidate={candidate} isLast={index === candidates.length - 1} footer={footer} />
        );
      })}
      <Text style={[styles.note, { color: themeColors.text.secondary }]}>
        {!isAdoptable
          ? t('readOnlyWeek')
          : !canAdd && !loading
            ? t('goalFull', { week: targetLabel, max: MAX_WEEKLY_GOALS })
            : t('goalPlace', { week: targetLabel, max: MAX_WEEKLY_GOALS })}
      </Text>
    </View>
  );
};

/** 読み取り専用の候補一覧（チラ見せ用） */
const ReadOnlyCandidates: React.FC<{ candidates: InsightGoalCandidate[] }> = ({ candidates }) => {
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  return (
    <View style={[styles.card, { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
      {candidates.map((candidate, index) => (
        <CandidateRow key={candidate.id} candidate={candidate} isLast={index === candidates.length - 1} />
      ))}
    </View>
  );
};

export const WeeklyInsightCardV3: React.FC<WeeklyInsightCardV3Props> = ({
  insight,
  onRegenerate,
  canRegenerate = false,
  isRegenerating = false,
  isPremium = false,
  allowAdopt = true,
  scrollEnabled = true,
}) => {
  const { t } = useCopy();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  // 「来週の目標を仕上げる」: 対象週の来週が今週以降のときだけ（過去のふりかえりは読むだけ）
  const nextWeek = nextWeekGoalKey(insight);
  const canFinishNextWeek = allowAdopt && nextWeek >= weeklyGoalKey(formatDateToString(new Date()));
  const handleFinishNextWeek = () => {
    logAnalyticsEvent('weekend_review_step_tapped', { step: 'next_week', from: 'insight' });
    // 習慣タブを来週の週で開き、「やりとげたいこと」を開いた状態にする（候補も自分の言葉もそこで書ける）
    navigation.navigate('Home', { initialTab: 'habit', habitDate: nextWeek, expandWeeklyGoals: true });
  };

  const candidates = useMemo(() => {
    const [year, month, day] = insight.weekStartDate.split('-').map(Number);
    const weekKey = getWeekKey(new Date(year, month - 1, day));
    return getInsightGoalCandidates(weekKey, insight.generatedAt, insight.nextWeek.candidates);
  }, [insight.weekStartDate, insight.generatedAt, insight.nextWeek.candidates]);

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

  const renderSectionHeader = (icon: IconName, title: string) => (
    <View style={styles.sectionHeader}>
      <Ionicons name={icon} size={18} color={themeColors.primary} />
      <Text style={[styles.sectionTitle, { color: themeColors.text.primary }]}>{title}</Text>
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
            <Text style={[styles.modalTitle, { color: themeColors.text.primary }]}>{t('regenerateTitle')}</Text>
            <Text style={[styles.modalMessage, { color: themeColors.text.secondary }]}>
              {t('redoWeek')}{'\n'}{t('keepGoals')}
            </Text>
            <View style={styles.modalButtons}>
              <TouchableOpacity onPress={() => setShowConfirmModal(false)} style={[styles.modalButton, styles.modalButtonCancel]}>
                <Text style={[styles.modalButtonText, { color: themeColors.text.secondary }]}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleConfirmRegenerate}
                style={[styles.modalButton, { backgroundColor: themeColors.primary }]}
              >
                <Text style={[styles.modalButtonText, { color: themeColors.text.inverse }]}>{t('regenerate')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 1. 良かったこと */}
      <View style={styles.section}>
        {renderSectionHeader('sunny-outline', t('goodHeading'))}
        <SectionCard section={insight.good} />
      </View>

      {/* 2. 変えたいこと */}
      <View style={styles.section}>
        {renderSectionHeader('leaf-outline', t('changeHeading'))}
        <SectionCard section={insight.change} />
      </View>

      {/* 3. 来週、やりとげたいこと */}
      <View style={styles.section}>
        {renderSectionHeader('flag-outline', t('planHeading'))}
        {!!insight.nextWeek.body && (
          <SelectableText style={[styles.nextWeekBody, { color: themeColors.text.primary }]}>
            {insight.nextWeek.body}
          </SelectableText>
        )}
        {candidates.length > 0 ? (
          allowAdopt ? (
            // 再生成で候補が入れ替わったら作り直し、前の候補への操作結果の文言を残さない
            <AdoptableCandidates key={insight.generatedAt} insight={insight} candidates={candidates} />
          ) : (
            <ReadOnlyCandidates candidates={candidates} />
          )
        ) : (
          <Text style={[styles.note, { color: themeColors.text.secondary }]}>
            {t('noSuggestions')}
          </Text>
        )}
        {canFinishNextWeek && (
          <TouchableOpacity
            onPress={handleFinishNextWeek}
            style={[styles.finishButton, { borderColor: themeColors.primary }]}
            accessibilityRole="button"
            accessibilityLabel={t('finishLabel')}
          >
            <Ionicons name="flag" size={16} color={themeColors.primary} />
            <Text style={[styles.finishButtonText, { color: themeColors.primary }]}>{t('finishGoals')}</Text>
            <Ionicons name="chevron-forward" size={16} color={themeColors.primary} />
          </TouchableOpacity>
        )}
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
  card: {
    borderRadius: 12,
    padding: spacing.lg,
    borderWidth: 1,
  },
  headline: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.bold,
    fontWeight: '600',
    lineHeight: fonts.lineHeight.insightBody,
    marginBottom: spacing.xs,
  },
  body: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
  },
  quotes: {
    borderTopWidth: 1,
    marginTop: spacing.md,
    paddingTop: spacing.md,
    gap: spacing.xs,
  },
  quoteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  quoteDate: {
    width: 40,
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightSub,
  },
  quoteDateEnglish: {
    width: 56,
  },
  quoteText: {
    flex: 1,
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightSub,
  },
  finishButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: 24,
    borderWidth: 1,
  },
  finishButtonText: {
    ...textBase,
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
  },
  nextWeekBody: {
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightBody,
    marginBottom: spacing.md,
  },
  candidate: {
    paddingVertical: spacing.md,
  },
  candidateDivider: {
    borderBottomWidth: 1,
  },
  candidateTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  candidateIcon: {
    marginTop: 4,
    marginRight: spacing.sm,
  },
  candidateTitle: {
    flex: 1,
    fontSize: fonts.size.insightBody,
    fontFamily: fonts.family.bold,
    fontWeight: '500',
    lineHeight: fonts.lineHeight.insightBody,
  },
  candidateReason: {
    fontSize: fonts.size.insightSub,
    fontFamily: fonts.family.regular,
    lineHeight: fonts.lineHeight.insightSub,
    marginTop: spacing.xs,
    marginLeft: 16 + spacing.sm,
  },
  choiceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.sm,
    marginLeft: 16 + spacing.sm,
  },
  resolvedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.sm,
    marginLeft: 16 + spacing.sm,
  },
  resolvedText: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  note: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    lineHeight: 18,
    marginTop: spacing.sm,
    ...textBase,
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
  modalButtonText: {
    fontSize: 14,
    fontFamily: fonts.family.regular,
    fontWeight: '600',
  },
});
