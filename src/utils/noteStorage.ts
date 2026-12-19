import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCurrentUser } from '../services/firebase/auth';
import { loadAllNotesFromFirestore } from '../services/firebase/firestore';
import { enqueueChanges, getPendingNoteChanges, sendInBackground } from './syncQueue';
import type { Note } from '../types/note';

// ノートID → ノート
// ログイン中は UID 付きキーがローカルキャッシュになり、正本は Firestore（users/{uid}/notes/{noteId}）。
// 読み取りは常にキャッシュから行い、syncNotesFromFirestore() でキャッシュを最新化する（習慣と同じ形）。
const NOTES_KEY = '@pivot_log_notes';

type NotesById = Record<string, Note>;

let cacheTail = Promise.resolve();
const revisions = new Map<string, number>();
const serial = <T>(task: () => Promise<T>): Promise<T> => {
  const next = cacheTail.then(task);
  cacheTail = next.then(() => undefined, () => undefined);
  return next;
};

/** 変更を知らせる先（日記画面から気づきを残したとき、人生ノートタブを最新にするため） */
type NotesListener = () => void;
const listeners = new Set<NotesListener>();

export const subscribeNotesChanged = (listener: NotesListener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const notifyChanged = () => {
  for (const listener of listeners) listener();
};

const keyFor = (uid?: string) => uid ? `${NOTES_KEY}_cache_${uid}` : NOTES_KEY;

const loadMap = async (key: string): Promise<NotesById> => {
  const raw = await AsyncStorage.getItem(key);
  return raw ? JSON.parse(raw) : {};
};

export const loadNotes = (): Promise<Note[]> => {
  const key = keyFor(getCurrentUser()?.uid);
  return serial(async () => Object.values(await loadMap(key)));
};

const commit = async (changes: Array<[string, Note | null]>): Promise<void> => {
  if (!changes.length) return;
  const uid = getCurrentUser()?.uid;
  const key = keyFor(uid);
  const operations = await serial(async () => {
    const previous = await loadMap(key);
    const map = { ...previous };
    for (const [id, note] of changes) {
      if (note) map[id] = note;
      else delete map[id];
    }
    // 端末保存に失敗した新規ノートを再送キューに残すと、再試行時に二重登録になる。
    await AsyncStorage.setItem(key, JSON.stringify(map));
    const queued = uid ? await enqueueChanges(uid, changes.map(([targetId, data]) => ({
      type: data ? 'saveNote' : 'deleteNote', targetId, data,
    }))).catch(async error => {
      await AsyncStorage.setItem(key, JSON.stringify(previous));
      throw error;
    }) : [];
    revisions.set(key, (revisions.get(key) ?? 0) + 1);
    notifyChanged();
    return queued;
  });
  // 端末への保存で完了とする。送信は待たない（圏外でも画面を止めない）
  if (uid) for (const op of operations) sendInBackground(uid, op);
};

export const saveNote = (note: Note) => commit([[note.id, note]]);
export const saveNotes = (notes: Note[]) => commit(notes.map(note => [note.id, note]));
export const deleteNote = (id: string) => commit([[id, null]]);

// 取得中の編集や、後から開始した同期で古くなった応答は破棄する。
export const syncNotesFromFirestore = async (): Promise<boolean> => {
  const uid = getCurrentUser()?.uid;
  if (!uid) return false;
  const key = keyFor(uid);
  const revision = (revisions.get(key) ?? 0) + 1;
  revisions.set(key, revision);
  try {
    const [remote, pending] = await Promise.all([loadAllNotesFromFirestore(), getPendingNoteChanges()]);
    return await serial(async () => {
      if (getCurrentUser()?.uid !== uid || revisions.get(key) !== revision) return false;
      const merged: NotesById = { ...remote };
      for (const { id, note } of pending) {
        if (note) merged[id] = note;
        else delete merged[id];
      }
      const previousJson = await AsyncStorage.getItem(key);
      const mergedJson = JSON.stringify(merged);
      await AsyncStorage.setItem(key, mergedJson);
      // ほかの端末での変更を、ホームの「今日の視点」やウィジェットにも映す
      if (mergedJson !== previousJson) notifyChanged();
      return true;
    });
  } catch (error) {
    console.warn('Failed to sync notes from Firestore:', error);
    return false;
  }
};

/**
 * ノートのローカルデータをすべて削除する（アカウント削除時などに使用）
 * Firestore 側はサーバーの deleteMyAccount（functions/src/accountDeletion.ts）が users/{uid} ごと削除する
 */
export const clearAllNotes = async (): Promise<void> => {
  try {
    const keys = [NOTES_KEY];
    const user = getCurrentUser();
    if (user) {
      keys.push(`${NOTES_KEY}_cache_${user.uid}`);
    }
    await AsyncStorage.multiRemove(keys);
  } catch (error) {
    console.error('Failed to clear notes:', error);
  }
};
