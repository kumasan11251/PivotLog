/**
 * 記録一覧のインサイトボタン（週間・月間）の表示状態を管理するフック
 *
 * 「生成」バッジは直近の対象（週は getReviewableWeekKey＝月〜土は先週・日曜は今週、月は先月）が
 * 未生成で、かつ記録が足りているときだけ出す。
 * 記録一覧はタブ切り替えで生き続けるため、対象の週・月はマウント時に固定せず、
 * フォーカス時・アプリ復帰時に「今日」から計算し直す（週・月をまたいでも過去の週・月を見続けない）。
 */

import { useState, useCallback, useEffect } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  getDiariesByDateRangeFromFirestore,
  getWeeklyInsightFromFirestore,
  getMonthlyInsightFromFirestore,
} from '../services/firebase/firestore';
import { useWeeklyInsightContext } from '../contexts/WeeklyInsightContext';
import { useMonthlyInsightContext } from '../contexts/MonthlyInsightContext';
import {
  MIN_ENTRIES_FOR_INSIGHT,
  getReviewableWeekKey,
  getWeekInfoFromKey,
} from '../utils/weekUtils';
import {
  MIN_ENTRIES_FOR_MONTHLY_INSIGHT,
  getLastMonthKey,
  getMonthInfoFromKey,
} from '../utils/monthUtils';

interface PeriodStatus {
  /** 対象の週・月のキー（未取得なら null） */
  key: string | null;
  entryCount: number;
  isGenerated: boolean;
}

const INITIAL_STATUS: PeriodStatus = { key: null, entryCount: 0, isGenerated: false };

export interface InsightButtonStatus {
  weeklyEntryCount: number;
  hasWeeklyInsight: boolean;
  canGenerateWeekly: boolean;
  isWeeklyGenerating: boolean;
  monthlyEntryCount: number;
  hasMonthlyInsight: boolean;
  canGenerateMonthly: boolean;
  isMonthlyGenerating: boolean;
}

export const useInsightButtonStatus = (): InsightButtonStatus => {
  const weeklyContext = useWeeklyInsightContext();
  const monthlyContext = useMonthlyInsightContext();
  const [weekly, setWeekly] = useState<PeriodStatus>(INITIAL_STATUS);
  const [monthly, setMonthly] = useState<PeriodStatus>(INITIAL_STATUS);

  const refreshWeekly = useCallback(async () => {
    const weekKey = getReviewableWeekKey(new Date());
    const { startDate, endDate } = getWeekInfoFromKey(weekKey);
    try {
      const [entries, cached] = await Promise.all([
        getDiariesByDateRangeFromFirestore(startDate, endDate),
        getWeeklyInsightFromFirestore(weekKey),
      ]);
      setWeekly({ key: weekKey, entryCount: entries.length, isGenerated: !!cached });
    } catch (err) {
      console.error('週間インサイトの状態確認に失敗:', err);
    }
  }, []);

  const refreshMonthly = useCallback(async () => {
    const monthKey = getLastMonthKey();
    const { startDate, endDate } = getMonthInfoFromKey(monthKey);
    try {
      const [entries, cached] = await Promise.all([
        getDiariesByDateRangeFromFirestore(startDate, endDate),
        getMonthlyInsightFromFirestore(monthKey),
      ]);
      setMonthly({ key: monthKey, entryCount: entries.length, isGenerated: !!cached });
    } catch (err) {
      console.error('月間インサイトの状態確認に失敗:', err);
    }
  }, []);

  const refresh = useCallback(() => {
    refreshWeekly();
    refreshMonthly();
  }, [refreshWeekly, refreshMonthly]);

  // 画面フォーカス時（インサイト画面から戻ったときなど）
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh])
  );

  // アプリが前面に戻ったとき（開きっぱなしで日付・週・月をまたいだ場合）
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  // バックグラウンド生成の完了を受けて状態を更新
  const { subscribeToCompletion: subscribeWeekly, getGenerationStatus: getWeeklyStatus } = weeklyContext;
  const { subscribeToCompletion: subscribeMonthly, getGenerationStatus: getMonthlyStatus } = monthlyContext;

  useEffect(() => {
    if (!weekly.key) return;
    return subscribeWeekly(weekly.key, () => {
      refreshWeekly();
    });
  }, [weekly.key, subscribeWeekly, refreshWeekly]);

  useEffect(() => {
    if (!monthly.key) return;
    return subscribeMonthly(monthly.key, () => {
      refreshMonthly();
    });
  }, [monthly.key, subscribeMonthly, refreshMonthly]);

  const canGenerateWeekly = weekly.entryCount >= MIN_ENTRIES_FOR_INSIGHT;
  const canGenerateMonthly = monthly.entryCount >= MIN_ENTRIES_FOR_MONTHLY_INSIGHT;

  return {
    weeklyEntryCount: weekly.entryCount,
    hasWeeklyInsight: weekly.isGenerated,
    canGenerateWeekly,
    isWeeklyGenerating: !!weekly.key && getWeeklyStatus(weekly.key) === 'generating',
    monthlyEntryCount: monthly.entryCount,
    hasMonthlyInsight: monthly.isGenerated,
    canGenerateMonthly,
    isMonthlyGenerating: !!monthly.key && getMonthlyStatus(monthly.key) === 'generating',
  };
};
