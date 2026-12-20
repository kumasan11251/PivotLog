// 習慣カレンダーの達成度表現（日付の丸の塗り・達成日同士をつなぐ鎖・つづいている日数）の純粋ロジック
import { addDaysToDateString } from './dateUtils';

/** 1日分の達成度サマリー（useDailyHabits の HabitDaySummary と同じ形） */
export interface HabitDayCount {
  total: number;
  completed: number;
}

/**
 * - none: 項目なし
 * - planned: 項目はあるが1つも達成していない（予定・未達）
 * - partial: 一部達成
 * - full: 全部達成
 */
export type HabitAchievementLevel = 'none' | 'planned' | 'partial' | 'full';

export const getHabitAchievementLevel = (day?: HabitDayCount): HabitAchievementLevel => {
  if (!day || day.total <= 0) return 'none';
  if (day.completed >= day.total) return 'full';
  if (day.completed > 0) return 'partial';
  return 'planned';
};

/** 一部達成の塗りの下限・上限。1件でも達成すれば薄く色づき、全部達成で不透明になる */
const PARTIAL_FILL_MIN = 0.15;
const PARTIAL_FILL_RANGE = 0.45;

/** 日付の丸を塗る濃さ（0〜1）。0 は塗らない */
export const getHabitFillOpacity = (day?: HabitDayCount): number => {
  const level = getHabitAchievementLevel(day);
  if (level === 'full') return 1;
  if (level !== 'partial' || !day) return 0;
  return PARTIAL_FILL_MIN + (day.completed / day.total) * PARTIAL_FILL_RANGE;
};

/** 1つでもやりとげた日（鎖・つづいている日数の基準。「完璧だった日」ではなく「途切れなかった日」を数える） */
export const isHabitDayAchieved = (day?: HabitDayCount): boolean => {
  const level = getHabitAchievementLevel(day);
  return level === 'full' || level === 'partial';
};

/**
 * 隣り合う2日をつなぐ鎖の強さ
 * - none: どちらかが1つも達成していない（つながない）
 * - light: 両日ともやりとげたが、どちらかは一部達成（細く淡い線）
 * - strong: 両日とも全部達成（太く濃い線）
 */
export type HabitChainLink = 'none' | 'light' | 'strong';

export const getHabitChainLink = (a?: HabitDayCount, b?: HabitDayCount): HabitChainLink => {
  if (!isHabitDayAchieved(a) || !isHabitDayAchieved(b)) return 'none';
  return getHabitAchievementLevel(a) === 'full' && getHabitAchievementLevel(b) === 'full' ? 'strong' : 'light';
};

export interface HabitStreakStats {
  /** つづいている日数（1つでも達成した日）。今日がまだ未達なら昨日までを数える（今日の途中で途切れ扱いにしない） */
  current: number;
  /** これまでに1つでも達成した日数（今日まで）。途切れても減らない */
  totalAchievedDays: number;
}

export const getHabitStreakStats = (byDate: Record<string, HabitDayCount>, today: string): HabitStreakStats => {
  let totalAchievedDays = 0;
  for (const [date, day] of Object.entries(byDate)) {
    if (date <= today && isHabitDayAchieved(day)) totalAchievedDays++;
  }
  let cursor = isHabitDayAchieved(byDate[today]) ? today : addDaysToDateString(today, -1);
  let current = 0;
  while (isHabitDayAchieved(byDate[cursor])) {
    current++;
    cursor = addDaysToDateString(cursor, -1);
  }
  return { current, totalAchievedDays };
};

/**
 * 見出しの下に添える一行
 * - まだやりとげた日がなければ何も出さない（「0日」と数えない）
 * - 途切れているときも「0日」とは言わず、今日からつなげられることと、減らない累計を伝える
 */
export const formatHabitStreakLine = (stats: HabitStreakStats, english = false): string | null => {
  if (stats.totalAchievedDays <= 0) return null;
  if (english) {
    const total = `${stats.totalAchievedDays} ${stats.totalAchievedDays === 1 ? 'day' : 'days'} in total`;
    if (!stats.current) return `Start again today · ${total}`;
    const streak = `${stats.current}-day streak`;
    return stats.current === stats.totalAchievedDays ? streak : `${streak} · ${total}`;
  }
  const total = `これまで${stats.totalAchievedDays}日達成`;
  if (stats.current <= 0) return `今日からまたつなげられます ・ ${total}`;
  if (stats.current === stats.totalAchievedDays) return `${stats.current}日つづいています`;
  return `${stats.current}日つづいています ・ ${total}`;
};
