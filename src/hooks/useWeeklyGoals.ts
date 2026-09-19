import { useCallback, useEffect, useRef, useState } from 'react';
import { emptyWeeklyGoals, type WeeklyGoals } from '../types/weeklyGoal';
import { addDaysToDateString } from '../utils/dateUtils';
import { loadWeeklyGoals, subscribeWeeklyGoals, syncWeeklyGoals, updateWeeklyGoals } from '../utils/weeklyGoalStorage';

/** 呼び出し側は UID + week を key にして、週・アカウント変更時に再マウントする。 */
export const useWeeklyGoals = (uid: string | null, week: string, isActive: boolean) => {
  const [current, setCurrent] = useState<WeeklyGoals>(emptyWeeklyGoals);
  const [previous, setPrevious] = useState<WeeklyGoals>(emptyWeeklyGoals);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const request = ++generation.current;
    const [value, prev] = await Promise.all([loadWeeklyGoals(uid, week), loadWeeklyGoals(uid, addDaysToDateString(week, -7))]);
    if (!mounted.current || request !== generation.current) return;
    setCurrent(value);
    setPrevious(prev);
    setLoading(false);
    setError(null);
  }, [uid, week]);
  const refresh = useCallback(() => {
    void reload().catch(() => {
      if (mounted.current) setError('週の目標を読み込めませんでした。再読み込みしてください。');
    });
  }, [reload]);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeWeeklyGoals(refresh);
    refresh();
    return () => { mounted.current = false; generation.current++; unsubscribe(); };
  }, [refresh]);
  useEffect(() => {
    if (!isActive) return;
    refresh();
    void syncWeeklyGoals(uid).catch(() => {});
  }, [uid, isActive, refresh]);

  const mutate = async (update: (value: WeeklyGoals) => WeeklyGoals | null): Promise<boolean> => {
    if (busy.current || loading) return false;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      const changed = await updateWeeklyGoals(uid, week, update);
      await reload();
      void syncWeeklyGoals(uid).catch(() => {});
      return changed;
    } catch {
      if (mounted.current) setError('保存できませんでした。入力内容を確認して、もう一度お試しください。');
      return false;
    } finally {
      busy.current = false;
      if (mounted.current) setSaving(false);
    }
  };
  return { current, previous, loading, saving, error, mutate, refresh };
};
