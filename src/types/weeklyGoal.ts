export const MAX_WEEKLY_GOALS = 3;
export const MAX_WEEKLY_GOAL_TITLE_LENGTH = 40;

export interface WeeklyGoal {
  id: string;
  title: string;
  completed: boolean;
  sourceId?: string;
}

export interface WeeklyGoals {
  goals: WeeklyGoal[];
  /** 前週の目標について、この週で選んだ扱い。元の週は変更しない。 */
  /**
   * 前週の目標・ふりかえり候補ごとの扱い。
   * 'smaller' は旧バージョンの「小さくする」が保存した値（現行UIには無いが、読み取り互換のため残す）
   */
  resolutions: Record<string, 'continue' | 'smaller' | 'end'>;
}

export const emptyWeeklyGoals = (): WeeklyGoals => ({ goals: [], resolutions: {} });
