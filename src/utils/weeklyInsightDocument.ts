/**
 * 週次インサイトの Firestore 保存形式（WeeklyInsightDocument）と
 * アプリ内の型（V1 / V2 / V3）の相互変換。
 * 読み込み側の分岐がコンテキストとフックに散らばっていたのをここへ集約する
 */
import type { WeeklyInsightDocument } from '../services/firebase/firestore';
import type {
  WeeklyInsightData,
  WeeklyInsightDataV2,
  WeeklyInsightDataV3,
  WeeklyInsightUnion,
} from '../types/weeklyInsight';

/** Firestore の保存形式からアプリ内の型へ（schemaVersion で V3 → V2 → V1 の順に判定） */
export const documentToWeeklyInsight = (doc: WeeklyInsightDocument): WeeklyInsightUnion => {
  if (doc.schemaVersion === 3 && doc.good && doc.change && doc.nextWeek) {
    const v3: WeeklyInsightDataV3 = {
      weekStartDate: doc.weekStartDate,
      weekEndDate: doc.weekEndDate,
      entryCount: doc.entryCount,
      good: { ...doc.good, quotes: doc.good.quotes ?? [] },
      change: { ...doc.change, quotes: doc.change.quotes ?? [] },
      nextWeek: { body: doc.nextWeek.body ?? '', candidates: doc.nextWeek.candidates ?? [] },
      generatedAt: doc.generatedAt,
      modelVersion: doc.modelVersion,
      schemaVersion: 3,
    };
    return v3;
  }

  if (doc.schemaVersion === 2 && doc.intentionToAction && doc.actionSuggestion) {
    const v2: WeeklyInsightDataV2 = {
      weekStartDate: doc.weekStartDate,
      weekEndDate: doc.weekEndDate,
      entryCount: doc.entryCount,
      intentionToAction: doc.intentionToAction,
      patterns: doc.patterns.map((p) => ({
        type: p.type as WeeklyInsightDataV2['patterns'][0]['type'],
        title: p.title,
        description: p.description,
        examples: p.examples || [],
        insight: p.insight || '',
      })),
      actionSuggestion: doc.actionSuggestion,
      generatedAt: doc.generatedAt,
      modelVersion: doc.modelVersion,
      schemaVersion: 2,
    };
    return v2;
  }

  const v1: WeeklyInsightData = {
    weekStartDate: doc.weekStartDate,
    weekEndDate: doc.weekEndDate,
    entryCount: doc.entryCount,
    summary: doc.summary,
    patterns: doc.patterns.map((p) => ({
      ...p,
      type: p.type as WeeklyInsightData['patterns'][0]['type'],
    })),
    question: doc.question,
    generatedAt: doc.generatedAt,
    modelVersion: doc.modelVersion,
  };
  return v1;
};

/**
 * V3 のインサイトを Firestore 保存形式へ。
 * summary には履歴一覧で2行表示できるよう good.body を入れ、patterns は空配列にする
 */
export const weeklyInsightV3ToDocument = (weekKey: string, insight: WeeklyInsightDataV3): WeeklyInsightDocument => ({
  weekKey,
  weekStartDate: insight.weekStartDate,
  weekEndDate: insight.weekEndDate,
  entryCount: insight.entryCount,
  summary: insight.good.body,
  question: '',
  patterns: [],
  good: insight.good,
  change: insight.change,
  nextWeek: insight.nextWeek,
  generatedAt: insight.generatedAt,
  modelVersion: insight.modelVersion,
  schemaVersion: 3,
});
