/**
 * 気づきを「今日の視点」に出す設定と、出した回数（端末単位・同期なし）
 * キー: @pivot_log_insight_perspective
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Note } from '../types/note';
import { DEFAULT_INSIGHT_PERSPECTIVE_STATE, pickInsightForDay, type InsightPerspectiveState } from './insightPerspective';
import { loadNotes } from './noteStorage';

const INSIGHT_PERSPECTIVE_KEY = '@pivot_log_insight_perspective';

type Listener = () => void;
const listeners = new Set<Listener>();

// 読んでから書く操作を順番に行う（ホームとウィジェットが同時に選んで、別々の気づきにならないように）
let tail: Promise<unknown> = Promise.resolve();
const serial = <T>(task: () => Promise<T>): Promise<T> => {
  const next = tail.then(task);
  tail = next.catch(() => undefined);
  return next;
};

/** スイッチを切り替えたときに、ホームの「今日の視点」に知らせる */
export const subscribeInsightPerspectiveChanged = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const loadInsightPerspectiveState = async (): Promise<InsightPerspectiveState> => {
  try {
    const raw = await AsyncStorage.getItem(INSIGHT_PERSPECTIVE_KEY);
    if (!raw) return DEFAULT_INSIGHT_PERSPECTIVE_STATE;
    const parsed = JSON.parse(raw) as Partial<InsightPerspectiveState>;
    return {
      enabled: parsed.enabled === true,
      date: typeof parsed.date === 'string' ? parsed.date : undefined,
      noteId: typeof parsed.noteId === 'string' ? parsed.noteId : undefined,
      counts: parsed.counts && typeof parsed.counts === 'object' ? parsed.counts : {},
    };
  } catch (error) {
    console.error('Failed to load insight perspective state:', error);
    return DEFAULT_INSIGHT_PERSPECTIVE_STATE;
  }
};

const saveInsightPerspectiveState = async (state: InsightPerspectiveState): Promise<void> => {
  try {
    await AsyncStorage.setItem(INSIGHT_PERSPECTIVE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error('Failed to save insight perspective state:', error);
  }
};

/** スイッチの切り替え。回数はそのまま残す */
export const setInsightPerspectiveEnabled = async (enabled: boolean): Promise<void> => {
  await serial(async () => {
    const state = await loadInsightPerspectiveState();
    await saveInsightPerspectiveState({ ...state, enabled });
  });
  for (const listener of listeners) listener();
};

/**
 * その日の「今日の視点」に出す気づきを返す（ホームとウィジェットで共通）。
 * 設定がオフ、または気づきが無ければ null。プレミアムかどうかは呼ぶ側で確かめる
 */
export const resolveTodayInsight = (date: string): Promise<Note | null> =>
  serial(async () => {
    const state = await loadInsightPerspectiveState();
    if (!state.enabled) return null;
    const insights = (await loadNotes()).filter((note) => note.kind === 'insight' && note.body.trim());
    const picked = pickInsightForDay(insights.map((note) => note.id), state, date);
    if (!picked) return null;
    if (picked.state !== state) await saveInsightPerspectiveState(picked.state);
    return insights.find((note) => note.id === picked.noteId) ?? null;
  });
