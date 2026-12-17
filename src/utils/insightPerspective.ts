/**
 * 気づきを「今日の視点」に出すときの選び方（純粋関数）
 *
 * - その日に一度選んだ気づきは、1日の間ずっと同じものを出す
 * - 次の日は、これまでに出した回数がいちばん少ない気づきの中からランダムに選ぶ（満遍なく回す）。
 *   同じ回数のものが2つ以上あれば、前の日に出したものは外す
 * - あとから足した気づきは、いま出ている中でいちばん少ない回数から数え始める（新しいものだけが続かないように）
 * テスト: npm run test:life-notes
 */

export interface InsightPerspectiveState {
  /** 気づきを「今日の視点」に出すか（プレミアムだけが使える。未設定は出さない） */
  enabled: boolean;
  /** 最後に選んだ日（YYYY-MM-DD、1日の開始時刻を反映した日） */
  date?: string;
  /** その日に選んだ気づきのID */
  noteId?: string;
  /** 気づきのID → これまでに出した日数 */
  counts: Record<string, number>;
}

export const DEFAULT_INSIGHT_PERSPECTIVE_STATE: InsightPerspectiveState = { enabled: false, counts: {} };

/**
 * その日に出す気づきを選ぶ。気づきが1つも無ければ null。
 * 選び直したときは、回数を1つ増やした新しい状態を返す（同じ日で選び直さないときは state をそのまま返す）
 */
export const pickInsightForDay = (
  insightIds: string[],
  state: InsightPerspectiveState,
  date: string,
  random: () => number = Math.random
): { noteId: string; state: InsightPerspectiveState } | null => {
  if (insightIds.length === 0) return null;
  if (state.date === date && state.noteId && insightIds.includes(state.noteId)) {
    return { noteId: state.noteId, state };
  }

  const knownCounts = insightIds.flatMap((id) => (id in state.counts ? [state.counts[id]] : []));
  const baseCount = knownCounts.length > 0 ? Math.min(...knownCounts) : 0;
  // 消した気づきの回数は捨てる
  const counts: Record<string, number> = {};
  for (const id of insightIds) counts[id] = state.counts[id] ?? baseCount;

  const minCount = Math.min(...insightIds.map((id) => counts[id]));
  let candidates = insightIds.filter((id) => counts[id] === minCount);
  if (candidates.length > 1 && state.noteId) {
    candidates = candidates.filter((id) => id !== state.noteId);
  }
  const noteId = candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
  return {
    noteId,
    state: { ...state, date, noteId, counts: { ...counts, [noteId]: counts[noteId] + 1 } },
  };
};
