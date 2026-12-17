import { getWeekDateStrings } from './dateUtils';
import { MAX_WEEKLY_GOALS, MAX_WEEKLY_GOAL_TITLE_LENGTH, type WeeklyGoals } from '../types/weeklyGoal';

/** 習慣カレンダー・週次インサイト（ISO週）と同じ月曜始まり。年をまたぐ週も開始日で一意に識別する。 */
export const weeklyGoalKey = (date: string): string => getWeekDateStrings(date)[0];

export const addWeeklyGoal = (state: WeeklyGoals, title: string, id: string): WeeklyGoals | null => {
  const trimmed = title.trim().slice(0, MAX_WEEKLY_GOAL_TITLE_LENGTH);
  if (!trimmed || state.goals.length >= MAX_WEEKLY_GOALS) return null;
  return { ...state, goals: [...state.goals, { id, title: trimmed, completed: false }] };
};

export const resolveWeeklyGoal = (
  state: WeeklyGoals,
  sourceId: string,
  choice: 'continue' | 'smaller' | 'end',
  title: string,
  id: string,
  previousSource?: string
): WeeklyGoals | null => {
  if (state.resolutions[sourceId]) return null;
  const link = previousSource?.startsWith('wish:') ? previousSource : sourceId;
  const alreadyLinked = link.startsWith('wish:') && state.goals.some(goal => goal.sourceId === link);
  const next = choice === 'end' || alreadyLinked ? state : addWeeklyGoal(state, title, id);
  if (!next) return null;
  return {
    goals: choice === 'end' ? next.goals : next.goals.map((goal) => goal.id === id ? { ...goal, sourceId: link } : goal),
    resolutions: { ...next.resolutions, [sourceId]: choice },
  };
};
