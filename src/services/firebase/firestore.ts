/**
 * Firestore サービス
 * データベース操作関連の機能を提供
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit as limitTo,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from '@react-native-firebase/firestore';
import { COLLECTIONS } from './config';
import { getCurrentUser } from './auth';
import { withRetry } from '../../utils/retry';
import type { AIReflectionData } from '../../types/aiReflection';
import type { DiaryPhoto } from '../../types/diaryPhoto';
import type { PreviousFocusResult } from '../../utils/previousFocus';
import type { HabitItem, HabitsByDate } from '../../types/habit';
import type { Note } from '../../types/note';
import type { NotesLayout } from '../../utils/lifeNotes';

// 型定義
export interface UserSettings {
  birthday: string; // ISO 8601 format (YYYY-MM-DD)
  targetLifespan: number; // 目標寿命（年）
  dayStartHour?: number; // 1日の開始時刻（0-12、デフォルト0）
  createdAt?: string;
  updatedAt?: string;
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
  countdownMode: 'detailed' | 'daysOnly' | 'weeksOnly' | 'yearsOnly';
  progressMode: 'bar' | 'circle' | 'grid';
  seasonalBackdropEnabled?: boolean; // 季節の背景の表示（未設定はONとして扱う）
}

// ヘルパー関数
const getUserDocRef = () => {
  const user = getCurrentUser();
  if (!user) {
    throw new Error('ユーザーがログインしていません');
  }
  return doc(getFirestore(), COLLECTIONS.USERS, user.uid);
};

// =============== ユーザー設定 ===============

/**
 * ユーザー設定を保存
 */
export const saveUserSettingsToFirestore = async (
  settings: UserSettings
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();

    await withRetry(
      async () => {
        await setDoc(
          doc(collection(userDoc, COLLECTIONS.SETTINGS), 'user'),
          {
            ...settings,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      },
      {
        maxRetries: 3,
        baseDelayMs: 1000,
        onRetry: (attempt, error) => {
          console.warn(`[Firestore] 設定保存リトライ (${attempt}/3):`, error.message);
        },
      }
    );
  } catch (error) {
    console.error('設定の保存に失敗しました:', error);
    throw error;
  }
};

/**
 * ユーザー設定を読み込み
 */
export const loadUserSettingsFromFirestore = async (): Promise<UserSettings | null> => {
  const userDoc = getUserDocRef();

  return await withRetry(
    async () => {
      const docSnapshot = await getDoc(doc(collection(userDoc, COLLECTIONS.SETTINGS), 'user'));
      const docData = docSnapshot.data();
      return docData ? (docData as UserSettings) : null;
    },
    {
      maxRetries: 1,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] 設定読み込みリトライ (${attempt}/1):`, error.message);
      },
    }
  );
};

// =============== 表示設定 ===============

/**
 * ホーム画面の表示設定を保存
 */
export const saveHomeDisplaySettingsToFirestore = async (
  settings: HomeDisplaySettings
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    await setDoc(
      doc(collection(userDoc, COLLECTIONS.SETTINGS), 'display'),
      {
        ...settings,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (error) {
    console.error('表示設定の保存に失敗しました:', error);
    throw error;
  }
};

/**
 * ホーム画面の表示設定を読み込み
 */
export const loadHomeDisplaySettingsFromFirestore = async (): Promise<HomeDisplaySettings | null> => {
  const userDoc = getUserDocRef();
  const docSnapshot = await getDoc(doc(collection(userDoc, COLLECTIONS.SETTINGS), 'display'));
  const docData = docSnapshot.data();

  if (docData) {
    return docData as HomeDisplaySettings;
  }
  return null;
};

// =============== ウィジェット設定 ===============

export interface WidgetSettingsFirestore {
  customText: string;
  messageSource?: string;
  showStreak?: boolean;
  showDiaryStatus?: boolean;
  showDateHeader?: boolean;
  countdownMode?: string;
  updatedAt?: string;
}

/**
 * ウィジェット設定をFirestoreに保存
 */
export const saveWidgetSettingsToFirestore = async (
  settings: WidgetSettingsFirestore
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    await setDoc(
      doc(collection(userDoc, COLLECTIONS.SETTINGS), 'widget'),
      {
        ...settings,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (error) {
    console.error('ウィジェット設定の保存に失敗しました:', error);
    throw error;
  }
};

/**
 * ウィジェット設定をFirestoreから読み込み
 */
export const loadWidgetSettingsFromFirestore = async (): Promise<WidgetSettingsFirestore | null> => {
  try {
    const userDoc = getUserDocRef();
    const docSnapshot = await getDoc(doc(collection(userDoc, COLLECTIONS.SETTINGS), 'widget'));
    const docData = docSnapshot.data();

    if (docData) {
      return docData as WidgetSettingsFirestore;
    }
    return null;
  } catch (error) {
    console.error('ウィジェット設定の読み込みに失敗しました:', error);
    return null;
  }
};

// =============== 日記 ===============

/**
 * 日記を保存（新規作成または更新）
 */
export const saveDiaryEntryToFirestore = async (
  entry: DiaryEntry
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    const now = new Date().toISOString();

    await withRetry(
      async () => {
        await setDoc(
          doc(collection(userDoc, COLLECTIONS.DIARIES), entry.id),
          {
            ...entry,
            updatedAt: now,
          },
          { merge: true }
        );
      },
      {
        maxRetries: 3,
        baseDelayMs: 1000,
        onRetry: (attempt, error) => {
          console.warn(`[Firestore] 日記保存リトライ (${attempt}/3):`, error.message);
        },
      }
    );
  } catch (error) {
    console.error('日記の保存に失敗しました:', error);
    throw error;
  }
};

/**
 * 日記のAIリフレクションのみを部分更新
 * 本文フィールドには触れないため、生成中のユーザー編集を上書きしない
 */
export const updateDiaryAIReflectionInFirestore = async (
  id: string,
  aiReflection: AIReflectionData
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    const now = new Date().toISOString();

    await withRetry(
      async () => {
        // 削除済みのドキュメントを再作成しない。
        await updateDoc(doc(collection(userDoc, COLLECTIONS.DIARIES), id), {
          aiReflection, updatedAt: now,
        });
      },
      {
        maxRetries: 3,
        baseDelayMs: 1000,
        onRetry: (attempt, error) => {
          console.warn(`[Firestore] AIリフレクション保存リトライ (${attempt}/3):`, error.message);
        },
      }
    );
  } catch (error) {
    console.error('AIリフレクションの保存に失敗しました:', error);
    throw error;
  }
};

/**
 * すべての日記を読み込み（日付降順）
 */
export const loadDiaryEntriesFromFirestore = async (): Promise<DiaryEntry[]> => {
  const userDoc = getUserDocRef();

  return await withRetry(
    async () => {
      const snapshot = await getDocs(
        query(collection(userDoc, COLLECTIONS.DIARIES), orderBy('date', 'desc'))
      );
      return snapshot.docs.map((docSnap) => docSnap.data() as DiaryEntry);
    },
    {
      maxRetries: 1,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] 日記一覧読み込みリトライ (${attempt}/1):`, error.message);
      },
    }
  );
};

/**
 * 特定の日付の日記を取得
 */
export const getDiaryByDateFromFirestore = async (
  date: string
): Promise<DiaryEntry | null> => {
  const userDoc = getUserDocRef();

  return await withRetry(
    async () => {
      const docSnapshot = await getDoc(doc(collection(userDoc, COLLECTIONS.DIARIES), date));
      const docData = docSnapshot.data();
      return docData ? (docData as DiaryEntry) : null;
    },
    {
      maxRetries: 1,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] 日記取得リトライ (${attempt}/1):`, error.message);
      },
    }
  );
};

/**
 * 日記を削除
 * 日記のドキュメントを削除し、関連するAIリフレクションの生成履歴も削除する
 */
export const deleteDiaryEntryFromFirestore = async (id: string): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    await deleteDoc(doc(collection(userDoc, COLLECTIONS.DIARIES), id));
    console.log(`[Firestore] 日記 ${id} を削除しました`);

    // AIリフレクションの生成履歴も削除（月間利用回数は維持）
    // idは日付形式（YYYY-MM-DD）なので、そのまま使用
    try {
      const usageRef = doc(collection(userDoc, COLLECTIONS.USAGE), 'aiReflection');
      const usageDoc = await getDoc(usageRef);

      if (usageDoc.exists()) {
        const data = usageDoc.data();
        if (data?.reflectionHistory && data.reflectionHistory[id]) {
          // reflectionHistoryから該当日付のエントリを削除
          const updatedReflectionHistory = { ...data.reflectionHistory };
          delete updatedReflectionHistory[id];

          await updateDoc(usageRef, {
            reflectionHistory: updatedReflectionHistory,
            updatedAt: new Date().toISOString(),
          });
          console.log(`[Firestore] 日記 ${id} の生成履歴を削除しました`);
        } else {
          console.log(`[Firestore] 日記 ${id} の生成履歴は存在しませんでした`);
        }
      }
    } catch (usageError) {
      // 生成履歴の削除に失敗しても日記削除は成功として扱う
      console.error('[Firestore] 生成履歴の削除に失敗:', usageError);
    }
  } catch (error) {
    console.error('日記の削除に失敗しました:', error);
    throw error;
  }
};

/**
 * 月ごとの日記を取得
 */
export const getDiariesByMonthFromFirestore = async (
  year: number,
  month: number
): Promise<DiaryEntry[]> => {
  const userDoc = getUserDocRef();
  const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const endDate = `${year}-${String(month).padStart(2, '0')}-31`;

  return await withRetry(
    async () => {
      const snapshot = await getDocs(
        query(
          collection(userDoc, COLLECTIONS.DIARIES),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
          orderBy('date', 'desc')
        )
      );
      return snapshot.docs.map((docSnap) => docSnap.data() as DiaryEntry);
    },
    {
      maxRetries: 1,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] 月別日記取得リトライ (${attempt}/1):`, error.message);
      },
    }
  );
};

// =============== 習慣 ===============

/** Firestore 上の習慣ドキュメント（users/{uid}/habits/{YYYY-MM-DD}） */
interface HabitDayDocument {
  date: string;
  items: HabitItem[];
  updatedAt: string;
}

/**
 * 指定日の習慣一覧を保存する。
 * 項目が空になった日はドキュメントごと削除して、全件取得時のノイズを減らす。
 */
export const saveHabitDayToFirestore = async (
  date: string,
  items: HabitItem[]
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    const docRef = doc(collection(userDoc, COLLECTIONS.HABITS), date);

    await withRetry(
      async () => {
        if (items.length === 0) {
          await deleteDoc(docRef);
          return;
        }
        const data: HabitDayDocument = {
          date,
          // Firestore は undefined を「Unsupported field value」として拒否するので、値のないフィールドは落とす
          items: items.map(
            (item) =>
              Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined)) as HabitItem
          ),
          updatedAt: new Date().toISOString(),
        };
        await setDoc(docRef, data);
      },
      {
        maxRetries: 3,
        baseDelayMs: 1000,
        onRetry: (attempt, error) => {
          console.warn(`[Firestore] 習慣保存リトライ (${attempt}/3):`, error.message);
        },
      }
    );
  } catch (error) {
    console.error('習慣の保存に失敗しました:', error);
    throw error;
  }
};

/**
 * 習慣をすべて取得する（日付 → 項目一覧）。
 * 1日あたり最大3件と小さいので、全件をまとめて読んでローカルキャッシュに載せる。
 */
export const loadAllHabitsFromFirestore = async (): Promise<HabitsByDate> => {
  const userDoc = getUserDocRef();

  return await withRetry(
    async () => {
      const snapshot = await getDocs(collection(userDoc, COLLECTIONS.HABITS));
      const result: HabitsByDate = {};
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data() as Partial<HabitDayDocument>;
        if (Array.isArray(data.items) && data.items.length > 0) {
          result[docSnap.id] = data.items;
        }
      }
      return result;
    },
    {
      maxRetries: 1,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] 習慣取得リトライ (${attempt}/1):`, error.message);
      },
    }
  );
};

// =============== 人生ノート ===============

/** Firestore は undefined を「Unsupported field value」として拒否するので、値のないフィールドは落とす */
const stripUndefined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

/** 人生ノートを1件保存する（users/{uid}/notes/{noteId}） */
export const saveNoteToFirestore = async (note: Note): Promise<void> => {
  const userDoc = getUserDocRef();
  const docRef = doc(collection(userDoc, COLLECTIONS.NOTES), note.id);
  await withRetry(
    async () => {
      await setDoc(docRef, stripUndefined(note));
    },
    {
      maxRetries: 3,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] ノート保存リトライ (${attempt}/3):`, error.message);
      },
    }
  );
};

/** 人生ノートを1件削除する */
export const deleteNoteFromFirestore = async (noteId: string): Promise<void> => {
  const userDoc = getUserDocRef();
  const docRef = doc(collection(userDoc, COLLECTIONS.NOTES), noteId);
  await withRetry(
    async () => {
      await deleteDoc(docRef);
    },
    {
      maxRetries: 3,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] ノート削除リトライ (${attempt}/3):`, error.message);
      },
    }
  );
};

/** 人生ノートTOPの並び順を保存する（users/{uid}/settings/notesLayout） */
export const saveNotesLayoutToFirestore = async (layout: NotesLayout): Promise<void> => {
  const docRef = doc(collection(getUserDocRef(), COLLECTIONS.SETTINGS), 'notesLayout');
  await withRetry(
    async () => {
      await setDoc(docRef, { order: layout.order, updatedAt: layout.updatedAt });
    },
    {
      maxRetries: 3,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] ノートの並び順の保存リトライ (${attempt}/3):`, error.message);
      },
    }
  );
};

/** 人生ノートTOPの並び順を読む。無い・形が違えば null */
export const loadNotesLayoutFromFirestore = async (): Promise<NotesLayout | null> => {
  const snapshot = await getDoc(doc(collection(getUserDocRef(), COLLECTIONS.SETTINGS), 'notesLayout'));
  const data = snapshot.data();
  if (!data || !Array.isArray(data.order) || typeof data.updatedAt !== 'string') return null;
  return { order: data.order.filter((value: unknown): value is string => typeof value === 'string'), updatedAt: data.updatedAt };
};

/** 人生ノートをすべて取得する（ID → ノート） */
export const loadAllNotesFromFirestore = async (): Promise<Record<string, Note>> => {
  const userDoc = getUserDocRef();
  return await withRetry(
    async () => {
      const snapshot = await getDocs(collection(userDoc, COLLECTIONS.NOTES));
      const result: Record<string, Note> = {};
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data() as Partial<Note>;
        if (data && (data.kind === 'insight' || data.kind === 'wish')) {
          result[docSnap.id] = { ...(data as Note), id: docSnap.id };
        }
      }
      return result;
    },
    {
      maxRetries: 1,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] ノート取得リトライ (${attempt}/1):`, error.message);
      },
    }
  );
};

// =============== 週次インサイト ===============

/**
 * 週次インサイトのデータ構造（Firestore用・V1）
 */
export interface WeeklyInsightDocument {
  weekKey: string; // YYYY-Www形式 (例: 2026-W04)
  weekStartDate: string;
  weekEndDate: string;
  entryCount: number;
  summary: string;
  patterns: Array<{
    type: string;
    title: string;
    description: string;
    examples?: Array<{ date: string; quote: string }>;
    frequency?: number;
    insight?: string; // V2のみ
  }>;
  question: string;
  generatedAt: string;
  modelVersion?: string;
  // V2 / V3 追加フィールド（V3 は good / change / nextWeek を持つ。summary は履歴一覧用に good.body を入れる）
  schemaVersion?: 2 | 3;
  intentionToAction?: {
    achieved: Array<{
      intentionDate: string;
      intention: string;
      achievedDate: string;
      achievement: string;
    }>;
    successAnalysis: string;
    celebration: string;
  };
  actionSuggestion?: {
    mainSuggestion: {
      action: string;
      reason: string;
      suggestedTiming: string;
    };
    keepDoing?: string;
  };
  // V3 追加フィールド
  good?: { headline: string; body: string; quotes: Array<{ date: string; quote: string }> };
  change?: { headline: string; body: string; quotes: Array<{ date: string; quote: string }> };
  nextWeek?: { body: string; candidates: Array<{ title: string; reason: string }> };
}

/**
 * 週次インサイトを保存
 */
export const saveWeeklyInsightToFirestore = async (
  insight: WeeklyInsightDocument
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    await setDoc(doc(collection(userDoc, COLLECTIONS.WEEKLY_INSIGHTS), insight.weekKey), {
        ...insight,
        updatedAt: new Date().toISOString(),
      });
  } catch (error) {
    console.error('[Firestore] 週次インサイトの保存に失敗しました:', error);
    throw error;
  }
};

/**
 * 特定の週の週次インサイトを取得
 */
export const getWeeklyInsightFromFirestore = async (
  weekKey: string
): Promise<WeeklyInsightDocument | null> => {
  try {
    const userDoc = getUserDocRef();
    const docSnapshot = await getDoc(doc(collection(userDoc, COLLECTIONS.WEEKLY_INSIGHTS), weekKey));

    if (docSnapshot.exists()) {
      const data = docSnapshot.data() as WeeklyInsightDocument;
      return data;
    }
    return null;
  } catch (error) {
    console.error('[Firestore] 週次インサイトの取得に失敗しました:', error);
    return null;
  }
};

/**
 * 特定の週の週次インサイトキャッシュを削除
 */
export const deleteWeeklyInsightFromFirestore = async (
  weekKey: string
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    await deleteDoc(doc(collection(userDoc, COLLECTIONS.WEEKLY_INSIGHTS), weekKey));
  } catch (error) {
    console.error('[Firestore] 週次インサイトの削除に失敗しました:', error);
    throw error;
  }
};

/**
 * 最新の週次インサイトを取得（複数件）
 */
export const getRecentWeeklyInsightsFromFirestore = async (
  limit: number = 4
): Promise<WeeklyInsightDocument[]> => {
  try {
    const userDoc = getUserDocRef();
    const snapshot = await getDocs(
      query(collection(userDoc, COLLECTIONS.WEEKLY_INSIGHTS), orderBy('weekStartDate', 'desc'), limitTo(limit))
    );

    return snapshot.docs.map((docSnap) => docSnap.data() as WeeklyInsightDocument);
  } catch (error) {
    console.error('週次インサイト一覧の取得に失敗しました:', error);
    return [];
  }
};

/**
 * 指定期間内の日記を取得（週次インサイト生成用）
 */
export const getDiariesByDateRangeFromFirestore = async (
  startDate: string,
  endDate: string
): Promise<DiaryEntry[]> => {
  const userDoc = getUserDocRef();

  return await withRetry(
    async () => {
      const snapshot = await getDocs(
        query(
          collection(userDoc, COLLECTIONS.DIARIES),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
          orderBy('date', 'asc')
        )
      );
      return snapshot.docs.map((docSnap) => docSnap.data() as DiaryEntry);
    },
    {
      maxRetries: 1,
      baseDelayMs: 1000,
      onRetry: (attempt, error) => {
        console.warn(`[Firestore] 期間指定日記取得リトライ (${attempt}/1):`, error.message);
      },
    }
  );
};

// =============== 月次インサイト ===============

/**
 * ストーリーラインのムード型
 */
type StorylineMood = 'busy' | 'peaceful' | 'challenging' | 'growing' | 'joyful' | 'reflective';

/**
 * 月次インサイトのデータ構造（Firestore用・新構造）
 * 注意：既存データとの後方互換性のため、新フィールドはオプショナル
 */
export interface MonthlyInsightDocument {
  monthKey: string; // YYYY-MM形式 (例: 2026-01)
  monthStartDate: string;
  monthEndDate: string;
  entryCount: number;
  // 新セクション（オプショナル：既存データとの互換性）
  lifeContextSummary?: string;
  storyline?: {
    beginning: {
      period: string;
      summary: string;
      keyQuote?: string;
      mood: StorylineMood;
    };
    middle: {
      period: string;
      summary: string;
      keyQuote?: string;
      mood: StorylineMood;
    };
    end: {
      period: string;
      summary: string;
      keyQuote?: string;
      mood: StorylineMood;
    };
  };
  valueDiscovery?: {
    primaryValue: {
      name: string;
      evidence: string[];
      insight: string;
    };
    secondaryValues: Array<{
      name: string;
      briefEvidence: string;
    }>;
    hiddenInsight: string;
  };
  highlights: Array<{
    date: string;
    type: 'achievement' | 'connection' | 'discovery' | 'turning_point';
    title: string;
    description: string;
    quote?: string;
  }>;
  letterToFutureSelf?: string;
  growth: {
    improvements: string[];
    challenges: string[];
    transformation?: string;
  };
  question: string;
  generatedAt: string;
  modelVersion?: string;
  // 後方互換性（旧フィールド）
  summary?: string;
  themes?: Array<{
    type: string;
    title: string;
    description: string;
    examples?: Array<{ date: string; quote: string }>;
  }>;
}

/**
 * オブジェクトからundefined値を再帰的に除去
 * Firestoreはundefined値をサポートしないため、保存前に除去が必要
 */
const removeUndefinedFields = <T extends Record<string, unknown>>(obj: T): Partial<T> => {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) {
      continue; // undefinedはスキップ
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      // ネストされたオブジェクトを再帰的に処理
      result[key] = removeUndefinedFields(value as Record<string, unknown>);
    } else if (Array.isArray(value)) {
      // 配列内のオブジェクトも処理
      result[key] = value.map((item) =>
        item !== null && typeof item === 'object'
          ? removeUndefinedFields(item as Record<string, unknown>)
          : item
      );
    } else {
      result[key] = value;
    }
  }
  return result as Partial<T>;
};

/**
 * 月次インサイトを保存
 */
export const saveMonthlyInsightToFirestore = async (
  insight: MonthlyInsightDocument
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    // undefinedフィールドを除去してから保存
    const cleanedInsight = removeUndefinedFields(insight as unknown as Record<string, unknown>);
    await setDoc(doc(collection(userDoc, COLLECTIONS.MONTHLY_INSIGHTS), insight.monthKey), {
        ...cleanedInsight,
        updatedAt: new Date().toISOString(),
      });
  } catch (error) {
    console.error('[Firestore] 月次インサイトの保存に失敗しました:', error);
    throw error;
  }
};

/**
 * 特定の月の月次インサイトを取得
 */
export const getMonthlyInsightFromFirestore = async (
  monthKey: string
): Promise<MonthlyInsightDocument | null> => {
  try {
    const userDoc = getUserDocRef();
    const docSnapshot = await getDoc(doc(collection(userDoc, COLLECTIONS.MONTHLY_INSIGHTS), monthKey));

    if (docSnapshot.exists()) {
      const data = docSnapshot.data() as MonthlyInsightDocument;
      return data;
    }
    return null;
  } catch (error) {
    console.error('[Firestore] 月次インサイトの取得に失敗しました:', error);
    return null;
  }
};

/**
 * 特定の月の月次インサイトキャッシュを削除
 */
export const deleteMonthlyInsightFromFirestore = async (
  monthKey: string
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    await deleteDoc(doc(collection(userDoc, COLLECTIONS.MONTHLY_INSIGHTS), monthKey));
  } catch (error) {
    console.error('[Firestore] 月次インサイトの削除に失敗しました:', error);
    throw error;
  }
};

/**
 * 最新の月次インサイトを取得（複数件）
 */
export const getRecentMonthlyInsightsFromFirestore = async (
  limit: number = 6
): Promise<MonthlyInsightDocument[]> => {
  try {
    const userDoc = getUserDocRef();
    const snapshot = await getDocs(
      query(collection(userDoc, COLLECTIONS.MONTHLY_INSIGHTS), orderBy('monthStartDate', 'desc'), limitTo(limit))
    );

    return snapshot.docs.map((docSnap) => docSnap.data() as MonthlyInsightDocument);
  } catch (error) {
    console.error('月次インサイト一覧の取得に失敗しました:', error);
    return [];
  }
};

// =============== AI同意状態 ===============

import type { AIConsentStatus } from '../../types/aiConsent';

/**
 * AI同意状態を保存
 */
export const saveAIConsentToFirestore = async (
  consent: AIConsentStatus
): Promise<void> => {
  try {
    const userDoc = getUserDocRef();
    await setDoc(
      doc(collection(userDoc, COLLECTIONS.SETTINGS), 'aiConsent'),
      {
        ...consent,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (error) {
    console.error('AI同意状態の保存に失敗しました:', error);
    throw error;
  }
};

/**
 * AI同意状態を読み込み
 */
export const loadAIConsentFromFirestore = async (): Promise<AIConsentStatus | null> => {
  const userDoc = getUserDocRef();
  const docSnapshot = await getDocFromServer(doc(collection(userDoc, COLLECTIONS.SETTINGS), 'aiConsent'));
  const docData = docSnapshot.data();

  if (docData) {
    return docData as AIConsentStatus;
  }
  return null;
};
