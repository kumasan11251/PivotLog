import { useEffect, useState } from 'react';
import { getWeeklyInsightFromFirestore } from '../services/firebase/firestore';
import { getWeekKey } from '../utils/weekUtils';
import { parseLocalDateString, addDaysToDateString } from '../utils/dateUtils';
import { getInsightGoalCandidates, type InsightGoalCandidate } from '../utils/weeklyInsightGoals';

/** `week`（月曜）の1週前の週間ふりかえり（V3）から候補を読む。無い・V2以前・読めないときは空 */
const fetchCandidates = async (uid: string | null, week: string): Promise<InsightGoalCandidate[]> => {
  if (!uid) return [];
  const previousMonday = parseLocalDateString(addDaysToDateString(week, -7));
  if (!previousMonday) return [];
  const weekKey = getWeekKey(previousMonday);
  try {
    const doc = await getWeeklyInsightFromFirestore(weekKey);
    return doc?.schemaVersion === 3 ? getInsightGoalCandidates(weekKey, doc.generatedAt, doc.nextWeek?.candidates) : [];
  } catch {
    // 読めなくても習慣タブ自体は使えるので握りつぶす
    return [];
  }
};

/**
 * 習慣タブの「今週、やりとげたいこと」に並べる、前週の週間ふりかえりの候補。
 * ログインしていないときは常に空（ふりかえりは Firestore にしか無い）
 */
export const useInsightGoalCandidates = (uid: string | null, week: string, isActive: boolean) => {
  const [candidates, setCandidates] = useState<InsightGoalCandidate[]>([]);

  useEffect(() => {
    if (!isActive) return;
    let alive = true;
    void fetchCandidates(uid, week).then((list) => {
      if (alive) setCandidates(list);
    });
    return () => {
      alive = false;
    };
  }, [uid, week, isActive]);

  return candidates;
};
