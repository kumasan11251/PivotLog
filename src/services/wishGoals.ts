/**
 * やりたいことの「次の一歩」と、習慣タブの「今週、やりとげたいこと」をつなぐ
 *
 * - 次の一歩を今週の目標に入れる（sourceId = `wish:{ノートID}` で印を付ける）
 * - 今週の目標でその一歩にチェックを付けたら、やりたいことの「これまでの一歩」に記録する
 *   （外したら記録も外す。記録の ID は `goal_{目標ID}` なので、付け外しで二重にならない）
 */
import { getCurrentUser } from './firebase/auth';
import { loadNotes, saveNote } from '../utils/noteStorage';
import { loadWeeklyGoals, syncWeeklyGoals, updateWeeklyGoals } from '../utils/weeklyGoalStorage';
import { addWeeklyGoal, weeklyGoalKey } from '../utils/weeklyGoalOps';
import {
  appendWishStep,
  createNoteId,
  normalizeWishStepText,
  parseWishGoalSourceId,
  wishGoalSourceId,
  wishStepIdForGoal,
  withWishPlan,
} from '../utils/lifeNotes';
import { MAX_WEEKLY_GOALS, type WeeklyGoal } from '../types/weeklyGoal';

export type AddWishStepToWeekResult = 'added' | 'exists' | 'full' | 'empty' | 'conflict';

/** このやりたいことの一歩が、today を含む週の目標に入っているか */
export const getWishGoal = async (noteId: string, today: string): Promise<WeeklyGoal | undefined> => {
  const uid = getCurrentUser()?.uid ?? null;
  const goals = await loadWeeklyGoals(uid, weeklyGoalKey(today));
  const sourceId = wishGoalSourceId(noteId);
  return goals.goals.find((goal) => goal.sourceId === sourceId);
};

/** 次の一歩を、today を含む週の「やりとげたいこと」に入れる */
export const addWishStepToWeek = async (
  noteId: string,
  stepText: string,
  today: string,
  replace?: WeeklyGoal
): Promise<AddWishStepToWeekResult> => {
  const title = normalizeWishStepText(stepText);
  if (!title) return 'empty';
  const uid = getCurrentUser()?.uid ?? null;
  const sourceId = wishGoalSourceId(noteId);
  let result: AddWishStepToWeekResult = 'added';
  await updateWeeklyGoals(uid, weeklyGoalKey(today), (value) => {
    const existing = value.goals.find(goal => goal.sourceId === sourceId);
    if (existing) {
      if (existing.title === title) {
        result = 'exists';
        return null;
      }
      if (!replace || existing.id !== replace.id || existing.title !== replace.title ||
          existing.completed !== replace.completed) {
        result = 'conflict';
        return null;
      }
      // 新しい一歩には別の ID を付け、前の達成記録を残す。
      return { ...value, goals: value.goals.map(goal => goal.id === existing.id
        ? { id: createNoteId(), title, sourceId, completed: false } : goal) };
    }
    if (value.goals.length >= MAX_WEEKLY_GOALS) {
      result = 'full';
      return null;
    }
    const goalId = createNoteId();
    const next = addWeeklyGoal(value, title, goalId);
    if (!next) {
      result = 'full';
      return null;
    }
    return { ...next, goals: next.goals.map((goal) => (goal.id === goalId ? { ...goal, sourceId } : goal)) };
  });
  if (result === 'added') void syncWeeklyGoals(uid).catch(() => {});
  return result;
};

/**
 * 今週の目標のチェックを付け外ししたとき、やりたいこと由来の目標なら一歩の記録に映す。
 * date はやった日（YYYY-MM-DD）
 */
export const syncWishStepFromGoal = async (goal: WeeklyGoal, completed: boolean, date: string): Promise<void> => {
  const noteId = parseWishGoalSourceId(goal.sourceId);
  if (!noteId) return;
  const uid = getCurrentUser()?.uid;
  const note = (await loadNotes()).find((n) => n.id === noteId && n.kind === 'wish');
  if (!note || getCurrentUser()?.uid !== uid) return;
  const stepId = wishStepIdForGoal(goal.id);
  const steps = note.steps ?? [];
  const title = normalizeWishStepText(goal.title);
  let nextStep = note.nextStep ?? '';
  let nextSteps = steps;
  if (completed) {
    if (!steps.some(step => step.id === stepId)) {
      nextSteps = appendWishStep(steps, { id: stepId, text: title, doneAt: date });
    }
    // やった一歩が「次の一歩」そのものなら、次の一歩は空けておく（次を考えてもらう）
    if (nextStep === title) nextStep = '';
  } else {
    const recorded = steps.find(s => s.id === stepId);
    if (!recorded || recorded.recordedInNote) return;
    nextSteps = steps.filter((s) => s.id !== stepId);
    // 取り消したら、次の一歩が空のときだけ元に戻す
    if (!nextStep) nextStep = title;
  }
  await saveNote(withWishPlan({ ...note, updatedAt: new Date().toISOString() }, nextStep, nextSteps));
};
