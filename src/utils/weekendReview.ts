import { ja } from '../i18n/messages';
/**
 * 週末のふりかえり（日曜のホームに出すステップカード）の判定を集めた純粋関数。
 *
 * 流れは「今日の日記 → 今日の習慣をチェック → 今週の目標をチェック → 週間ふりかえりを生成 → 来週の目標を決める」。
 * 順番は推奨として見せるだけで、どのステップからでも入れる。5行はどれも同じ形の「行」で、
 * 生成の行もタップで週間ふりかえり画面へ進むだけ（生成ボタンはその画面にひとつ。右側の状態文字で様子を伝える）。
 * 画面側の状態（Firestore・端末キャッシュ）はフックで集め、ここでは表示用の形に整えるだけにしてテストしやすくしている
 */
import { addDaysToDateString, getDaysSinceWeekStart, parseLocalDateString, getWeekDateStrings } from './dateUtils';

/** sunday: 5ステップのカード。monday: 先週のふりかえりが未生成のときだけ出す1行版 */
export type WeekendReviewVariant = 'sunday' | 'monday';

export type WeekendReviewStepKey = 'diary' | 'habits' | 'weeklyGoals' | 'generate' | 'nextWeek';

/** done: 済み。todo: これから。none: 対象がない（習慣や目標を書いていない）ので飛ばしてよい */
export type WeekendReviewStepStatus = 'done' | 'todo' | 'none';

export interface WeekendReviewStep {
  key: WeekendReviewStepKey;
  status: WeekendReviewStepStatus;
  /** 見出し（「今日の日記を書く」など） */
  title: string;
  /** 右側に添える短い状態（「3/5 完了」など）。空なら出さない */
  detail: string;
}

/** 週末のふりかえりカードを出す日か（1日の開始時刻を考慮した今日を渡す） */
export const getWeekendReviewVariant = (today: string): WeekendReviewVariant | null => {
  const date = parseLocalDateString(today);
  if (!date) return null;
  const dayIndex = getDaysSinceWeekStart(date);
  if (dayIndex === 6) return 'sunday';
  if (dayIndex === 0) return 'monday';
  return null;
};

/**
 * ふりかえりの対象週の月曜（YYYY-MM-DD）。日曜は今週、月曜は先週
 * （`getReviewableWeekKey` と同じ約束を、週の目標のキー形式で返す）
 */
export const getWeekendReviewWeekStart = (today: string, variant: WeekendReviewVariant): string => {
  const monday = getWeekDateStrings(today)[0];
  return variant === 'sunday' ? monday : addDaysToDateString(monday, -7);
};

export interface WeekendReviewInput {
  /** 今日の日記があるか */
  hasDiaryEntry: boolean;
  /** 今日の習慣（項目数と完了数） */
  habits: { completed: number; total: number };
  /** 対象週の「今週、やりとげたいこと」 */
  weeklyGoals: { completed: number; total: number };
  /** 対象週の週間ふりかえりが生成済みか */
  hasInsight: boolean;
  /** 来週の目標（決めた数と、ふりかえりの候補のうち未選択の数） */
  nextWeek: { goalCount: number; candidateCount: number; unresolvedCandidateCount: number };
  /** 今日、カードから開いて見に行ったステップ（習慣・目標は「見た」で済みにする） */
  viewedSteps: WeekendReviewStepKey[];
}

type ReviewCopy = (key: keyof typeof ja, params?: Record<string, number>) => string;
const japanese: ReviewCopy = (key, params) =>
  ja[key].replace(/{{(\w+)}}/g, (_, name) => String(params?.[name]));

/**
 * 「チェックする」系のステップの状態。
 * 未チェック＝未完了が正しいので、全部チェックは求めない。項目があるなら「見に行った」で済みにする
 */
const checklistStatus = (
  count: { completed: number; total: number },
  viewed: boolean,
  t: ReviewCopy
): { status: WeekendReviewStepStatus; detail: string } => {
  if (count.total === 0) return { status: 'none', detail: '' };
  if (count.completed === count.total || viewed) return { status: 'done', detail: t('checkCount', count) };
  return { status: 'todo', detail: t('checkCount', count) };
};

/** 5ステップの状態を組み立てる（表示順） */
export const buildWeekendReviewSteps = (input: WeekendReviewInput, t: ReviewCopy = japanese): WeekendReviewStep[] => {
  const viewed = new Set(input.viewedSteps);
  const habits = checklistStatus(input.habits, viewed.has('habits'), t);
  const goals = checklistStatus(input.weeklyGoals, viewed.has('weeklyGoals'), t);

  const nextWeek = ((): { status: WeekendReviewStepStatus; detail: string } => {
    const { goalCount, candidateCount, unresolvedCandidateCount } = input.nextWeek;
    if (goalCount > 0) return { status: 'done', detail: t('pickedCount', { n: goalCount }) };
    if (input.hasInsight && candidateCount > 0 && unresolvedCandidateCount === 0) {
      return { status: 'done', detail: t('picked') };
    }
    if (input.hasInsight && unresolvedCandidateCount > 0) return { status: 'todo', detail: t('optionsCount', { n: unresolvedCandidateCount }) };
    if (input.hasInsight) return { status: 'todo', detail: t('oneGoal') };
    return { status: 'todo', detail: t('after') };
  })();

  return [
    {
      key: 'diary',
      status: input.hasDiaryEntry ? 'done' : 'todo',
      title: t('writeToday'),
      detail: input.hasDiaryEntry ? t('written') : '',
    },
    { key: 'habits', status: habits.status, title: t('checkHabits'), detail: habits.status === 'none' ? t('noItems') : habits.detail },
    {
      key: 'weeklyGoals',
      status: goals.status,
      title: t('checkGoals'),
      detail: goals.status === 'none' ? t('noGoals') : goals.detail,
    },
    { key: 'generate', status: input.hasInsight ? 'done' : 'todo', title: t('reviewWeek'), detail: input.hasInsight ? t('generated') : '' },
    { key: 'nextWeek', status: nextWeek.status, title: t('planWeek'), detail: nextWeek.detail },
  ];
};

/** 済み（対象なしも含む）の数。カード表示の計測に使う */
export const countSettledSteps = (steps: WeekendReviewStep[]): number =>
  steps.filter((step) => step.status !== 'todo').length;

/** 全ステップが済み（対象なしも含む）か */
export const isWeekendReviewComplete = (steps: WeekendReviewStep[]): boolean =>
  steps.every((step) => step.status !== 'todo');

export interface GenerateAvailabilityInput {
  hasInsight: boolean;
  isGenerating: boolean;
  /** 対象週の日記の日数 */
  entryCount: number;
  /** 生成に必要な最低日数 */
  minEntries: number;
  isPremium: boolean;
  /** 無料ユーザーの今月の残り回数（プレミアムは null） */
  remainingThisMonth: number | null;
}

/**
 * ready: 生成できる。generating: 生成中。done: 生成済み。
 * insufficient: 記録が足りない。free_used: 無料枠を使い切った月（ペイウォールへは飛ばさず言い換えるだけ）
 */
export type GenerateAvailability = 'ready' | 'generating' | 'done' | 'insufficient' | 'free_used';

export const getGenerateAvailability = (input: GenerateAvailabilityInput): GenerateAvailability => {
  if (input.hasInsight) return 'done';
  if (input.isGenerating) return 'generating';
  if (input.entryCount < input.minEntries) return 'insufficient';
  if (!input.isPremium && input.remainingThisMonth !== null && input.remainingThisMonth <= 0) return 'free_used';
  return 'ready';
};

/**
 * 生成の行の右側に添える短い状態。行はどの状態でもタップで週間ふりかえり画面へ進める
 * （足りない・使い切ったときの説明と生成ボタンは、その画面がまとめて持つ）
 */
export const getGenerateStepDetail = (availability: GenerateAvailability, entryCount: number, minEntries: number, t: ReviewCopy = japanese): string => {
  switch (availability) {
    case 'done':
      return t('generated');
    case 'generating':
      return t('generating');
    case 'insufficient':
      return t('entryCount', { n: entryCount, min: minEntries });
    case 'free_used':
      return t('freeUsed');
    case 'ready':
      return '';
  }
};
