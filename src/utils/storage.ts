import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCurrentUser } from '../services/firebase/auth';
import {
  saveUserSettingsToFirestore,
  loadUserSettingsFromFirestore,
  saveHomeDisplaySettingsToFirestore,
  loadHomeDisplaySettingsFromFirestore,
  saveDiaryEntryToFirestore,
  loadDiaryEntriesFromFirestore,
  getDiaryByDateFromFirestore,
  getDiariesByMonthFromFirestore,
  getDiariesByDateRangeFromFirestore,
  saveAIConsentToFirestore,
  loadAIConsentFromFirestore,
} from '../services/firebase/firestore';
import type { AIReflectionData } from '../types/aiReflection';
import type { DiaryPhoto } from '../types/diaryPhoto';
import type { PreviousFocusResult } from './previousFocus';
import type { AIConsentStatus } from '../types/aiConsent';
import { CURRENT_CONSENT_VERSION } from '../types/aiConsent';
import { addToSyncQueue, enqueueChanges, getPendingDiaries, sendInBackground } from './syncQueue';
import { clearWeeklyGoals } from './weeklyGoalStorage';
import {
  normalizeReviewPromptHistory,
  type ReviewPromptAttempt,
  type ReviewPromptHistory,
} from './reviewPrompt';

export interface UserSettings {
  birthday: string; // ISO 8601 format (YYYY-MM-DD)
  targetLifespan: number; // 目標寿命（年）
  dayStartHour?: number; // 1日の開始時刻（0-12、デフォルト0）
}

export interface DiaryEntry {
  id: string; // ユニークID（日付ベース: YYYY-MM-DD）
  date: string; // ISO 8601 format (YYYY-MM-DD)
  goodTime: string; // 時間を有効に使えたと思うこと
  wastedTime: string; // 時間を無駄にしたと思うこと
  tomorrow: string; // 明日はどう過ごしますか
  createdAt: string; // 作成日時 ISO 8601
  updatedAt: string; // 更新日時 ISO 8601
  aiReflection?: AIReflectionData; // PivotLogからの気づき（オプショナル）
  previousFocusResult?: PreviousFocusResult | null; // 前日の「明日、大切にしたいこと」への答え（null＝未回答）
  photo?: DiaryPhoto | null; // 今日の1枚（null＝外した。同期で「外した」を伝えるため未設定と区別する）
}

export interface HomeDisplaySettings {
  countdownMode: 'detailed' | 'daysOnly' | 'weeksOnly' | 'yearsOnly'; // カウントダウン表示モード
  progressMode: 'bar' | 'circle' | 'grid'; // 進捗表示モード
  seasonalBackdropEnabled?: boolean; // 季節の背景の表示（未設定はONとして扱う）
}

export interface ThemeSettings {
  themeMode: 'light' | 'dark' | 'system'; // テーマモード
}

export type DiaryViewMode = 'list' | 'calendar';

const STORAGE_KEY = '@pivot_log_settings';
const DIARY_KEY = '@pivot_log_diaries';
const HOME_DISPLAY_KEY = '@pivot_log_home_display';
const MIGRATION_KEY = '@pivot_log_migrated';
const ONBOARDING_KEY = '@pivot_log_onboarding_complete';
const THEME_KEY = '@pivot_log_theme';
const AI_CONSENT_KEY = '@pivot_log_ai_consent';
const DIARY_VIEW_MODE_KEY = '@pivot_log_diary_view_mode';
const SKIPPED_UPDATE_VERSION_KEY = '@pivot_log_skipped_update_version';
const REVIEW_PROMPT_HISTORY_KEY = '@pivot_log_review_prompt_history';
const PERSPECTIVE_HISTORY_KEY = '@pivot_log_perspective_history';
const LIFE_MILESTONE_SEEN_KEY = '@pivot_log_life_milestone_seen';
const WEEKLY_GOALS_EXPANDED_KEY = '@pivot_log_weekly_goals_expanded';
const WEEKEND_REVIEW_KEY = '@pivot_log_weekend_review';

export interface PerspectiveHistoryEntry {
  date: string;
  messageId: string;
}

/**
 * Firebaseにログイン中かどうかを確認
 */
const isLoggedIn = (): boolean => {
  return getCurrentUser() !== null;
};

/**
 * UID付きキャッシュキーを生成（ログイン前データとの衝突回避）
 * isLoggedIn()チェックの内側でのみ呼ぶ前提
 */
const getCacheKey = (suffix: string): string => {
  const user = getCurrentUser();
  return `@pivot_log_cache_${user!.uid}_${suffix}`;
};

const getPerspectiveHistoryKey = (): string => (
  isLoggedIn() ? getCacheKey('perspective_history') : PERSPECTIVE_HISTORY_KEY
);

/**
 * オンボーディングが完了しているかチェック
 */
export const isOnboardingComplete = async (): Promise<boolean> => {
  try {
    const key = getCacheKey('onboarding');
    const value = await AsyncStorage.getItem(key);
    if (value === 'true') return true;
    // レガシーのグローバルキーをチェック → 見つかったら新キーへ移行
    const legacyValue = await AsyncStorage.getItem(ONBOARDING_KEY);
    if (legacyValue === 'true') {
      await AsyncStorage.setItem(key, 'true');
      await AsyncStorage.removeItem(ONBOARDING_KEY);
      return true;
    }
    return false;
  } catch (error) {
    console.error('オンボーディング状態の読み込みに失敗:', error);
    return false;
  }
};

/**
 * オンボーディングを完了としてマーク
 */
export const setOnboardingComplete = async (): Promise<void> => {
  try {
    const key = getCacheKey('onboarding');
    await AsyncStorage.setItem(key, 'true');
    // レガシーのグローバルキーを削除
    await AsyncStorage.removeItem(ONBOARDING_KEY).catch(() => {});
  } catch (error) {
    console.error('オンボーディング状態の保存に失敗:', error);
    throw error;
  }
};

/**
 * オンボーディング状態をリセット（デバッグ用）
 */
export const resetOnboarding = async (): Promise<void> => {
  try {
    const key = getCacheKey('onboarding');
    await AsyncStorage.removeItem(key);
  } catch (error) {
    console.error('オンボーディング状態のリセットに失敗:', error);
    throw error;
  }
};

/**
 * AsyncStorageからFirestoreへデータを移行する
 * 初回ログイン時に一度だけ実行される
 */
export const migrateDataToFirestore = async (): Promise<{ migrated: boolean; settingsMigrated: boolean; diariesMigrated: number }> => {
  const result = { migrated: false, settingsMigrated: false, diariesMigrated: 0 };

  try {
    // 既に移行済みかチェック
    const migrationFlag = await AsyncStorage.getItem(MIGRATION_KEY);
    if (migrationFlag === 'true') {
      console.log('データ移行は既に完了しています');
      return result;
    }

    if (!isLoggedIn()) {
      console.log('ログインしていないため、移行をスキップします');
      return result;
    }

    console.log('AsyncStorage → Firestore へのデータ移行を開始...');

    // 1. ユーザー設定の移行
    const settingsJson = await AsyncStorage.getItem(STORAGE_KEY);
    if (settingsJson) {
      const settings: UserSettings = JSON.parse(settingsJson);
      // Firestoreに既存データがあるかチェック
      const existingSettings = await loadUserSettingsFromFirestore();
      if (!existingSettings) {
        await saveUserSettingsToFirestore(settings);
        result.settingsMigrated = true;
        console.log('ユーザー設定を移行しました');
      }
    }

    // 2. 表示設定の移行
    const displayJson = await AsyncStorage.getItem(HOME_DISPLAY_KEY);
    if (displayJson) {
      const displaySettings: HomeDisplaySettings = JSON.parse(displayJson);
      const existingDisplay = await loadHomeDisplaySettingsFromFirestore();
      if (!existingDisplay) {
        await saveHomeDisplaySettingsToFirestore(displaySettings);
        console.log('表示設定を移行しました');
      }
    }

    // 3. 日記データの移行
    const diariesJson = await AsyncStorage.getItem(DIARY_KEY);
    if (diariesJson) {
      const diaries: DiaryEntry[] = JSON.parse(diariesJson);
      for (const diary of diaries) {
        // 既存の日記がないか確認してから保存
        const existingDiary = await getDiaryByDateFromFirestore(diary.id);
        if (!existingDiary) {
          await saveDiaryEntryToFirestore(diary);
          result.diariesMigrated++;
        }
      }
      console.log(`${result.diariesMigrated}件の日記を移行しました`);
    }

    // 移行完了フラグを設定
    await AsyncStorage.setItem(MIGRATION_KEY, 'true');
    result.migrated = true;
    console.log('データ移行が完了しました');

    return result;
  } catch (error) {
    console.error('データ移行に失敗しました:', error);
    return result;
  }
};

/**
 * AsyncStorageにローカルデータが存在するかチェック
 */
export const hasLocalData = async (): Promise<boolean> => {
  try {
    const settings = await AsyncStorage.getItem(STORAGE_KEY);
    const diaries = await AsyncStorage.getItem(DIARY_KEY);
    return settings !== null || diaries !== null;
  } catch {
    return false;
  }
};

/**
 * 移行が完了しているかチェック
 */
export const isMigrationComplete = async (): Promise<boolean> => {
  try {
    const flag = await AsyncStorage.getItem(MIGRATION_KEY);
    return flag === 'true';
  } catch {
    return false;
  }
};

/**
 * ユーザー設定を保存する
 */
export const saveUserSettings = async (settings: UserSettings): Promise<void> => {
  const uid = getCurrentUser()?.uid;
  if (!uid) {
    const jsonValue = JSON.stringify(settings);
    await AsyncStorage.setItem(STORAGE_KEY, jsonValue);
    return;
  }

  // 1. AsyncStorageキャッシュに即座に保存
  const cacheKey = getCacheKey('settings');
  await AsyncStorage.setItem(cacheKey, JSON.stringify(settings));

  // 2. Firestore書き込み（失敗時は同期キューへ）
  try {
    if (getCurrentUser()?.uid !== uid) throw new Error('Account changed');
    await saveUserSettingsToFirestore(settings);
  } catch {
    await addToSyncQueue(uid, { type: 'saveSettings', data: settings });
  }
};

/**
 * ユーザー設定を読み込む
 */
export const loadUserSettings = async (): Promise<UserSettings | null> => {
  if (!isLoggedIn()) {
    const jsonValue = await AsyncStorage.getItem(STORAGE_KEY);
    return jsonValue != null ? JSON.parse(jsonValue) : null;
  }

  const cacheKey = getCacheKey('settings');

  try {
    const result = await loadUserSettingsFromFirestore();
    if (result) {
      AsyncStorage.setItem(cacheKey, JSON.stringify(result)).catch(() => {});
    }
    return result;
  } catch {
    const cached = await AsyncStorage.getItem(cacheKey);
    return cached ? JSON.parse(cached) : null;
  }
};

/**
 * ホーム画面の表示設定を保存する
 */
export const saveHomeDisplaySettings = async (settings: HomeDisplaySettings): Promise<void> => {
  const uid = getCurrentUser()?.uid;
  if (!uid) {
    const jsonValue = JSON.stringify(settings);
    await AsyncStorage.setItem(HOME_DISPLAY_KEY, jsonValue);
    return;
  }

  // 1. AsyncStorageキャッシュに即座に保存
  const cacheKey = getCacheKey('display');
  await AsyncStorage.setItem(cacheKey, JSON.stringify(settings));

  // 2. Firestore書き込み（失敗時は同期キューへ）
  try {
    if (getCurrentUser()?.uid !== uid) throw new Error('Account changed');
    await saveHomeDisplaySettingsToFirestore(settings);
  } catch {
    await addToSyncQueue(uid, { type: 'saveDisplaySettings', data: settings });
  }
};

/**
 * ホーム画面の表示設定を読み込む
 */
export const loadHomeDisplaySettings = async (): Promise<HomeDisplaySettings | null> => {
  if (!isLoggedIn()) {
    const jsonValue = await AsyncStorage.getItem(HOME_DISPLAY_KEY);
    return jsonValue != null ? JSON.parse(jsonValue) : null;
  }

  const cacheKey = getCacheKey('display');

  try {
    const result = await loadHomeDisplaySettingsFromFirestore();
    if (result) {
      AsyncStorage.setItem(cacheKey, JSON.stringify(result)).catch(() => {});
    }
    return result;
  } catch {
    const cached = await AsyncStorage.getItem(cacheKey);
    return cached ? JSON.parse(cached) : null;
  }
};

/**
 * ユーザー設定を削除する
 */
export const clearUserSettings = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    console.error('設定の削除に失敗しました:', error);
    throw error;
  }
};

/**
 * 日記保存／削除後にウィジェットを再同期する。
 * widgetStorage.ts は storage.ts から静的 import しているため、
 * 循環依存回避のためここでは動的 require を使う。
 */
const syncWidgetAfterDiaryChange = async (): Promise<void> => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { syncWidgetData } = require('./widgetStorage') as typeof import('./widgetStorage');
    await syncWidgetData();
  } catch (error) {
    console.error('[storage] 日記変更後のウィジェット同期に失敗:', error);
  }
};

/**
 * 日記を保存する（新規作成または更新）
 */
// 日記配列の読み取り・変更・保存を直列化。ネットワーク応答は待たない。
let diaryTail = Promise.resolve();
const serializeDiaryWrite = <T>(write: () => Promise<T>): Promise<T> => {
  const owner = getCurrentUser()?.uid;
  const result = diaryTail.then(() => {
    if (getCurrentUser()?.uid !== owner) throw new Error('Account changed');
    return write();
  });
  diaryTail = result.then(() => undefined, () => undefined);
  return result;
};

export const saveDiaryEntry = (entry: DiaryEntry) => serializeDiaryWrite(() => persistDiary(entry));
const persistDiary = async (entry: DiaryEntry): Promise<void> => {
  const uid = getCurrentUser()?.uid;
  if (!uid) {
    const existingDiaries = await loadDiaryEntries();
    const index = existingDiaries.findIndex((e) => e.id === entry.id);

    if (index >= 0) {
      // Firestore側のmerge保存と挙動を揃える（entryに無いフィールド＝aiReflection等を保全）
      const existing = existingDiaries[index];
      existingDiaries[index] = {
        ...existing,
        ...entry,
        createdAt: existing.createdAt ?? entry.createdAt,
        updatedAt: new Date().toISOString(),
      };
    } else {
      existingDiaries.push(entry);
    }

    existingDiaries.sort((a, b) => b.date.localeCompare(a.date));
    await AsyncStorage.setItem(DIARY_KEY, JSON.stringify(existingDiaries));
    void syncWidgetAfterDiaryChange();
    return;
  }

  // 1. キャッシュの日記配列を更新
  const cacheKey = getCacheKey('diaries');
  markDiaryChange(cacheKey);
  const cachedJson = await AsyncStorage.getItem(cacheKey);
  const cachedDiaries: DiaryEntry[] = cachedJson ? JSON.parse(cachedJson) : [];
  const index = cachedDiaries.findIndex((e) => e.id === entry.id);
  if (index >= 0) {
    // Firestore側のmerge保存と挙動を揃える（entryに無いフィールド＝aiReflection等を保全）
    const existing = cachedDiaries[index];
    cachedDiaries[index] = {
      ...existing,
      ...entry,
      createdAt: existing.createdAt ?? entry.createdAt,
      updatedAt: new Date().toISOString(),
    };
  } else {
    cachedDiaries.push(entry);
  }
  cachedDiaries.sort((a, b) => b.date.localeCompare(a.date));
  await AsyncStorage.setItem(cacheKey, JSON.stringify(cachedDiaries));

  const [operation] = await enqueueChanges(uid, [
    { type: 'saveDiary', targetId: entry.id, data: entry },
  ]);
  markDiaryChange(cacheKey);
  sendInBackground(uid, operation);

  void syncWidgetAfterDiaryChange();
};

// 生成開始時の世代を持ち、削除後に同じ日付で書き直しても古い結果を適用しない。
const generations = new Map<string, number>();
const generationKey = (date: string) => JSON.stringify([getCurrentUser()?.uid, date]);
export const diaryGeneration = (date: string) => generations.get(generationKey(date)) ?? 0;

export const updateDiaryAIReflection = (
  date: string, reflection: AIReflectionData, generation: number
): Promise<boolean> => serializeDiaryWrite(async () => {
  const uid = getCurrentUser()?.uid;
  const key = uid ? getCacheKey('diaries') : DIARY_KEY;
  if (generation !== diaryGeneration(date)) return false;
  const entries: DiaryEntry[] = JSON.parse(await AsyncStorage.getItem(key) ?? '[]');
  if (generation !== diaryGeneration(date) || getCurrentUser()?.uid !== uid) return false;
  const entry = entries.find(item => item.id === date);
  // 単日取得だけの既存日記は配列キャッシュに無いことがある。サーバーでも更新専用にする。
  if (uid) {
    const [op] = await enqueueChanges(uid, [{ type: 'updateReflection', targetId: date, data: reflection }]);
    sendInBackground(uid, op);
  } else if (!entry) return false;
  if (entry) {
    markDiaryChange(key);
    entry.aiReflection = reflection;
    entry.updatedAt = new Date().toISOString();
    await AsyncStorage.setItem(key, JSON.stringify(entries));
    markDiaryChange(key);
  }
  return generation === diaryGeneration(date) && getCurrentUser()?.uid === uid;
});

// 取得中に再送が終わった変更も、取得開始時のスナップショットから復元する。
const diaryRevisions = new Map<string, number>();
const markDiaryChange = (key: string) => diaryRevisions.set(key, (diaryRevisions.get(key) ?? 0) + 1);

const readDiaries = async (
  key: string,
  fetchEntries: () => Promise<DiaryEntry[]>,
  include?: (entry: DiaryEntry) => boolean
): Promise<DiaryEntry[]> => {
  const ownsKey = () => isLoggedIn() && key === getCacheKey('diaries');
  const revision = diaryRevisions.get(key);
  const pending = await getPendingDiaries();
  if (!ownsKey()) return [];
  const remote = await fetchEntries().catch(() => null);
  if (!ownsKey()) return [];
  const changed = () => diaryRevisions.get(key) !== revision;
  const cached: DiaryEntry[] = !remote || changed() || pending.length
    ? JSON.parse(await AsyncStorage.getItem(key) ?? '[]') : [];
  if (!ownsKey()) return [];
  const local = new Map(cached.map(entry => [entry.id, entry]));
  const byId = new Map((!remote || changed() ? cached : remote).map(entry => [entry.id, entry]));
  if (!changed()) {
    for (const op of pending) {
      const id = op.targetId!;
      if (op.type === 'deleteDiary') byId.delete(id);
      else if (op.type === 'updateReflection') {
        const existing = byId.get(id);
        if (existing) byId.set(id, { ...existing, aiReflection: op.data as AIReflectionData });
      } else byId.set(id, { ...byId.get(id), ...local.get(id), ...op.data as DiaryEntry });
    }
  }
  const result = [...byId.values()].filter(include ?? (() => true)).sort((a, b) => b.date.localeCompare(a.date));
  if (!include && remote && !changed()) await AsyncStorage.setItem(key, JSON.stringify(result));
  return ownsKey() ? result : [];
};

/**
 * すべての日記を読み込む
 */
export const loadDiaryEntries = async (): Promise<DiaryEntry[]> => {
  if (!isLoggedIn()) {
    const jsonValue = await AsyncStorage.getItem(DIARY_KEY);
    return jsonValue != null ? JSON.parse(jsonValue) : [];
  }

  const cacheKey = getCacheKey('diaries');
  return await readDiaries(cacheKey, loadDiaryEntriesFromFirestore);
};

/**
 * 月別で日記を読み込む（Firestore最適化版）
 */
export const loadDiaryEntriesByMonth = async (year: number, month: number): Promise<DiaryEntry[]> => {
  if (!isLoggedIn()) {
    const jsonValue = await AsyncStorage.getItem(DIARY_KEY);
    const allDiaries: DiaryEntry[] = jsonValue != null ? JSON.parse(jsonValue) : [];
    const monthStr = String(month).padStart(2, '0');
    const prefix = `${year}-${monthStr}`;
    return allDiaries
      .filter((diary) => diary.date.startsWith(prefix))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  const cacheKey = getCacheKey('diaries');
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  return await readDiaries(cacheKey, () => getDiariesByMonthFromFirestore(year, month),
    entry => entry.date.startsWith(prefix));
};

/**
 * 特定の日付の日記を取得
 */
export const getDiaryByDate = async (date: string): Promise<DiaryEntry | null> => {
  if (!isLoggedIn()) {
    const diaries = await loadDiaryEntries();
    return diaries.find((entry) => entry.id === date) || null;
  }

  const cacheKey = getCacheKey('diaries');
  const entries = await readDiaries(cacheKey, async () => {
    const entry = await getDiaryByDateFromFirestore(date);
    return entry ? [entry] : [];
  }, entry => entry.id === date);
  return entries[0] ?? null;
};

/**
 * 指定日付からN日前の日付を計算する
 * @param dateStr 基準日付（YYYY-MM-DD）
 * @param days 日数
 * @returns N日前の日付（YYYY-MM-DD）
 */
const getDateBefore = (dateStr: string, days: number): string => {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() - days);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * 直近N日分の日記を取得（指定日付を除く）
 * Phase 2: 過去データ連携用
 * @param excludeDate 除外する日付（通常は今日）
 * @param days 取得する日数（デフォルト: 3）
 * @returns 日記エントリの配列（日付降順）
 */
export const getRecentDiaryEntries = async (
  excludeDate: string,
  days: number = 3
): Promise<DiaryEntry[]> => {
  // excludeDateの1日前から、days日分の範囲を計算
  const endDate = getDateBefore(excludeDate, 1); // 昨日
  const startDate = getDateBefore(excludeDate, days); // N日前

  if (!isLoggedIn()) {
    const allDiaries = await loadDiaryEntries();
    return allDiaries
      .filter((diary) => diary.date >= startDate && diary.date <= endDate)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  const cacheKey = getCacheKey('diaries');
  return await readDiaries(cacheKey, () => getDiariesByDateRangeFromFirestore(startDate, endDate),
    entry => entry.date >= startDate && entry.date <= endDate);
};

/** 消す日記に付いていた写真も、端末とクラウドから消す（待たない） */
const deletePhotoOf = (entry: DiaryEntry | undefined): void => {
  if (!entry?.photo) return;
  const { deleteDiaryPhoto } = require('../services/diaryPhoto') as typeof import('../services/diaryPhoto');
  void deleteDiaryPhoto(entry.photo.id);
};

/**
 * 日記を削除する
 */
export const deleteDiaryEntry = (id: string): Promise<void> => {
  generations.set(generationKey(id), diaryGeneration(id) + 1);
  return serializeDiaryWrite(() => removeDiary(id));
};

const removeDiary = async (id: string): Promise<void> => {
  const uid = getCurrentUser()?.uid;
  if (!uid) {
    const existingDiaries = await loadDiaryEntries();
    deletePhotoOf(existingDiaries.find((entry) => entry.id === id));
    const filteredDiaries = existingDiaries.filter((entry) => entry.id !== id);
    await AsyncStorage.setItem(DIARY_KEY, JSON.stringify(filteredDiaries));
    void syncWidgetAfterDiaryChange();
    return;
  }

  // 1. キャッシュから除去
  const cacheKey = getCacheKey('diaries');
  markDiaryChange(cacheKey);
  const cachedJson = await AsyncStorage.getItem(cacheKey);
  if (cachedJson) {
    const cachedDiaries: DiaryEntry[] = JSON.parse(cachedJson);
    if (getCurrentUser()?.uid === uid) deletePhotoOf(cachedDiaries.find((entry) => entry.id === id));
    const filtered = cachedDiaries.filter((entry) => entry.id !== id);
    await AsyncStorage.setItem(cacheKey, JSON.stringify(filtered));
  }

  const [operation] = await enqueueChanges(uid, [{ type: 'deleteDiary', targetId: id, data: null }]);
  markDiaryChange(cacheKey);
  sendInBackground(uid, operation);

  void syncWidgetAfterDiaryChange();
};

// 削除するアカウントのキーを明示する。旧共有キューと別ユーザーのデータは残す。
// 表示言語（@pivot_log_language）も残す。消すと次の起動で既存端末とみなされ、英語の人に日本語が出る。
export const clearAllLocalUserData = async (uid: string): Promise<void> => {
  await clearWeeklyGoals(uid);
  const keys = [
    ...['diaries', 'settings', 'display', 'onboarding', 'ai_consent', 'perspective_history']
      .map(name => `@pivot_log_cache_${uid}_${name}`),
    ...['notes_cache', 'notes_layout_cache', 'habits_cache', 'sync_queue', 'welcome_offer']
      .map(name => `@pivot_log_${name}_${uid}`),
    REVIEW_PROMPT_HISTORY_KEY, LIFE_MILESTONE_SEEN_KEY, WEEKEND_REVIEW_KEY,
    '@pivot_log_insight_perspective', '@pivot_log_reminder_settings', '@pivot_log_widget_settings',
  ];
  const { clearLocalDiaryPhotos } = require('../services/diaryPhoto') as typeof import('../services/diaryPhoto');
  await clearLocalDiaryPhotos(uid);
  // ログイン機能より前からの共通キー。クラウドへ移行済みなら、端末に残っているのは写しだけなので一緒に消す
  if ((await AsyncStorage.getItem(MIGRATION_KEY)) === 'true') {
    keys.push(STORAGE_KEY, DIARY_KEY, HOME_DISPLAY_KEY, ONBOARDING_KEY, PERSPECTIVE_HISTORY_KEY, AI_CONSENT_KEY);
  }
  await AsyncStorage.multiRemove(keys);
};

/**
 * テーマ設定を読み込む
 */
export const loadThemeSettings = async (): Promise<ThemeSettings | null> => {
  try {
    const jsonValue = await AsyncStorage.getItem(THEME_KEY);
    if (jsonValue !== null) {
      return JSON.parse(jsonValue) as ThemeSettings;
    }
    return null;
  } catch (error) {
    console.error('テーマ設定の読み込みに失敗しました:', error);
    return null;
  }
};

/**
 * テーマ設定を保存する
 */
export const saveThemeSettings = async (settings: ThemeSettings): Promise<void> => {
  try {
    const jsonValue = JSON.stringify(settings);
    await AsyncStorage.setItem(THEME_KEY, jsonValue);
  } catch (error) {
    console.error('テーマ設定の保存に失敗しました:', error);
    throw error;
  }
};

/**
 * 記録一覧画面の表示モードを保存（ローカルのみ）
 */
export const saveDiaryViewMode = async (mode: DiaryViewMode): Promise<void> => {
  try {
    await AsyncStorage.setItem(DIARY_VIEW_MODE_KEY, mode);
  } catch (error) {
    console.error('Failed to save diary view mode:', error);
  }
};

/**
 * 記録一覧画面の表示モードを読み込み（未設定時は 'calendar'）
 */
/**
 * 習慣タブの「今週、やりとげたいこと」を開いたまま／閉じたままにしているか（端末単位・同期なし）
 * 一度も操作していなければ null（呼び出し側で既定を決める）
 */
export const saveWeeklyGoalsExpanded = async (expanded: boolean): Promise<void> => {
  try {
    await AsyncStorage.setItem(WEEKLY_GOALS_EXPANDED_KEY, expanded ? 'open' : 'closed');
  } catch (error) {
    console.error('Failed to save weekly goals expanded state:', error);
  }
};

export const loadWeeklyGoalsExpanded = async (): Promise<boolean | null> => {
  try {
    const value = await AsyncStorage.getItem(WEEKLY_GOALS_EXPANDED_KEY);
    if (value === 'open') return true;
    if (value === 'closed') return false;
    return null;
  } catch (error) {
    console.error('Failed to load weekly goals expanded state:', error);
    return null;
  }
};

export const loadDiaryViewMode = async (): Promise<DiaryViewMode> => {
  try {
    const value = await AsyncStorage.getItem(DIARY_VIEW_MODE_KEY);
    if (value === 'list' || value === 'calendar') {
      return value;
    }
    return 'calendar';
  } catch (error) {
    console.error('Failed to load diary view mode:', error);
    return 'calendar';
  }
};

// =============== AI同意状態 ===============

/**
 * AI機能の同意状態を読み込む
 */
export const loadAIConsent = async (): Promise<AIConsentStatus | null> => {
  if (!isLoggedIn()) {
    const jsonValue = await AsyncStorage.getItem(AI_CONSENT_KEY);
    return jsonValue != null ? JSON.parse(jsonValue) : null;
  }

  // 同意はサーバーで確認する。削除済み・通信失敗時に古い許可を復活させない。
  const uid = getCurrentUser()?.uid;
  const key = getCacheKey('ai_consent');
  const result = await loadAIConsentFromFirestore();
  if (getCurrentUser()?.uid !== uid) return null;
  if (!result) await AsyncStorage.removeItem(key);
  return result;
};

/**
 * AI機能の同意状態を保存する
 */
export const saveAIConsent = async (consent: AIConsentStatus): Promise<void> => {
  try {
    const jsonValue = JSON.stringify(consent);
    const uid = getCurrentUser()?.uid;
    const key = uid ? getCacheKey('ai_consent') : AI_CONSENT_KEY;
    if (uid) {
      await saveAIConsentToFirestore(consent);
      await AsyncStorage.removeItem(key).catch(() => {});
    } else {
      await AsyncStorage.setItem(key, jsonValue);
    }
  } catch (error) {
    console.error('AI同意状態の保存に失敗しました:', error);
    throw error;
  }
};

/**
 * AI機能への同意を記録する
 */
export const recordAIConsent = async (): Promise<void> => {
  const consent: AIConsentStatus = {
    hasConsented: true,
    consentedAt: new Date().toISOString(),
    version: CURRENT_CONSENT_VERSION,
  };
  await saveAIConsent(consent);
};

/**
 * AI機能に同意済みかチェックする
 * バージョンが古い場合は再同意が必要
 */
export const hasValidAIConsent = async (): Promise<boolean> => {
  try {
    const consent = await loadAIConsent();
    if (!consent) return false;
    if (!consent.hasConsented) return false;
    // 現在のバージョンと同意したバージョンを比較
    return consent.version >= CURRENT_CONSENT_VERSION;
  } catch {
    return false;
  }
};

// =============== アップデート告知のスキップ記録 ===============
// 端末単位の設定（アカウント無関係）のため UID付きキャッシュキー・Firestore同期は使わない

/**
 * 「あとで」でスキップしたアップデートバージョンを読み込む
 */
export const loadSkippedUpdateVersion = async (): Promise<string | null> => {
  try {
    return await AsyncStorage.getItem(SKIPPED_UPDATE_VERSION_KEY);
  } catch (error) {
    console.error('スキップ済みバージョンの読み込みに失敗しました:', error);
    return null;
  }
};

/**
 * 「あとで」でスキップしたアップデートバージョンを保存する
 * 1バージョンだけ覚えれば足りる（次バージョンが出れば不一致になり再表示される）
 */
export const saveSkippedUpdateVersion = async (version: string): Promise<void> => {
  try {
    await AsyncStorage.setItem(SKIPPED_UPDATE_VERSION_KEY, version);
  } catch (error) {
    console.error('スキップ済みバージョンの保存に失敗しました:', error);
    throw error;
  }
};

// =============== 「今日の視点」の表示履歴 ===============

const isPerspectiveHistoryEntry = (value: unknown): value is PerspectiveHistoryEntry => {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<PerspectiveHistoryEntry>;
  return typeof entry.date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(entry.date)
    && typeof entry.messageId === 'string'
    && entry.messageId.length > 0;
};

/**
 * 端末に保存した「今日の視点」の表示履歴を読み込む。
 * 破損した要素は無視し、同じ日付は最後の記録を採用する。
 */
export const loadPerspectiveHistory = async (): Promise<PerspectiveHistoryEntry[]> => {
  try {
    const raw = await AsyncStorage.getItem(getPerspectiveHistoryKey());
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const entriesByDate = new Map<string, PerspectiveHistoryEntry>();
    parsed.filter(isPerspectiveHistoryEntry).forEach(entry => {
      entriesByDate.set(entry.date, entry);
    });
    return Array.from(entriesByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  } catch (error) {
    console.error('今日の視点の表示履歴の読み込みに失敗しました:', error);
    return [];
  }
};

/**
 * 「今日の視点」の表示履歴を日付単位で追加・更新する。
 * 週内重複の判定に十分な直近14件だけを保持する。
 */
export const savePerspectiveHistoryEntry = async (
  entry: PerspectiveHistoryEntry,
): Promise<void> => {
  try {
    const history = await loadPerspectiveHistory();
    const next = [
      ...history.filter(item => item.date !== entry.date),
      entry,
    ]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14);
    await AsyncStorage.setItem(getPerspectiveHistoryKey(), JSON.stringify(next));
  } catch (error) {
    console.error('今日の視点の表示履歴の保存に失敗しました:', error);
  }
};

// =============== 人生の節目カードの表示履歴 ===============
// 初回表示の演出（ハプティクス・カウントアップ）を1日1回にするための端末単位の記録。
// 保存するのは「日付:節目キー」の1文字列のみで、アカウントや Firestore とは同期しない。

/**
 * 最後に演出付きで表示した節目カードのキー（"YYYY-MM-DD:kind:value"）を読み込む
 */
export const loadLifeMilestoneSeen = async (): Promise<string | null> => {
  try {
    return await AsyncStorage.getItem(LIFE_MILESTONE_SEEN_KEY);
  } catch (error) {
    console.error('節目カードの表示履歴の読み込みに失敗しました:', error);
    return null;
  }
};

/**
 * 演出付きで表示した節目カードのキーを保存する
 */
export const saveLifeMilestoneSeen = async (seenKey: string): Promise<void> => {
  try {
    await AsyncStorage.setItem(LIFE_MILESTONE_SEEN_KEY, seenKey);
  } catch (error) {
    console.error('節目カードの表示履歴の保存に失敗しました:', error);
  }
};

// =============== 週末のふりかえりカードの進み具合 ===============
// 日曜のホームに出すステップカードのうち、自動で判定できない「習慣・目標を見に行った」印と、
// 完了イベントを送ったかを端末単位で持つ。日付が変わればまっさら。アカウントや Firestore とは同期しない。

export type WeekendReviewStepKey = 'diary' | 'habits' | 'weeklyGoals' | 'generate' | 'nextWeek';

export interface WeekendReviewRecord {
  /** 記録した日（1日の開始時刻を考慮した今日、YYYY-MM-DD） */
  date: string;
  /** カードから開いて見に行ったステップ */
  viewedSteps: WeekendReviewStepKey[];
  /** 全ステップ済みの計測イベントを送ったか（1日1回） */
  completedLogged: boolean;
}

export const emptyWeekendReviewRecord = (date: string): WeekendReviewRecord => ({ date, viewedSteps: [], completedLogged: false });

/**
 * 週末のふりかえりカードの記録を読み込む。別の日の記録は捨てて、その日のまっさらな記録を返す
 */
export const loadWeekendReviewRecord = async (date: string): Promise<WeekendReviewRecord> => {
  try {
    const json = await AsyncStorage.getItem(WEEKEND_REVIEW_KEY);
    if (!json) return emptyWeekendReviewRecord(date);
    const parsed = JSON.parse(json) as Partial<WeekendReviewRecord>;
    if (parsed.date !== date || !Array.isArray(parsed.viewedSteps)) return emptyWeekendReviewRecord(date);
    return { date, viewedSteps: parsed.viewedSteps, completedLogged: parsed.completedLogged === true };
  } catch (error) {
    console.error('週末のふりかえりの記録の読み込みに失敗しました:', error);
    return emptyWeekendReviewRecord(date);
  }
};

export const saveWeekendReviewRecord = async (record: WeekendReviewRecord): Promise<void> => {
  try {
    await AsyncStorage.setItem(WEEKEND_REVIEW_KEY, JSON.stringify(record));
  } catch (error) {
    console.error('週末のふりかえりの記録の保存に失敗しました:', error);
  }
};

// =============== アプリ内評価リクエストの試行履歴 ===============
// 端末単位の記録（アカウント無関係）のため UID付きキャッシュキー・Firestore同期は使わない。
// 表示保証のない「試行」の履歴であり、破損データを同期しない。

/**
 * レビュー依頼の試行履歴を読み込む。
 * JSON parse 失敗・malformed データは空履歴または有効な attempt のみへ正規化する。
 */
export const loadReviewPromptHistory = async (): Promise<ReviewPromptHistory> => {
  try {
    const raw = await AsyncStorage.getItem(REVIEW_PROMPT_HISTORY_KEY);
    if (!raw) return { attempts: [] };
    return normalizeReviewPromptHistory(JSON.parse(raw));
  } catch (error) {
    console.error('レビュー依頼履歴の読み込みに失敗しました:', error);
    return { attempts: [] };
  }
};

/**
 * レビュー依頼の試行を1件追記する。
 * 既存履歴を読み込んで正規化した上で追記するため、破損データが混ざらない。
 */
export const saveReviewPromptAttempt = async (
  attempt: ReviewPromptAttempt,
): Promise<void> => {
  try {
    const history = await loadReviewPromptHistory();
    const next: ReviewPromptHistory = {
      attempts: [...history.attempts, attempt],
    };
    await AsyncStorage.setItem(REVIEW_PROMPT_HISTORY_KEY, JSON.stringify(next));
  } catch (error) {
    console.error('レビュー依頼履歴の保存に失敗しました:', error);
    throw error;
  }
};
