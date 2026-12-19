import { useCallback, useEffect, useState } from 'react';
import { getCurrentUser } from '../services/firebase/auth';
import { loadUserSettings } from '../utils/storage';
import {
  loadNotes,
  saveNote,
  saveNotes,
  deleteNote,
  syncNotesFromFirestore,
  subscribeNotesChanged,
} from '../utils/noteStorage';
import {
  buildNewNote,
  normalizeNoteInput,
  withWishPlan,
  type NewNoteOptions,
  type NoteInput,
} from '../utils/lifeNotes';
import { deleteDiaryPhoto } from '../services/diaryPhoto';
import type { DiaryPhoto } from '../types/diaryPhoto';
import type { Note, NoteKind, WishStep } from '../types/note';

export interface LifeNotesProfile {
  birthday: string;
  targetLifespan: number;
  /** 1日の始まりの時刻（一歩をやった日を決めるのに使う） */
  dayStartHour: number;
}

/** 人生ノートの一覧と操作。読み取りはローカルキャッシュ、表示のたびに Firestore で最新化する */
export const useLifeNotes = () => {
  const [notes, setNotes] = useState<Note[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [profile, setProfile] = useState<LifeNotesProfile | null>(null);

  const loadFromCache = useCallback(async () => {
    setNotes(await loadNotes());
  }, []);

  const reload = useCallback(async () => {
    try {
      // ノートと生年月日を別々に映すと、あとから「今 ◯歳」の行が入って一覧がずれるので、両方そろえてから映す
      const [loadedNotes, settings] = await Promise.all([loadNotes(), loadUserSettings()]);
      setNotes(loadedNotes);
      setProfile(
        settings
          ? {
              birthday: settings.birthday,
              targetLifespan: settings.targetLifespan,
              dayStartHour: settings.dayStartHour ?? 0,
            }
          : null
      );
      setIsLoading(false);
      if (await syncNotesFromFirestore()) {
        await loadFromCache();
      }
    } catch (error) {
      console.error('Failed to reload notes:', error);
    } finally {
      setIsLoading(false);
    }
  }, [loadFromCache]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 日記画面から気づきを残したときなど、ほかの場所での変更を映す
  useEffect(() => subscribeNotesChanged(() => void loadFromCache()), [loadFromCache]);

  const addNote = useCallback(async (kind: NoteKind, input: NoteInput, options: NewNoteOptions = {}) => {
    const note = buildNewNote(kind, input, options);
    await saveNote(note);
    return note;
  }, []);

  /**
   * ノートを直す。doneAt はやりたいことのできた日（YYYY-MM-DD・null=まだ・undefined=変えない）。
   * plan はやりたいことの次の一歩とやった一歩（undefined=変えない）。
   * cover はやりたいことの表紙（null=外す・undefined=変えない）。差し替えた・外した古い写真は保存してから消す。
   * 戻り値: 今回はじめて「できた」にしたか
   */
  const updateNote = useCallback(
    async (
      note: Note,
      input: NoteInput,
      targetAge?: number | null,
      doneAt?: string | null,
      plan?: { nextStep: string; steps: WishStep[] },
      cover?: DiaryPhoto | null
    ) => {
      const normalized = normalizeNoteInput(note.kind, input);
      let next: Note = {
        ...note,
        title: normalized.title,
        body: normalized.body,
        updatedAt: new Date().toISOString(),
      };
      if (note.kind === 'insight') {
        if (normalized.memo) next.memo = normalized.memo;
        else delete next.memo;
        if (normalized.icon) next.icon = normalized.icon;
        else delete next.icon;
      }
      if (note.kind === 'wish' && targetAge !== undefined) {
        if (targetAge === null) {
          delete next.targetAge;
        } else {
          next.targetAge = targetAge;
        }
      }
      if (note.kind === 'wish' && doneAt !== undefined) {
        if (doneAt === null) {
          delete next.doneAt;
        } else {
          next.doneAt = doneAt;
        }
      }
      if (note.kind === 'wish' && plan) {
        next = withWishPlan(next, plan.nextStep, plan.steps);
      }
      if (note.kind === 'wish' && cover !== undefined) {
        if (cover === null) delete next.cover;
        else next.cover = cover;
      }
      const owner = getCurrentUser()?.uid;
      await saveNote(next);
      if (getCurrentUser()?.uid !== owner) return false;
      if (note.cover && note.cover.id !== next.cover?.id) {
        void deleteDiaryPhoto(note.cover.id, 'noteCover');
      }
      return !note.doneAt && !!next.doneAt;
    },
    []
  );

  /** やりたいことを並び替える（年齢をまたいだら「◯歳までに」も変わる）。変わったものだけ保存する */
  const reorderWishes = useCallback(async (updates: Array<{ note: Note; targetAge: number; sortOrder: number }>) => {
    const now = new Date().toISOString();
    const changed = updates
      .filter(({ note, targetAge, sortOrder }) => note.targetAge !== targetAge || note.sortOrder !== sortOrder)
      .map(({ note, targetAge, sortOrder }) => ({ ...note, targetAge, sortOrder, updatedAt: now }));
    await saveNotes(changed);
  }, []);

  /** 気づきを並び替える（並べた順に 0,1,2… を振る）。変わったものだけ保存する */
  const reorderInsights = useCallback(async (ordered: Note[]) => {
    const now = new Date().toISOString();
    const changed = ordered
      .map((note, index) => ({ note, sortOrder: index }))
      .filter(({ note, sortOrder }) => note.sortOrder !== sortOrder)
      .map(({ note, sortOrder }) => ({ ...note, sortOrder, updatedAt: now }));
    await saveNotes(changed);
  }, []);

  /** ノートを消す。表紙の写真があれば端末とクラウドからも消す */
  const removeNote = useCallback(async (note: Note) => {
    const owner = getCurrentUser()?.uid;
    await deleteNote(note.id);
    if (getCurrentUser()?.uid !== owner) return;
    if (note.cover) void deleteDiaryPhoto(note.cover.id, 'noteCover');
  }, []);

  return { notes, isLoading, profile, reload, addNote, updateNote, reorderWishes, reorderInsights, removeNote };
};
