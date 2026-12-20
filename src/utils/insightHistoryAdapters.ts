import { periodLabel } from '../i18n/dates';
import type { InsightHistoryItem } from '../types/insightHistory';
import type { WeeklyInsightDocument, MonthlyInsightDocument } from '../services/firebase/firestore';
import { getMonthDisplayFull } from './monthUtils';

/**
 * 週キーをパースして年と週番号を返す
 */
function formatWeekKey(weekKey: string): { year: number; weekNumber: number } {
  const match = weekKey.match(/^(\d{4})-W(\d{2})$/);
  if (!match) {
    return { year: 0, weekNumber: 0 };
  }
  return {
    year: parseInt(match[1], 10),
    weekNumber: parseInt(match[2], 10),
  };
}

/**
 * 日付範囲を短い形式で表示
 */
function formatDateRangeShort(startDate: string, endDate: string): string {
  const [, startMonth, startDay] = startDate.split('-').map(Number);
  const [, endMonth, endDay] = endDate.split('-').map(Number);
  return `${startMonth}/${startDay} 〜 ${endMonth}/${endDay}`;
}

/**
 * WeeklyInsightDocument → InsightHistoryItem 変換
 */
export function weeklyToHistoryItem(doc: WeeklyInsightDocument, locale = 'ja-JP'): InsightHistoryItem {
  const { year, weekNumber } = formatWeekKey(doc.weekKey);
  // V3 は良かったこと・変えたいことの見出しをタグに、良かったことの本文を要約に使う
  const isV3 = doc.schemaVersion === 3 && !!doc.good && !!doc.change;
  const tags = isV3
    ? [doc.good!.headline, doc.change!.headline].filter(Boolean).map((title) => ({ title }))
    : doc.patterns.map((p) => ({ title: p.title }));
  return {
    key: doc.weekKey,
    title: locale.startsWith('en') ? `Week ${weekNumber}, ${year}` : `${year}年 第${weekNumber}週`,
    dateRange: locale.startsWith('en') ? periodLabel(doc.weekStartDate, doc.weekEndDate, locale) : formatDateRangeShort(doc.weekStartDate, doc.weekEndDate),
    summary: isV3 ? doc.good!.body : doc.summary,
    entryCount: doc.entryCount,
    tags: tags.length > 0 ? tags : undefined,
    iconName: 'analytics',
  };
}

/**
 * MonthlyInsightDocument → InsightHistoryItem 変換
 */
export function monthlyToHistoryItem(doc: MonthlyInsightDocument, locale = 'ja-JP'): InsightHistoryItem {
  return {
    key: doc.monthKey,
    title: locale.startsWith('en')
      ? new Date(doc.monthKey + '-01T12:00:00').toLocaleDateString(locale, { month: 'long', year: 'numeric' })
      : getMonthDisplayFull(doc.monthKey),
    dateRange: undefined,
    summary: doc.lifeContextSummary ?? doc.summary,
    entryCount: doc.entryCount,
    tags: undefined,
    iconName: 'calendar',
  };
}
