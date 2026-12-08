import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { loadUserSettings } from '../utils/storage';
import {
  loadAllHabits,
  saveHabitsByDate,
  syncHabitsFromFirestore,
  loadHabitCalendarMode,
  saveHabitCalendarMode,
} from '../utils/habitStorage';
import {
  getEffectiveToday,
  getWeekDateStrings,
  addDaysToDateString,
  addMonthsToDateString,
  parseLocalDateString,
  formatDateToString,
} from '../utils/dateUtils';
import {
  addHabitItem,
  addHabitItems,
  toggleHabitItem,
  updateHabitItemTitle,
  removeHabitItem,
  collectRecentHabitSuggestions,
  filterHabitSuggestions,
} from '../utils/habitListOps';
import { useAppResume } from './useAppResume';
import { getHabitStreakStats } from '../utils/habitAchievement';
import type { HabitItem, HabitsByDate, HabitCalendarMode } from '../types/habit';
import { MAX_HABITS_PER_DAY } from '../types/habit';

/** 日ごとの達成度サマリー（カレンダーの表示用） */
export interface HabitDaySummary {
  total: number;
  completed: number;
}

/** 日付（YYYY-MM-DD）→ 達成度サマリー */
export type HabitSummaryByDate = Record<string, HabitDaySummary>;

const summarize = (byDate: HabitsByDate): HabitSummaryByDate => {
  const result: HabitSummaryByDate = {};
  for (const [date, items] of Object.entries(byDate)) {
    result[date] = {
      total: items.length,
      completed: items.filter((item) => item.completed).length,
    };
  }
  return result;
};

interface UseDailyHabitsOptions {
  /** 日付またぎで表示日が自動的に変わる直前に呼ぶ（書きかけの項目を元の日に確定するため） */
  onBeforeDateChange?: () => void;
}

/**
 * 習慣（やりとげたいこと）を日付単位で管理するフック
 * - 「1日の開始時刻」設定を考慮した今日を基準にする
 * - 上部カレンダー（週ストリップ / 月グリッド）で他の日を選択して閲覧・編集できる
 * - アプリ復帰時にも読み直し、日付が変わっていれば新しい今日へ移る
 * - 未来の日は追加・編集のみ可能で、完了チェックは当日から
 */
export const useDailyHabits = ({ onBeforeDateChange }: UseDailyHabitsOptions = {}) => {
  const initialToday = getEffectiveToday(0);
  const [today, setToday] = useState<string>(initialToday);
  const [selectedDate, setSelectedDate] = useState<string>(initialToday);
  const [items, setItems] = useState<HabitItem[]>([]);
  const [summary, setSummary] = useState<HabitSummaryByDate>({});
  // 引き継ぎ候補（選択日より前・直近14日の項目をタイトルでまとめたもの。現在の一覧との重複除外は表示時）
  const [recentCandidates, setRecentCandidates] = useState<HabitItem[]>([]);
  const [calendarMode, setCalendarModeState] = useState<HabitCalendarMode>('week');
  const [isLoading, setIsLoading] = useState(true);

  // blur による確定と別ボタンのタップが同じレンダー内で連続しても
  // 互いの更新を上書きしないよう、最新値を同期的に保持する
  const itemsRef = useRef<HabitItem[]>([]);
  const dateRef = useRef<string>(initialToday);
  const todayRef = useRef<string>(initialToday);
  // 「今日」を表示中なら、日付が変わったときに自動で新しい今日へ追従する
  const followTodayRef = useRef(true);
  // 最後に読めた「1日の開始時刻」。復帰時に通信を待たず今日を決めるために持つ（null は未取得）
  const dayStartHourRef = useRef<number | null>(null);
  const onBeforeDateChangeRef = useRef(onBeforeDateChange);
  useEffect(() => {
    onBeforeDateChangeRef.current = onBeforeDateChange;
  }, [onBeforeDateChange]);
  const loadGeneration = useRef(0);
  const loadingRef = useRef(true);
  // いま表示している項目がどの日のものか。同じ日を読み直すときは一覧を消さずに裏で差し替える
  const loadedDateRef = useRef<string | null>(null);

  const loadDate = useCallback(async (date: string) => {
    const request = ++loadGeneration.current;
    dateRef.current = date;
    // すでにその日の項目を表示しているなら読み込み中にはせず、取れた結果で静かに置き換える
    // （タブを開くたびの再読み込みと Firestore 同期後の読み直しで、一覧が消えて出るチラつきを防ぐ。
    //   読み込み中の編集は persist が世代を進めるので、古い結果で巻き戻ることはない）
    const silent = loadedDateRef.current === date;
    if (!silent) {
      loadingRef.current = true;
      setIsLoading(true);
    }
    // 全日分を読む（1日1件の小さなデータ）。カレンダーの塗り・鎖、「つづいている日数」、引き継ぎ候補のすべてに使う
    const byDate = await loadAllHabits();
    if (request !== loadGeneration.current) return;
    itemsRef.current = byDate[date] ?? [];
    loadedDateRef.current = date;
    setItems(itemsRef.current);
    setSummary(summarize(byDate));
    setRecentCandidates(collectRecentHabitSuggestions(byDate, date));
    loadingRef.current = false;
    setIsLoading(false);
  }, []);

  /** 「今日」を計算し直し、今日を表示中なら新しい今日へ移って、キャッシュから表示する */
  const showCurrentDate = useCallback(
    async (dayStartHour: number) => {
      const effectiveToday = getEffectiveToday(dayStartHour);
      const target = followTodayRef.current ? effectiveToday : dateRef.current;
      if (target !== dateRef.current) onBeforeDateChangeRef.current?.();
      todayRef.current = effectiveToday;
      setToday(effectiveToday);
      setSelectedDate(target);
      await loadDate(target);
    },
    [loadDate]
  );

  const reload = useCallback(async () => {
    try {
      // 設定の取得は通信を待つことがあるので、開始時刻が分かっていれば先に日付を切り替える
      if (dayStartHourRef.current !== null) await showCurrentDate(dayStartHourRef.current);
      const settings = await loadUserSettings();
      const dayStartHour = settings?.dayStartHour ?? 0;
      dayStartHourRef.current = dayStartHour;
      // まずキャッシュから即座に表示し、その後 Firestore で最新化できたら表示し直す
      await showCurrentDate(dayStartHour);
      const synced = await syncHabitsFromFirestore();
      if (synced) {
        // 同期中にユーザーが別の日へ移動していても、現在の選択日を読み直す
        await loadDate(dateRef.current);
      }
    } catch (error) {
      console.error('Failed to reload habits:', error);
    }
  }, [loadDate, showCurrentDate]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // アプリ復帰時: 日付が変わっていれば、別の日を見ていても開き直したときと同じく今日へ戻す
  useAppResume(() => {
    if (getEffectiveToday(dayStartHourRef.current ?? 0) !== todayRef.current) {
      followTodayRef.current = true;
    }
    void reload();
  });

  // 表示モードは端末に記憶したものを復元する
  useEffect(() => {
    let mounted = true;
    void loadHabitCalendarMode().then((mode) => {
      if (mounted) setCalendarModeState(mode);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const setCalendarMode = useCallback((mode: HabitCalendarMode) => {
    setCalendarModeState(mode);
    void saveHabitCalendarMode(mode);
  }, []);

  const selectDate = useCallback(
    (date: string) => {
      followTodayRef.current = date === todayRef.current;
      setSelectedDate(date);
      void loadDate(date);
    },
    [loadDate]
  );

  const goToToday = useCallback(() => selectDate(todayRef.current), [selectDate]);
  const goToPreviousDay = useCallback(
    () => selectDate(addDaysToDateString(dateRef.current, -1)),
    [selectDate]
  );
  const goToNextDay = useCallback(() => selectDate(addDaysToDateString(dateRef.current, 1)), [selectDate]);
  const goToPreviousWeek = useCallback(
    () => selectDate(addDaysToDateString(dateRef.current, -7)),
    [selectDate]
  );
  const goToNextWeek = useCallback(
    () => selectDate(addDaysToDateString(dateRef.current, 7)),
    [selectDate]
  );
  const goToPreviousMonth = useCallback(
    () => selectDate(addMonthsToDateString(dateRef.current, -1)),
    [selectDate]
  );
  const goToNextMonth = useCallback(
    () => selectDate(addMonthsToDateString(dateRef.current, 1)),
    [selectDate]
  );
  /** 年月ピッカーからの移動。今月なら今日、それ以外は同じ日付（月末で丸め）へ */
  const goToMonth = useCallback(
    (year: number, month: number) => {
      const prefix = `${year}-${String(month).padStart(2, '0')}`;
      if (todayRef.current.startsWith(prefix)) {
        selectDate(todayRef.current);
        return;
      }
      const current = parseLocalDateString(dateRef.current);
      const day = current ? current.getDate() : 1;
      const lastDay = new Date(year, month, 0).getDate();
      selectDate(formatDateToString(new Date(year, month - 1, Math.min(day, lastDay))));
    },
    [selectDate]
  );

  const persist = useCallback((next: HabitItem[]) => {
    if (loadingRef.current) return;
    // 保存直前に始まった読み込みで編集結果が巻き戻らないようにする。
    loadGeneration.current++;
    const date = dateRef.current;
    itemsRef.current = next;
    setItems(next);
    setSummary((prev) => ({
      ...prev,
      [date]: {
        total: next.length,
        completed: next.filter((item) => item.completed).length,
      },
    }));
    void saveHabitsByDate(date, next);
  }, []);

  const addHabit = useCallback(
    (title: string, sourceWeeklyGoalId?: string): boolean => {
      if (loadingRef.current) return false;
      const next = addHabitItem(itemsRef.current, title);
      if (!next) return false;
      if (sourceWeeklyGoalId) next[next.length - 1].sourceWeeklyGoalId = sourceWeeklyGoalId;
      persist(next);
      return true;
    },
    [persist]
  );

  const addHabits = useCallback(
    (titles: string[]): number => {
      if (loadingRef.current) return 0;
      const { list, added } = addHabitItems(itemsRef.current, titles);
      if (added > 0) persist(list);
      return added;
    },
    [persist]
  );

  const toggleHabit = useCallback(
    (id: string) => {
      // 未来の日は完了チェックできない
      if (dateRef.current > todayRef.current) return;
      persist(toggleHabitItem(itemsRef.current, id));
    },
    [persist]
  );

  const updateHabitTitle = useCallback(
    (id: string, title: string): boolean => {
      if (loadingRef.current) return false;
      const next = updateHabitItemTitle(itemsRef.current, id, title);
      if (!next) return false;
      persist(next);
      return true;
    },
    [persist]
  );

  const removeHabit = useCallback(
    (id: string) => {
      const next = removeHabitItem(itemsRef.current, id);
      if (next) persist(next);
    },
    [persist]
  );

  const completedCount = items.filter((item) => item.completed).length;
  // 見せる候補は残り枠の数まで（「すべて追加」で必ず全部入るように）。追加すると候補は減っていく
  const suggestions = filterHabitSuggestions(recentCandidates, items);
  // 今日まででつづいている日数と、減らない累計。項目の保存（persist）で summary が更新されるとすぐ追従する
  const streakStats = useMemo(() => getHabitStreakStats(summary, today), [summary, today]);

  return {
    today,
    selectedDate,
    isToday: selectedDate === today,
    isFuture: selectedDate > today,
    weekDates: getWeekDateStrings(selectedDate),
    summary,
    streakStats,
    calendarMode,
    items: isLoading ? [] : items,
    isLoading,
    completedCount,
    canAdd: !isLoading && items.length < MAX_HABITS_PER_DAY,
    maxCount: MAX_HABITS_PER_DAY,
    suggestions: isLoading ? [] : suggestions,
    selectDate,
    goToToday,
    goToPreviousDay,
    goToNextDay,
    goToPreviousWeek,
    goToNextWeek,
    goToPreviousMonth,
    goToNextMonth,
    goToMonth,
    setCalendarMode,
    addHabit,
    addHabits,
    toggleHabit,
    updateHabitTitle,
    removeHabit,
    reload,
  };
};
