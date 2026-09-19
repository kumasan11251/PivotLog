/**
 * 週間ふりかえり（V3）の「来週、やりとげたいこと」候補を、習慣タブの週の目標へつなぐための純粋関数。
 * 候補の採用／見送りは WeeklyGoals.resolutions に、前週の目標の引き継ぎと同じ仕組みで記録する
 * （キーは `insight:{weekKey}:{生成日時}:{index}`）。管理の場所を増やさないための設計。
 * 再生成（別の視点でふりかえる）で候補の中身が入れ替わっても選び直せるよう、キーには生成日時を含める
 */
import type { WeeklyGoal, WeeklyGoals } from '../types/weeklyGoal';
import type { WeeklyGoalCandidate, WeeklyInsightDataV3 } from '../types/weeklyInsight';
import { addDaysToDateString } from './dateUtils';
import { resolveWeeklyGoal } from './weeklyGoalOps';

const PREFIX = 'insight:';

/** 生成日時（ISO 8601）をキーに埋め込める短い形へ。解釈できない文字列は英数字だけ残す */
const generationToken = (generatedAt: string): string => {
  const ms = Date.parse(generatedAt);
  return Number.isNaN(ms) ? generatedAt.replace(/[^0-9A-Za-z]/g, '') : String(ms);
};

/**
 * ふりかえりの候補を一意に識別する ID（resolutions のキー、採用した目標の sourceId になる）。
 * 同じ週でも再生成すれば別の ID になるので、前回の採用／見送りは新しい候補に引き継がれない
 */
export const insightCandidateId = (weekKey: string, generatedAt: string, index: number): string =>
  `${PREFIX}${weekKey}:${generationToken(generatedAt)}:${index}`;

export const isInsightCandidateId = (id: string): boolean => id.startsWith(PREFIX);

/** 習慣タブの候補チップにそのまま並べられる形（WeeklyGoal と同じ形にして既存UIを再利用する） */
export interface InsightGoalCandidate extends WeeklyGoal {
  reason: string;
}

/** ふりかえりの候補を、習慣タブで使う形に変換する */
export const getInsightGoalCandidates = (
  weekKey: string,
  generatedAt: string,
  candidates: WeeklyGoalCandidate[] | undefined
): InsightGoalCandidate[] =>
  (candidates ?? [])
    .map((candidate, index) => ({
      id: insightCandidateId(weekKey, generatedAt, index),
      title: candidate.title,
      reason: candidate.reason,
      completed: false,
    }))
    .filter((candidate) => candidate.title.trim().length > 0);

/** ふりかえりの対象週（weekStartDate は月曜）の「来週」の目標キー */
export const nextWeekGoalKey = (insight: Pick<WeeklyInsightDataV3, 'weekStartDate'>): string =>
  addDaysToDateString(insight.weekStartDate, 7);

/** まだ採用も見送りもしていない候補だけを返す */
export const unresolvedInsightCandidates = (
  candidates: InsightGoalCandidate[],
  goals: WeeklyGoals
): InsightGoalCandidate[] => candidates.filter((candidate) => !goals.resolutions[candidate.id]);

/**
 * 候補を採用して週の目標に追加する（追加できないときは null）。
 * title は候補の文言そのまま（旧バージョンの「小さくする」で書き直した場合のみ choice='smaller'）
 */
export const adoptInsightCandidate = (
  goals: WeeklyGoals,
  candidate: Pick<InsightGoalCandidate, 'id'>,
  title: string,
  newGoalId: string,
  choice: 'continue' | 'smaller' = 'continue'
): WeeklyGoals | null => resolveWeeklyGoal(goals, candidate.id, choice, title, newGoalId);

/** 候補を見送る（もう表示しない）。元のふりかえりは変更しない */
export const dismissInsightCandidate = (goals: WeeklyGoals, candidate: Pick<InsightGoalCandidate, 'id'>): WeeklyGoals | null =>
  resolveWeeklyGoal(goals, candidate.id, 'end', '', '');
