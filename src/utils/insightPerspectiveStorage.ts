/**
 * 気づきを「今日の視点」に出す設定と、出した回数（端末単位・同期なし）
 * キー: @pivot_log_insight_perspective
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DEFAULT_INSIGHT_PERSPECTIVE_STATE, type InsightPerspectiveState } from './insightPerspective';

const INSIGHT_PERSPECTIVE_KEY = '@pivot_log_insight_perspective';

type Listener = () => void;
const listeners = new Set<Listener>();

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

export const saveInsightPerspectiveState = async (state: InsightPerspectiveState): Promise<void> => {
  try {
    await AsyncStorage.setItem(INSIGHT_PERSPECTIVE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error('Failed to save insight perspective state:', error);
  }
};

/** スイッチの切り替え。回数はそのまま残す */
export const setInsightPerspectiveEnabled = async (enabled: boolean): Promise<void> => {
  const state = await loadInsightPerspectiveState();
  await saveInsightPerspectiveState({ ...state, enabled });
  for (const listener of listeners) listener();
};
