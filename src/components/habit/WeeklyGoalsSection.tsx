import { periodLabel } from '../../i18n/dates';
import { useCopy } from '../../i18n';
import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, LayoutAnimation } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import HabitList, { CardTint, type HabitListHandle } from './HabitList';
import HabitListHeader from './HabitListHeader';
import HabitSuggestions from './HabitSuggestions';
import { useTheme } from '../../contexts/ThemeContext';
import { useWeeklyGoals } from '../../hooks/useWeeklyGoals';
import { useInsightGoalCandidates } from '../../hooks/useInsightGoalCandidates';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { logAnalyticsEvent } from '../../services/firebase/analytics';
import { MAX_WEEKLY_GOALS, type WeeklyGoal } from '../../types/weeklyGoal';
import { addWeeklyGoal, resolveWeeklyGoal, weeklyGoalKey } from '../../utils/weeklyGoalOps';
import { syncWishStepFromGoal } from '../../services/wishGoals';
import { isInsightCandidateId, unresolvedInsightCandidates } from '../../utils/weeklyInsightGoals';
import { addDaysToDateString, formatJapaneseMonthDay } from '../../utils/dateUtils';
import { loadWeeklyGoalsExpanded, saveWeeklyGoalsExpanded } from '../../utils/storage';
import { fonts, spacing, textBase, getColors } from '../../theme';

export interface WeeklyGoalsSectionHandle {
  /** 入力中・編集中の内容を確定して閉じる（日付切り替え前などに親が呼ぶ） */
  commitPending: () => void;
}

interface Props {
  uid: string | null;
  /** 週の開始日（YYYY-MM-DD、月曜） */
  week: string;
  today: string;
  isActive: boolean;
  onInputFocus?: (rowRef: React.RefObject<View | null>) => void;
  onInputBlur?: () => void;
  /** 画面外に出ている可能性のある要素（候補の選択肢など）を見える位置までスクロールしてもらう */
  onRevealView?: (viewRef: React.RefObject<View | null>) => void;
  /** 外から「開いて」と頼まれた合図（0 以外の値が変わるたびに開く）。週末のふりかえりカードから来たときなど */
  expandRequest?: number;
}

const newId = () => `${Date.now()}_${Math.random().toString(36).slice(2)}`;

/**
 * 「今週、やりとげたいこと」
 * 日次の上に置く開閉式のカード。閉じているときは書いた目標を読むだけの一覧、
 * 開くと日次と同じカード・チェック・その場編集・候補チップで編集できる。
 * カードには薄い primary の塗りを重ね、白い日次のカードと役割が違うことを色で示す（週は背景にある意図、今日が主役）。
 * 週次だけの操作は、前週の目標を「続ける／終える」から選ぶ引き継ぎと、
 * 前週の週間ふりかえりが出した「来週、やりとげたいこと」の候補を「追加する／選ばない」から選ぶ採用。
 * 大きさを変えたいときは追加してから通常の編集で書き換える（専用の選択肢は置かない）
 */
const WeeklyGoalsSection = forwardRef<WeeklyGoalsSectionHandle, Props>(
  ({ uid, week, today, isActive, onInputFocus, onInputBlur, onRevealView, expandRequest = 0 }, ref) => {
    const { t, english, locale } = useCopy();
    const { isDark } = useTheme();
    const themeColors = useMemo(() => getColors(isDark), [isDark]);
    const reduceMotion = useReduceMotion();
    const { current, previous, loading, saving, error, mutate, refresh } = useWeeklyGoals(uid, week, isActive);
    // 前週の週間ふりかえり（V3）が出した来週の候補。採用・見送りは current.resolutions に残る
    const insightCandidatesAll = useInsightGoalCandidates(uid, week, isActive);
    const listRef = useRef<HabitListHandle>(null);
    // 「続ける／終える」の選択肢。開いた瞬間に画面外へ出ていたら見える位置まで寄せる
    const choiceBoxRef = useRef<View>(null);
    // 前週の候補のうち「どう扱うか」を選んでいる最中のもの
    const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
    // 直近の操作結果（見出しの補足文に一時的に出す）
    const [notice, setNotice] = useState('');
    // 端末に覚えている開閉状態（undefined = 読み込み前、null = 一度も操作していない）
    const [storedExpanded, setStoredExpanded] = useState<boolean | null | undefined>(undefined);
    // この週の表示での開閉状態（null = 既定を決める前）
    const [expanded, setExpanded] = useState<boolean | null>(null);
    // 処理済みの「開いて」の合図。新しい合図が来た描画で開く（前回描画からの導出。端末の記憶は変えない）
    const [handledExpandRequest, setHandledExpandRequest] = useState(0);
    if (expandRequest && expandRequest !== handledExpandRequest) {
      setHandledExpandRequest(expandRequest);
      setExpanded(true);
    }

    const isCurrentWeek = weeklyGoalKey(today) === week;
    const isFutureWeek = week > today;
    const candidates = previous.goals.filter((goal) => !current.resolutions[goal.id]);
    const insightCandidates = unresolvedInsightCandidates(insightCandidatesAll, current);
    const candidateCount = candidates.length + insightCandidates.length;
    const canAdd = !loading && current.goals.length < MAX_WEEKLY_GOALS;
    const completedCount = current.goals.filter((goal) => goal.completed).length;
    const allCompleted = current.goals.length > 0 && completedCount === current.goals.length;
    const isNextWeek = weeklyGoalKey(addDaysToDateString(today, 7)) === week;
    // 週末のふりかえりから来週の目標を決めに来る導線があるので、来週だけは「来週」と呼ぶ
    const weekLabel = isCurrentWeek ? t('thisWeek') : isNextWeek ? t('upcomingWeek') : t('selectedWeek');
    // 候補の出どころ（表示中の週のひとつ前）。日次の「前日／9月7日」と同じく、今週を見ているときだけ「先週」
    const prevWeekLabel = isCurrentWeek ? t('weekBefore') : t('previousWeek');
    const title = (english ? `${weekLabel} · Goals` : `${weekLabel}、やりとげたいこと`);
    const rangeLabel = english ? periodLabel(week, addDaysToDateString(week, 6), locale) : `${formatJapaneseMonthDay(week)}〜${formatJapaneseMonthDay(addDaysToDateString(week, 6))}`;

    useImperativeHandle(ref, () => ({
      commitPending: () => listRef.current?.commitPending(),
    }));

    useEffect(() => {
      let alive = true;
      void loadWeeklyGoalsExpanded().then((value) => {
        if (alive) setStoredExpanded(value);
      });
      return () => {
        alive = false;
      };
    }, []);

    // 読み込みが済んだ最初の描画で開閉の既定を一度だけ決める（描画中の条件付き setState = 前回描画からの導出）。
    // 今週の目標がまだなく、前週からの候補（前週の目標・ふりかえり）があるときだけ自動で開く（引き継ぎに気づけるように）。
    // それ以外は前回の開閉状態を引き継ぎ、一度も操作していなければ閉じておく。
    // 決めたあとは目標を追加しても勝手に閉じないよう、以降はユーザーの操作だけで変わる
    if (expanded === null && !loading && storedExpanded !== undefined) {
      const shouldAutoOpen = isCurrentWeek && current.goals.length === 0 && candidateCount > 0;
      setExpanded(shouldAutoOpen || (storedExpanded ?? false));
    }

    const toggleExpanded = () => {
      if (expanded === null) return;
      const next = !expanded;
      if (!next) {
        // 閉じる前に書きかけを確定し、選びかけの候補も畳む
        listRef.current?.commitPending();
        setSelectedCandidateId(null);
      }
      if (!reduceMotion) {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      }
      void Haptics.selectionAsync();
      setExpanded(next);
      void saveWeeklyGoalsExpanded(next);
    };

    // 保存は非同期だが、リストには同期的に「受け付けた」と返す。失敗時はフックの error に出る
    const run = (update: (value: typeof current) => typeof current | null, onDone?: (changed: boolean) => void) => {
      setNotice('');
      void mutate(update).then((changed) => onDone?.(changed));
    };

    const handleAdd = (title: string): boolean => {
      const trimmed = title.trim();
      if (!trimmed || saving || !canAdd) return false;
      run((value) => addWeeklyGoal(value, trimmed, newId()));
      return true;
    };

    const handleToggle = (id: string) => {
      if (saving) return;
      const target = current.goals.find((goal) => goal.id === id);
      run(
        (value) => ({
          ...value,
          goals: value.goals.map((goal) => (goal.id === id ? { ...goal, completed: !goal.completed } : goal)),
        }),
        (changed) => {
          // 人生ノートのやりたいことから入れた一歩なら、チェックの付け外しを「これまでの一歩」に映す。
          // やった日は今日（この週を過ぎていれば週の最終日）
          if (!changed || !target) return;
          const weekEnd = addDaysToDateString(week, 6);
          const doneDate = today < weekEnd ? today : weekEnd;
          void syncWishStepFromGoal(target, !target.completed, doneDate).catch(() => {});
        }
      );
    };

    const handleUpdateTitle = (id: string, title: string): boolean => {
      const trimmed = title.trim();
      if (!trimmed || saving) return false;
      run((value) =>
        value.goals.some((goal) => goal.id === id)
          ? { ...value, goals: value.goals.map((goal) => (goal.id === id ? { ...goal, title: trimmed } : goal)) }
          : null
      );
      return true;
    };

    const handleRemove = (id: string) => {
      if (saving) return;
      run((value) => ({ ...value, goals: value.goals.filter((goal) => goal.id !== id) }));
    };

    // 前週の目標をこの週へ「続ける」「終える」、ふりかえりの候補を「追加する」「選ばない」
    const carry = (goal: WeeklyGoal, choice: 'continue' | 'end') => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setSelectedCandidateId(null);
      const fromInsight = isInsightCandidateId(goal.id);
      run(
        (value) => resolveWeeklyGoal(value, goal.id, choice, goal.title, newId(), goal.sourceId),
        (changed) => {
          if (!changed) return;
          if (fromInsight) logAnalyticsEvent('weekly_insight_goal_resolved', { action: choice === 'end' ? 'dismiss' : 'adopt', from: 'habit' });
          if (choice === 'end') {
            setNotice(fromInsight ? t('skipCandidate') : (english ? `Goal left in the previous week. Your record is unchanged.` : `${weekLabel}には引き継ぎません。${prevWeekLabel}の記録は残ります。`));
          } else {
            setNotice((english ? `Added to weekly goals.` : `${weekLabel}の目標に追加しました。`));
          }
        }
      );
    };

    // 開いているときの補足文（編集の手がかりを含める）
    const expandedHint = (() => {
      if (loading) return t('weeklyLoading');
      if (notice) return notice;
      if (isFutureWeek) {
        return current.goals.length === 0
          ? (english ? `${rangeLabel} · Tap + to plan up to ${MAX_WEEKLY_GOALS} goals.` : `${rangeLabel} · 予定として＋から${MAX_WEEKLY_GOALS}つまで書けます。`)
          : (english ? `${rangeLabel} · Check off goals once the week starts.` : `${rangeLabel} · チェックは週に入ってからできます。`);
      }
      if (current.goals.length === 0) return (english ? `${rangeLabel} · Start with one goal or add up to ${MAX_WEEKLY_GOALS}.` : `${rangeLabel} · 任意で${MAX_WEEKLY_GOALS}つまで。ひとつからでも。`);
      if (allCompleted) return (english ? `All weekly goals complete!` : `${weekLabel}のやりとげたいこと、すべて完了しました。`);
      return (english ? `${rangeLabel} · Up to ${MAX_WEEKLY_GOALS} optional goals` : `${rangeLabel} · 任意で${MAX_WEEKLY_GOALS}つまで`);
    })();

    // 閉じているときの補足文（短く。先週からの候補があるときはそれを知らせる）
    const collapsedHint = (() => {
      if (loading || expanded === null) return t('weeklyLoading');
      if (notice) return notice;
      if (allCompleted) return (english ? `All weekly goals complete!` : `${weekLabel}のやりとげたいこと、すべて完了しました。`);
      if (isCurrentWeek && candidateCount > 0) return (english ? `${rangeLabel} · Suggestions from last week: ${candidateCount}` : `${rangeLabel} · ${prevWeekLabel}から${candidateCount}つの候補`);
      if (current.goals.length === 0) return (english ? `${rangeLabel} · Tap to set a goal.` : `${rangeLabel} · タップして決める。ひとつからでも。`);
      return rangeLabel;
    })();

    const chevron = (name: 'chevron-down' | 'chevron-up') => (
      <Ionicons name={name} size={18} color={themeColors.text.secondary} />
    );

    const notes = (
      <>
        {!!error && (
          <View style={styles.errorRow}>
            <Text accessibilityRole="alert" style={[styles.note, { color: themeColors.text.secondary }]}>
              {t(error)}
            </Text>
            <Pressable onPress={refresh} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('weeklyReload')}>
              <Text style={[styles.retry, { color: themeColors.primary }]}>{t('weeklyReload')}</Text>
            </Pressable>
          </View>
        )}
      </>
    );

    // 閉じた状態: 読むだけの一覧。カード全体を押すと開く
    if (!expanded) {
      return (
        <View>
          <Pressable
            onPress={toggleExpanded}
            disabled={expanded === null}
            style={({ pressed }) => [
              styles.card,
              { backgroundColor: themeColors.surface, borderColor: themeColors.border },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={(english ? `Expand ${title}` : `${title}を開く`)}
            accessibilityHint={(english ? `Add or edit goals, or carry over goals and suggestions from the previous week.` : `開くと目標の追加・編集と、${prevWeekLabel}の目標やふりかえりからの引き継ぎができます`)}
          >
            <CardTint />
            <HabitListHeader
              title={title}
              count={current.goals.length > 0 ? { completed: completedCount, total: current.goals.length } : undefined}
              hint={collapsedHint}
              highlight={allCompleted && !notice}
              trailing={chevron('chevron-down')}
            />
            {current.goals.length > 0 && (
              <View style={styles.compactList}>
                {current.goals.map((goal) => (
                  <View key={goal.id} style={styles.compactRow}>
                    <Ionicons
                      name={goal.completed ? 'checkmark-circle' : 'ellipse-outline'}
                      size={18}
                      color={goal.completed ? themeColors.primary : themeColors.text.secondary}
                    />
                    <Text
                      style={[
                        styles.compactTitle,
                        { color: goal.completed ? themeColors.text.secondary : themeColors.text.primary },
                        goal.completed && styles.compactTitleCompleted,
                      ]}
                      numberOfLines={1}
                    >
                      {goal.title}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </Pressable>
          {notes}
        </View>
      );
    }

    // 選んだ候補は、チップの位置でそのままカードに広がる（全文＋「続ける／終える」。ふりかえりの候補は「追加する／選ばない」）。
    // 丸いチップとの見た目の違いで役割を伝え、候補と選択肢が離れないようにする。見出し部分を押すと閉じる
    const renderChoiceCard = (goal: WeeklyGoal) => {
      // 一覧では完了済みに「（完了）」を足して見せているので、保存には元の候補を使う
      const source = [...candidates, ...insightCandidates].find((item) => item.id === goal.id) ?? goal;
      const fromInsight = isInsightCandidateId(goal.id);
      const keepLabel = fromInsight ? t('addGoal') : t('keepGoal');
      const endLabel = fromInsight ? t('skipGoal') : t('endGoal');
      const keepDisabled = saving || !canAdd;
      return (
        <View
          ref={choiceBoxRef}
          style={[styles.choiceCard, { backgroundColor: `${themeColors.primary}1A`, borderColor: themeColors.primary }]}
          onLayout={() => onRevealView?.(choiceBoxRef)}
        >
          <Pressable
            onPress={() => setSelectedCandidateId(null)}
            style={({ pressed }) => [styles.choiceCardHeader, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={(english ? `Close options for “${goal.title}”` : `「${goal.title}」の選択肢を閉じる`)}
          >
            <Ionicons name="chevron-up" size={16} color={themeColors.primary} />
            <Text style={[styles.choiceCardTitle, { color: themeColors.text.primary }]}>{goal.title}</Text>
          </Pressable>
          <View style={styles.choiceRow}>
            <Pressable
              onPress={() => carry(source, 'continue')}
              disabled={keepDisabled}
              style={({ pressed }) => [
                styles.choiceButton,
                styles.choiceButtonFilled,
                { backgroundColor: themeColors.primaryDark },
                (pressed || keepDisabled) && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={(english ? `${keepLabel} “${goal.title}”` : `「${goal.title}」を${weekLabel}は${keepLabel}`)}
              accessibilityState={{ disabled: keepDisabled }}
            >
              <Text style={[styles.choiceButtonText, { color: themeColors.text.inverse }]}>{keepLabel}</Text>
            </Pressable>
            <Pressable
              onPress={() => carry(source, 'end')}
              disabled={saving}
              style={({ pressed }) => [styles.choiceButton, (pressed || saving) && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={(english ? `${endLabel} “${goal.title}”` : `「${goal.title}」を${weekLabel}は${endLabel}`)}
              accessibilityState={{ disabled: saving }}
            >
              <Text style={[styles.choiceButtonText, { color: themeColors.text.secondary }]}>{endLabel}</Text>
            </Pressable>
          </View>
          {!canAdd && (
            <Text style={[styles.note, { color: themeColors.text.secondary }]}>
              {t('weekFull', { n: MAX_WEEKLY_GOALS })}
            </Text>
          )}
        </View>
      );
    };

    // 開いた状態: 日次と同じ編集カード。見出しを押すと閉じる
    const header = (
      <Pressable
        onPress={toggleExpanded}
        accessibilityRole="button"
        accessibilityLabel={(english ? `Collapse ${title}` : `${title}を閉じる`)}
        accessibilityHint={t('collapseGoals')}
      >
        <HabitListHeader
          title={title}
          count={current.goals.length > 0 ? { completed: completedCount, total: current.goals.length } : undefined}
          hint={expandedHint}
          highlight={allCompleted && !notice}
          trailing={chevron('chevron-up')}
        />
      </Pressable>
    );

    // 前週からの候補はカードの中の最下段に置く（週の目標に入る候補だと一目で分かるように）
    const footer =
      !loading && candidateCount > 0 ? (
        <>
          <HabitSuggestions
            label={(english ? `${prevWeekLabel} · Goals` : `${prevWeekLabel}の目標から`)}
            items={candidates.map((goal) => (goal.completed ? { ...goal, title: (english ? `${goal.title} (done)` : `${goal.title}（完了）`) } : goal))}
            selectedId={selectedCandidateId}
            onPressItem={(goal) => setSelectedCandidateId((prev) => (prev === goal.id ? null : goal.id))}
            itemAccessibilityLabel={(goal) => (english ? `Choose what to do with “${goal.title}”` : `${goal.title}の扱いを選ぶ`)}
            itemIcon={() => 'chevron-down'}
            renderSelected={renderChoiceCard}
          />
          <HabitSuggestions
            label={(english ? `${prevWeekLabel} · Reflection` : `${prevWeekLabel}のふりかえりから`)}
            items={insightCandidates}
            selectedId={selectedCandidateId}
            onPressItem={(goal) => setSelectedCandidateId((prev) => (prev === goal.id ? null : goal.id))}
            itemAccessibilityLabel={(goal) => (english ? `Choose what to do with “${goal.title}”` : `${goal.title}の扱いを選ぶ`)}
            itemIcon={() => 'sparkles-outline'}
            renderSelected={renderChoiceCard}
          />
        </>
      ) : undefined;

    return (
      <View>
        <HabitList
          ref={listRef}
          header={header}
          footer={footer}
          tinted
          items={current.goals}
          canAdd={canAdd}
          maxCount={MAX_WEEKLY_GOALS}
          canToggle={!isFutureWeek && !saving}
          itemNoun={t('habitGoal')}
          removeContextLabel={(english ? `${weekLabel} · Goals` : `${weekLabel}のやりとげたいこと`)}
          onAdd={handleAdd}
          onToggle={handleToggle}
          onUpdateTitle={handleUpdateTitle}
          onRemove={handleRemove}
          onInputFocus={onInputFocus}
          onInputBlur={onInputBlur}
        />

        {notes}
      </View>
    );
  }
);

WeeklyGoalsSection.displayName = 'WeeklyGoalsSection';

const styles = StyleSheet.create({
  // 閉じたカード。HabitList のカードと同じ角丸・枠線・余白
  card: {
    borderRadius: spacing.borderRadius.medium,
    borderWidth: spacing.borderWidth,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.7,
  },
  // 閉じたときの一覧。見出しの補足文（下余白 md）に続けて、行間は詰める
  compactList: {
    gap: spacing.sm,
    paddingBottom: spacing.sm,
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  compactTitle: {
    flex: 1,
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    lineHeight: 20,
    ...textBase,
  },
  compactTitleCompleted: {
    textDecorationLine: 'line-through',
  },
  // 選択中の候補が広がったカード。丸チップと区別できるよう角丸は小さめ、primary の薄い塗り
  choiceCard: {
    borderRadius: spacing.borderRadius.medium,
    borderWidth: spacing.borderWidth,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
  choiceCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  choiceCardTitle: {
    flex: 1,
    fontSize: fonts.size.label,
    fontFamily: fonts.family.regular,
    lineHeight: 20,
    ...textBase,
  },
  choiceButton: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: 18,
  },
  choiceButtonFilled: {
    minWidth: 96,
    alignItems: 'center',
  },
  choiceButtonText: {
    fontSize: fonts.size.label,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
  choiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  note: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.regular,
    lineHeight: 18,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.xs,
    ...textBase,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  retry: {
    fontSize: fonts.size.labelSmall,
    fontFamily: fonts.family.bold,
    ...textBase,
  },
});

export default WeeklyGoalsSection;
