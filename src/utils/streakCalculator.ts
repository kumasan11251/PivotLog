/**
 * ストリーク計算ユーティリティ
 * useTodayDiary フック外でも使えるように純粋関数として分離
 */

import type { DiaryEntry } from './storage';
import { getEffectiveToday, addDaysToDateString } from './dateUtils';

/**
 * ストリーク計算の結果
 */
export interface StreakResult {
  streakDays: number;
  totalDays: number;
}

/**
 * 日記エントリの配列からストリーク（連続記録日数）を計算する
 * @param diaries 日記エントリの配列
 * @param dayStartHour 1日の開始時刻（0-12、デフォルト0）
 */
export const calculateStreakFromEntries = (
  diaries: DiaryEntry[],
  dayStartHour: number = 0
): StreakResult => {
  const totalDays = diaries.length;

  if (totalDays === 0) {
    return { streakDays: 0, totalDays: 0 };
  }

  // 日記の日付は現地の暦日。UTC として解釈すると米国などでは前日にずれる。
  const dates = new Set(diaries.map(entry => entry.date));
  const today = getEffectiveToday(dayStartHour);
  let day = dates.has(today) ? today : addDaysToDateString(today, -1);
  let streak = 0;
  while (dates.has(day)) {
    streak++;
    day = addDaysToDateString(day, -1);
  }

  return { streakDays: streak, totalDays };
};

/**
 * ストリーク日数に応じたマイルストーン絵文字を取得
 * @param days 連続記録日数
 */
export const getStreakEmoji = (days: number): string => {
  if (days >= 365) return '🏆';
  if (days >= 100) return '💎';
  if (days >= 30) return '🌟';
  if (days >= 14) return '✨';
  if (days >= 7) return '🎉';
  if (days >= 3) return '🔥';
  if (days > 0) return '📝';
  return '';
};
