/**
 * 人生ノートTOPのノートの並び順（長押しドラッグで並び替えたもの）
 *
 * 正本は Firestore users/{uid}/settings/notesLayout。端末には UID 付きキーでキャッシュし、
 * 表示はキャッシュから行う。サーバーと比べて updatedAt が新しいほうを採る。
 * 書き込みに失敗したら pending を立てておき、次に同期したときに送り直す。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCurrentUser } from '../services/firebase/auth';
import { loadNotesLayoutFromFirestore, saveNotesLayoutToFirestore } from '../services/firebase/firestore';
import { pickNewerNotesLayout, resolveNoteKindOrder, type NotesLayout } from './lifeNotes';
import type { NoteKind } from '../types/note';

const NOTES_LAYOUT_KEY = '@pivot_log_notes_layout';

interface CachedNotesLayout extends NotesLayout {
  /** サーバーにまだ届いていない */
  pending?: boolean;
}

const getScopedKey = (): string => {
  const user = getCurrentUser();
  return user ? `${NOTES_LAYOUT_KEY}_cache_${user.uid}` : NOTES_LAYOUT_KEY;
};

const loadCached = async (): Promise<CachedNotesLayout | null> => {
  try {
    const raw = await AsyncStorage.getItem(getScopedKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedNotesLayout;
    return parsed && Array.isArray(parsed.order) && typeof parsed.updatedAt === 'string' ? parsed : null;
  } catch (error) {
    console.error('Failed to load notes layout:', error);
    return null;
  }
};

const saveCached = async (layout: CachedNotesLayout): Promise<void> => {
  try {
    await AsyncStorage.setItem(getScopedKey(), JSON.stringify(layout));
  } catch (error) {
    console.error('Failed to save notes layout:', error);
  }
};

/** 端末に覚えている並び順（無ければ既定の順） */
export const loadNoteKindOrder = async (): Promise<NoteKind[]> =>
  resolveNoteKindOrder((await loadCached())?.order);

/** 並び順を保存する（端末へ先に書き、サーバーへ送る。送れなければ次の同期で送り直す） */
export const saveNoteKindOrder = async (order: NoteKind[]): Promise<void> => {
  const layout: NotesLayout = { order, updatedAt: new Date().toISOString() };
  await saveCached({ ...layout, pending: true });
  if (!getCurrentUser()) return;
  try {
    await saveNotesLayoutToFirestore(layout);
    // 送っている間にもう一度並び替えていたら、その分は pending のまま残す
    const current = await loadCached();
    if (current?.updatedAt === layout.updatedAt) await saveCached(layout);
  } catch (error) {
    console.warn('[notesLayout] サーバーへの保存に失敗（次の同期で送り直す）:', error);
  }
};

/**
 * サーバーと並び順をそろえる。新しいほうを採り、端末のほうが新しく未送信なら送る。
 * 返り値は表示する順（変わっていなくても返す）。
 */
export const syncNoteKindOrder = async (): Promise<NoteKind[]> => {
  const local = await loadCached();
  if (!getCurrentUser()) return resolveNoteKindOrder(local?.order);
  try {
    const remote = await loadNotesLayoutFromFirestore();
    const newer = pickNewerNotesLayout(local, remote);
    if (newer && newer === local) {
      if (local.pending) {
        await saveNotesLayoutToFirestore({ order: local.order, updatedAt: local.updatedAt });
        await saveCached({ order: local.order, updatedAt: local.updatedAt });
      }
    } else if (newer) {
      await saveCached(newer);
    }
    return resolveNoteKindOrder(newer?.order);
  } catch (error) {
    console.warn('[notesLayout] サーバーとの同期に失敗:', error);
    return resolveNoteKindOrder(local?.order);
  }
};

/** 退会・全データ削除のときに端末のキャッシュを消す */
export const clearNotesLayout = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(getScopedKey());
  } catch (error) {
    console.error('Failed to clear notes layout:', error);
  }
};
