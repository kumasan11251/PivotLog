import type { HabitItem, HabitsByDate } from '../types/habit';
import { MAX_HABITS_PER_DAY, MAX_HABIT_TITLE_LENGTH } from '../types/habit';
import { addDaysToDateString } from './dateUtils';

/**
 * 習慣リストに対する純粋な操作（日次・週次で共通利用）
 * いずれも元の配列は変更せず、新しい配列を返す
 */

const generateId = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const normalizeTitle = (title: string): string => title.trim().slice(0, MAX_HABIT_TITLE_LENGTH);

/** 1件追加。空文字・上限超過なら null */
export const addHabitItem = (list: HabitItem[], title: string): HabitItem[] | null => {
  const trimmed = normalizeTitle(title);
  if (!trimmed || list.length >= MAX_HABITS_PER_DAY) return null;
  return [
    ...list,
    { id: generateId(), title: trimmed, completed: false, createdAt: new Date().toISOString() },
  ];
};

/** 複数追加（空き枠分だけ、同じタイトルは除外）。追加件数も返す */
export const addHabitItems = (
  list: HabitItem[],
  titles: string[]
): { list: HabitItem[]; added: number } => {
  const existing = new Set(list.map((item) => item.title));
  const remaining = MAX_HABITS_PER_DAY - list.length;
  if (remaining <= 0) return { list, added: 0 };
  const now = new Date().toISOString();
  const newItems: HabitItem[] = [];
  for (const title of titles) {
    const trimmed = normalizeTitle(title);
    if (!trimmed || existing.has(trimmed) || newItems.length >= remaining) continue;
    existing.add(trimmed);
    newItems.push({ id: generateId(), title: trimmed, completed: false, createdAt: now });
  }
  return newItems.length === 0 ? { list, added: 0 } : { list: [...list, ...newItems], added: newItems.length };
};

/** 完了状態を反転 */
export const toggleHabitItem = (list: HabitItem[], id: string): HabitItem[] =>
  list.map((item) => {
    if (item.id !== id) return item;
    if (item.completed) {
      // Firestore は undefined の値を受け付けないので、キーごと外す
      const { completedAt: _completedAt, ...rest } = item;
      return { ...rest, completed: false };
    }
    return { ...item, completed: true, completedAt: new Date().toISOString() };
  });

/** タイトルを更新。空文字・対象なしなら null */
export const updateHabitItemTitle = (
  list: HabitItem[],
  id: string,
  title: string
): HabitItem[] | null => {
  const trimmed = normalizeTitle(title);
  if (!trimmed || !list.some((item) => item.id === id)) return null;
  return list.map((item) => (item.id === id ? { ...item, title: trimmed } : item));
};

/** 1件削除。対象なしなら null */
export const removeHabitItem = (list: HabitItem[], id: string): HabitItem[] | null => {
  if (!list.some((item) => item.id === id)) return null;
  return list.filter((item) => item.id !== id);
};

/** 引き継ぎ候補を集めるときに、選択日から何日前まで見るか */
export const HABIT_SUGGESTION_LOOKBACK_DAYS = 14;

/**
 * 候補をまとめるときの「同じ習慣」の目印: 数字だけを伏せたタイトル
 * （「腕立て伏せ10回」→「腕立て伏せ11回」のように数を少しずつ変える使い方では、古い数の候補は要らないため）
 * 全角数字は半角にそろえる。数字を含まないタイトルはそのまま（完全一致で見る）
 */
export const habitFamilyKey = (title: string): string =>
  title.trim().normalize('NFKC').replace(/\d+(?:\.\d+)?/g, '#');

/**
 * 引き継ぎ候補: 選択日より前・直近 lookbackDays 日の項目を「同じ習慣」（habitFamilyKey）でまとめたもの
 * - 数字だけ違う項目は、最後に登場したもの（最新の数）だけを候補にする
 * - 並びは「最後に登場した日が新しい順 → 登場回数が多い順 → その日の並び順」。前日の項目が先頭に来る
 * - 1日だけ外した習慣も、しばらくは候補に残る（1日外す＝やめる、ではないため）
 * - 各タイトルは最後に登場した日の項目（id 付き）で返す。現在のリストとの重複除外は filterHabitSuggestions で行う
 */
export const collectRecentHabitSuggestions = (
  byDate: HabitsByDate,
  date: string,
  lookbackDays: number = HABIT_SUGGESTION_LOOKBACK_DAYS
): HabitItem[] => {
  const lowerBound = addDaysToDateString(date, -lookbackDays);
  const dates = Object.keys(byDate)
    .filter((key) => key < date && key >= lowerBound && (byDate[key]?.length ?? 0) > 0)
    .sort()
    .reverse();
  const stats = new Map<string, { item: HabitItem; lastDate: string; count: number; order: number }>();
  for (const day of dates) {
    byDate[day].forEach((item, index) => {
      const title = item.title.trim();
      if (!title) return;
      const key = habitFamilyKey(title);
      const found = stats.get(key);
      if (found) {
        found.count += 1;
      } else {
        // 日付は新しい順に見ているので、最初に出会ったものが「最後に登場した日」の項目
        stats.set(key, { item: { ...item, title }, lastDate: day, count: 1, order: index });
      }
    });
  }
  return [...stats.values()]
    .sort((a, b) => {
      if (a.lastDate !== b.lastDate) return a.lastDate < b.lastDate ? 1 : -1;
      if (a.count !== b.count) return b.count - a.count;
      return a.order - b.order;
    })
    .map((entry) => entry.item);
};

/**
 * 引き継ぎ候補のうち、現在のリストに同じタイトルがないものを「残り枠の数」まで
 * （空なら3件、1件あれば2件。候補が多いと選ぶのに迷い、「すべて追加」を押しても枠の分しか入らず食い違うため、
 *   見せる数と入る数を一致させる）
 */
export const filterHabitSuggestions = (candidates: HabitItem[], current: HabitItem[]): HabitItem[] => {
  const existing = new Set(current.map((item) => habitFamilyKey(item.title)));
  const remaining = Math.max(0, MAX_HABITS_PER_DAY - current.length);
  return candidates.filter((item) => !existing.has(habitFamilyKey(item.title))).slice(0, remaining);
};
