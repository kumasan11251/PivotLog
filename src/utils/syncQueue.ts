import { getCurrentUser } from '../services/firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  saveUserSettingsToFirestore,
  saveHomeDisplaySettingsToFirestore,
  saveDiaryEntryToFirestore,
  deleteDiaryEntryFromFirestore,
  updateDiaryAIReflectionInFirestore,
  saveHabitDayToFirestore,
  saveNoteToFirestore,
  deleteNoteFromFirestore,
} from '../services/firebase/firestore';
import type { HabitItem } from '../types/habit';
import type { Note } from '../types/note';

const SYNC_QUEUE_KEY = '@pivot_log_sync_queue';


type SyncOperationType =
  | 'saveSettings'
  | 'saveDisplaySettings'
  | 'saveDiary'
  | 'deleteDiary'
  | 'updateReflection'
  | 'saveHabits'
  | 'saveNote'
  | 'deleteNote'
  | 'uploadDiaryPhoto'
  | 'deleteDiaryPhoto';

/** saveHabits 操作のペイロード（items が空なら Firestore 側は削除） */
export interface SaveHabitsPayload {
  date: string;
  items: HabitItem[];
}

/** まだ Firestore に届いていない人生ノートの変更（note が null なら削除） */
export interface PendingNoteChange {
  id: string;
  note: Note | null;
}

interface SyncOperation {
  id: string;
  type: SyncOperationType;
  targetId?: string;
  data: unknown;
  timestamp: string;
}

// 旧共有キーには所有者が記録されていないため、自動移行・再送しない。
const queueKey = (uid: string) => `${SYNC_QUEUE_KEY}_${uid}`;
const processing = new Set<string>();
let storageTail = Promise.resolve();

// 読み取りから書き戻しまでを直列化する。通信中はロックを保持しない。
const serialized = <T>(task: () => Promise<T>): Promise<T> => {
  const result = storageTail.then(task);
  storageTail = result.then(() => undefined, () => undefined);
  return result;
};

const loadQueue = async (uid: string): Promise<SyncOperation[]> => {
  const json = await AsyncStorage.getItem(queueKey(uid));
  return json ? JSON.parse(json) : [];
};

const pendingQueue = () => {
  const uid = getCurrentUser()?.uid;
  return uid ? serialized(() => loadQueue(uid)) : Promise.resolve<SyncOperation[]>([]);
};

type Change = Omit<SyncOperation, 'id' | 'timestamp'>;

// 同じ対象だけ置き換える。件数によって別の対象の未送信データを捨てない。
export const enqueueChanges = (uid: string, changes: Change[]) => serialized(async () => {
  const queue = await loadQueue(uid);
  const added = changes.map(change => ({
    ...change,
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    timestamp: new Date().toISOString(),
  }));
  const latest = deduplicateQueue([...queue, ...added]);
  await AsyncStorage.setItem(queueKey(uid), JSON.stringify(latest));
  return added;
});

export const addToSyncQueue = async (uid: string, change: Change): Promise<void> => {
  await enqueueChanges(uid, [change]);
};

// 通常保存と復帰時の再送を対象ごとに順序付ける。通信中の新しい編集は消さない。
const sending = new Map<string, Promise<void>>();
export const sendQueued = async (uid: string, op: SyncOperation): Promise<void> => {
  // 本文とAIは別々に保留し、同じ日付への通信は順番に行う。
  const key = JSON.stringify([uid, op.type === 'updateReflection' ? `saveDiary_${op.targetId}` : getDedupeKey(op)]);
  const task = (sending.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const latest = await serialized(async () =>
      deduplicateQueue(await loadQueue(uid)).find(item => getDedupeKey(item) === getDedupeKey(op))
    );
    if (latest?.id !== op.id || getCurrentUser()?.uid !== uid) return;
    let missingDiary = false;
    try {
      await executeOperation(op);
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (op.type !== 'updateReflection' || (code !== 'not-found' && code !== 'firestore/not-found')) {
        console.warn(`[SyncQueue] 操作 ${op.type} の同期に失敗:`, error);
        return;
      }
      missingDiary = true;
    }
    await serialized(async () => {
      const current = deduplicateQueue(await loadQueue(uid));
      // 本文の作成が未送信ならAIも保留。別端末で削除済みなら再送しない。
      if (missingDiary && current.some(item => item.type === 'saveDiary' && item.targetId === op.targetId)) return;
      if (current.some(item => item.id === op.id)) {
        await AsyncStorage.setItem(queueKey(uid), JSON.stringify(current.filter(item => item.id !== op.id)));
      }
    });
  });
  sending.set(key, task);
  try {
    await task;
  } finally {
    if (sending.get(key) === task) sending.delete(key);
  }
};

/**
 * 送信を始めるだけで、終わりは待たない。
 * 圏外では Firestore の書き込みが電波が戻るまで返ってこないので、待つと画面を閉じられなくなる。
 * 端末とキューへの保存が済んだあとに呼ぶこと（送れなければキューに残り、復帰時に再送する）。
 */
export const sendInBackground = (uid: string, op: SyncOperation): void => {
  void sendQueued(uid, op).catch(error => console.warn('[SyncQueue] 送信に失敗:', error));
};

export const processSyncQueue = async (): Promise<void> => {
  const uid = getCurrentUser()?.uid;
  if (!uid || processing.has(uid)) return;
  processing.add(uid);
  try {
    const queue = await serialized(() => loadQueue(uid));
    for (const op of deduplicateQueue(queue)) {
      if (getCurrentUser()?.uid !== uid) break;
      await sendQueued(uid, op);
    }
  } catch (error) {
    console.error('[SyncQueue] 同期処理中にエラー:', error);
  } finally {
    processing.delete(uid);
  }
};

export const getPendingDiaries = async () =>
  deduplicateQueue(await pendingQueue()).filter(op => op.type === 'saveDiary' || op.type === 'deleteDiary' || op.type === 'updateReflection');

/**
 * まだ Firestore に届いていない習慣の保存操作を返す（日付ごとに最新のみ）。
 * Firestore から全件を取り直すときに、未送信のローカル変更を上書きしないために使う。
 */
export const getPendingHabitOperations = async (): Promise<SaveHabitsPayload[]> => {
  try {
    const queue = await pendingQueue();
    const deduped = deduplicateQueue(queue.filter((op) => op.type === 'saveHabits'));
    return deduped.map((op) => op.data as SaveHabitsPayload);
  } catch (error) {
    console.error('[SyncQueue] 未送信の習慣操作の取得に失敗:', error);
    return [];
  }
};

/**
 * まだ Firestore に届いていない人生ノートの変更を返す（ノートごとに最後の操作だけ）。
 * Firestore から全件を取り直すときに、未送信のローカル変更を上書きしないために使う。
 */
export const getPendingNoteChanges = async (): Promise<PendingNoteChange[]> => {
  try {
    const queue = await pendingQueue();
    const latest = new Map<string, PendingNoteChange>();
    for (const op of queue) {
      if (!op.targetId) continue;
      if (op.type === 'saveNote') latest.set(op.targetId, { id: op.targetId, note: op.data as Note });
      if (op.type === 'deleteNote') latest.set(op.targetId, { id: op.targetId, note: null });
    }
    return [...latest.values()];
  } catch (error) {
    console.error('[SyncQueue] 未送信のノート操作の取得に失敗:', error);
    return [];
  }
};

/**
 * 同期キューを全削除
 */
export const clearSyncQueue = async (): Promise<void> => {
  const uid = getCurrentUser()?.uid;
  if (uid) await serialized(() => AsyncStorage.removeItem(queueKey(uid)));
};

const getDedupeKey = (op: SyncOperation): string => {
  // ノート・日記の保存と削除は同じ対象への変更。最後の操作だけを送る。
  // 同じ写真への削除はアップロードの終了を待って実行する。
  if (op.type === 'uploadDiaryPhoto' || op.type === 'deleteDiaryPhoto') {
    const album = (op.data as { album?: string } | null)?.album ?? 'diary';
    return `photo_${album}_${op.targetId}`;
  }
  const type = op.type === 'deleteNote' ? 'saveNote' : op.type === 'deleteDiary' ? 'saveDiary' : op.type;
  return `${type}_${op.targetId ?? ''}`;
};

const deduplicateQueue = (queue: SyncOperation[]): SyncOperation[] => {
  const map = new Map<string, SyncOperation>();
  for (const op of queue) {
    const key = getDedupeKey(op);
    if (op.type === 'deleteDiary') map.delete(`updateReflection_${op.targetId}`);
    map.set(key, op); // 後勝ち（最新が残る）
  }
  return Array.from(map.values());
};

const executeOperation = async (op: SyncOperation): Promise<void> => {
  switch (op.type) {
    case 'saveSettings':
      await saveUserSettingsToFirestore(op.data as Parameters<typeof saveUserSettingsToFirestore>[0]);
      break;
    case 'saveDisplaySettings':
      await saveHomeDisplaySettingsToFirestore(op.data as Parameters<typeof saveHomeDisplaySettingsToFirestore>[0]);
      break;
    case 'saveDiary':
      await saveDiaryEntryToFirestore(op.data as Parameters<typeof saveDiaryEntryToFirestore>[0]);
      break;
    case 'updateReflection':
      await updateDiaryAIReflectionInFirestore(op.targetId!, op.data as Parameters<typeof updateDiaryAIReflectionInFirestore>[1]);
      break;
    case 'deleteDiary':
      await deleteDiaryEntryFromFirestore(op.targetId!);
      break;
    case 'saveHabits': {
      const payload = op.data as SaveHabitsPayload;
      await saveHabitDayToFirestore(payload.date, payload.items);
      break;
    }
    case 'saveNote':
      await saveNoteToFirestore(op.data as Note);
      break;
    case 'deleteNote':
      await deleteNoteFromFirestore(op.targetId!);
      break;
    case 'uploadDiaryPhoto':
    case 'deleteDiaryPhoto': {
      // diaryPhoto はこのファイルを読み込むので、循環しないよう使うときに読み込む
      const photos = require('../services/diaryPhoto') as typeof import('../services/diaryPhoto');
      // album が無いのは表紙を入れる前に積んだ日記の写真
      const album = (op.data as { album?: import('../services/diaryPhoto').PhotoAlbum } | null)?.album ?? 'diary';
      if (op.type === 'uploadDiaryPhoto') await photos.uploadDiaryPhotoToStorage(op.targetId!, album);
      else await photos.deleteDiaryPhotoFromStorage(op.targetId!, album);
      break;
    }
  }
};
