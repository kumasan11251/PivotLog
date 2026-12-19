import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  saveDiaryEntry,
  getDiaryByDate,
  deleteDiaryEntry,
  DiaryEntry,
  loadDiaryEntries,
  loadUserSettings,
} from '../utils/storage';
import { calculateStreakFromEntries } from '../utils/streakCalculator';
import { PLACEHOLDERS, ENCOURAGEMENT_MESSAGES, getDailyElement } from '../constants/diaryEntry';
import { getEffectiveToday } from '../utils/dateUtils';
import { cancelTodayReminderAndReschedule, clearBadge } from '../services/notification';
import { getCurrentUser, logAnalyticsEvent } from '../services/firebase';
import { normalizePreviousFocusResult, type PreviousFocusResult } from '../utils/previousFocus';
import { deleteDiaryPhoto } from '../services/diaryPhoto';
import type { DiaryPhoto } from '../types/diaryPhoto';

export type DiaryFieldKey = 'goodTime' | 'wastedTime' | 'tomorrow';
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface DiaryFormState {
  goodTime: string;
  wastedTime: string;
  tomorrow: string;
  /** 前日の「明日、大切にしたいこと」への答え（null＝未回答） */
  previousFocusResult: PreviousFocusResult | null;
  /** 今日の1枚（undefined＝一度も付けていない、null＝外した） */
  photo?: DiaryPhoto | null;
}

const EMPTY_FORM: DiaryFormState = { goodTime: '', wastedTime: '', tomorrow: '', previousFocusResult: null };

const normalizedPhoto = (photo: DiaryPhoto | null): DiaryPhoto | null =>
  photo?.caption === undefined ? photo : { ...photo, caption: photo.caption.trim() };
const normalized = (form: DiaryFormState): DiaryFormState => ({
  goodTime: form.goodTime.trim(),
  wastedTime: form.wastedTime.trim(),
  tomorrow: form.tomorrow.trim(),
  previousFocusResult: form.previousFocusResult,
  // Firestore に undefined を書けないので、一度も付けていない日は項目ごと持たない
  ...(form.photo !== undefined ? { photo: normalizedPhoto(form.photo) } : {}),
});
const photoId = (form: DiaryFormState) => form.photo?.id ?? null;
const formsEqual = (a: DiaryFormState, b: DiaryFormState) =>
  a.goodTime === b.goodTime && a.wastedTime === b.wastedTime && a.tomorrow === b.tomorrow &&
  a.previousFocusResult === b.previousFocusResult && photoId(a) === photoId(b) &&
  (a.photo?.caption ?? '') === (b.photo?.caption ?? '');
// 本文も写真も無ければ日記は無い扱い（答えだけでは日記を作らない。本文か写真を足したときに一緒に保存される）
// 写真だけの日も日記として残す（書けない日の入口になるように）
const isEmpty = (form: DiaryFormState) => !form.goodTime && !form.wastedTime && !form.tomorrow && !form.photo;

// 続けて保存したときに通知の組み直しが重ならないよう、順番に行う（画面を閉じたあとも続ける）
let notificationTail = Promise.resolve();

export const useDiaryEntry = (
  dateString: string,
  initialFormState?: DiaryFormState,
  onFormStateChange?: (formState: DiaryFormState) => void
) => {
  const [formState, setFormState] = useState<DiaryFormState>(() => (
    initialFormState ? { ...initialFormState } : { ...EMPTY_FORM }
  ));
  const [focusedField, setFocusedField] = useState<DiaryFieldKey | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [isLoaded, setIsLoaded] = useState(initialFormState !== undefined);
  // その日の初回保存時にのみ表示する一言（自動保存のたびに点滅しないよう初回に限定）

  const owner = useRef(getCurrentUser()?.uid);
  const formRef = useRef(formState);
  const savedRef = useRef<DiaryFormState>(normalized(formState));
  const mountedRef = useRef(true);
  const loadGenerationRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const isLoadedRef = useRef(initialFormState !== undefined);
  const initializedFromCacheRef = useRef(initialFormState !== undefined);
  const onFormStateChangeRef = useRef(onFormStateChange);
  // 自動保存のたびに全日記を読み込まないよう、streak算出結果を保持する
  const streakDaysRef = useRef<number | null>(null);

  useEffect(() => {
    onFormStateChangeRef.current = onFormStateChange;
  }, [onFormStateChange]);

  const encouragement = useMemo(() => getDailyElement(ENCOURAGEMENT_MESSAGES, new Date()), []);
  const placeholders = useMemo(() => ({
    goodTime: getDailyElement(PLACEHOLDERS.goodTime, new Date(), 0),
    wastedTime: getDailyElement(PLACEHOLDERS.wastedTime, new Date(), 1),
    tomorrow: getDailyElement(PLACEHOLDERS.tomorrow, new Date(), 2),
  }), []);

  const progress = useMemo(() => {
    let count = 0;
    if (focusedField !== 'goodTime' && formState.goodTime.trim()) count++;
    if (focusedField !== 'wastedTime' && formState.wastedTime.trim()) count++;
    if (focusedField !== 'tomorrow' && formState.tomorrow.trim()) count++;
    return count;
  }, [formState, focusedField]);

  const setFieldValue = useCallback((field: DiaryFieldKey, value: string) => {
    setFormState(prev => {
      const next = { ...prev, [field]: value };
      formRef.current = next;
      onFormStateChangeRef.current?.(next);
      return next;
    });
  }, []);

  // 写真を付ける・変える・外す。保存前に差し替えた写真（どこにも保存されていない）はすぐ消す
  const setPhoto = useCallback((photo: DiaryPhoto | null) => {
    const unsaved = formRef.current.photo;
    if (unsaved && unsaved.id !== photo?.id && unsaved.id !== savedRef.current.photo?.id) {
      void deleteDiaryPhoto(unsaved.id);
    }
    setFormState(prev => {
      // 変えたときは、ひとことを残す。空でも '' を入れる（merge 保存で、外した写真のひとことが戻らないように）
      const next = { ...prev, photo: photo && { ...photo, caption: prev.photo?.caption ?? '' } };
      formRef.current = next;
      onFormStateChangeRef.current?.(next);
      return next;
    });
  }, []);

  const setPhotoCaption = useCallback((caption: string) => {
    setFormState(prev => {
      if (!prev.photo) return prev;
      const next = { ...prev, photo: { ...prev.photo, caption } };
      formRef.current = next;
      onFormStateChangeRef.current?.(next);
      return next;
    });
  }, []);

  const setPreviousFocusResult = useCallback((result: PreviousFocusResult | null) => {
    setFormState(prev => {
      const next = { ...prev, previousFocusResult: result };
      formRef.current = next;
      onFormStateChangeRef.current?.(next);
      return next;
    });
  }, []);

  useEffect(() => {
    // 同じ画面内で読み込み済みの日付は、そのスナップショットをそのまま引き継ぐ。
    // 再取得すると、切替直後の入力を遅れて返ったデータで上書きする可能性がある。
    if (initializedFromCacheRef.current) return;

    const generation = ++loadGenerationRef.current;
    setIsLoaded(false);
    setSaveStatus('idle');

    void getDiaryByDate(dateString).then(existingDiary => {
      if (!mountedRef.current || generation !== loadGenerationRef.current) return;
      const loaded = existingDiary ? {
        goodTime: existingDiary.goodTime || '',
        wastedTime: existingDiary.wastedTime || '',
        tomorrow: existingDiary.tomorrow || '',
        previousFocusResult: normalizePreviousFocusResult(existingDiary.previousFocusResult),
        ...(existingDiary.photo !== undefined ? { photo: existingDiary.photo } : {}),
      } : { ...EMPTY_FORM };
      formRef.current = loaded;
      savedRef.current = normalized(loaded);
      setFormState(loaded);
      onFormStateChangeRef.current?.(loaded);
      isLoadedRef.current = true;
      setIsLoaded(true);
    }).catch(() => {
      if (!mountedRef.current || generation !== loadGenerationRef.current) return;
      setSaveStatus('error');
    });
  }, [dateString]);

  // 今日の日記を保存したあと、今日のリマインダーを止めて次の分を組み直す
  const refreshNotifications = useCallback(async (tomorrowText: string): Promise<void> => {
    try {
      const uid = owner.current;
      const userSettings = await loadUserSettings();
      const dayStartHour = userSettings?.dayStartHour ?? 0;
      if (getCurrentUser()?.uid !== uid || dateString !== getEffectiveToday(dayStartHour)) return;
      await cancelTodayReminderAndReschedule({
        tomorrowText,
        // 引用が使えない場合のみ呼ばれる（streak文言用）。
        // 同一セッション内でstreakは変わらないため、算出結果はキャッシュする
        getStreakDays: async () => {
          if (streakDaysRef.current !== null) return streakDaysRef.current;
          const allDiaries = await loadDiaryEntries();
          const { streakDays } = calculateStreakFromEntries(allDiaries, dayStartHour);
          streakDaysRef.current = streakDays;
          return streakDays;
        },
      });
      await clearBadge();
    } catch (notificationError) {
      console.error('日記保存後の通知更新に失敗しました', notificationError);
    }
  }, [dateString]);

  const saveLatest = useCallback(async (): Promise<boolean> => {
    if (!isLoadedRef.current) return true;
    if (inFlightSaveRef.current) await inFlightSaveRef.current;

    const run = async (): Promise<boolean> => {
      while (true) {
        if (getCurrentUser()?.uid !== owner.current) return false;
        const snapshot = normalized(formRef.current);
        if (formsEqual(snapshot, savedRef.current)) return true;
        if (mountedRef.current) setSaveStatus('saving');

        try {
          if (isEmpty(snapshot)) {
            // 答えだけ変わった（本文はまだ無い）ときは、消す日記も無いので書き込まない
            if (!isEmpty(savedRef.current)) await deleteDiaryEntry(dateString);
          } else {
            const now = new Date().toISOString();
            const entry: DiaryEntry = { id: dateString, date: dateString, ...snapshot, createdAt: now, updatedAt: now };
            const isNewEntry = isEmpty(savedRef.current);
            await saveDiaryEntry(entry);
            if (getCurrentUser()?.uid !== owner.current) return false;
            logAnalyticsEvent('diary_saved', {
              is_new: isNewEntry ? 1 : 0,
              filled_fields: [snapshot.goodTime, snapshot.wastedTime, snapshot.tomorrow].filter(Boolean).length,
              has_photo: snapshot.photo ? 1 : 0,
            });

            // 設定の読み込みは圏外だと時間がかかることがあるので、保存の完了（＝画面を閉じられる）を待たせない
            notificationTail = notificationTail.then(() => refreshNotifications(snapshot.tomorrow));
          }

          // 変えた・外した写真の古いほうは、新しい状態を保存できてから消す（保存に失敗したら古いほうを残す）
          if (getCurrentUser()?.uid !== owner.current) return false;
          const previousPhotoId = savedRef.current.photo?.id;
          if (previousPhotoId && previousPhotoId !== snapshot.photo?.id && !isEmpty(snapshot)) {
            void deleteDiaryPhoto(previousPhotoId);
          }
          savedRef.current = snapshot;
          if (mountedRef.current) {
            setSaveStatus('saved');
            if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
            statusTimerRef.current = setTimeout(() => {
              if (mountedRef.current) setSaveStatus('idle');
            }, 2000);
          }
          if (formsEqual(normalized(formRef.current), snapshot)) return true;
        } catch (error) {
          console.error('日記の保存に失敗しました', error);
          if (mountedRef.current) setSaveStatus('error');
          return false;
        }
      }
    };

    const promise = run();
    inFlightSaveRef.current = promise;
    try {
      return await promise;
    } finally {
      if (inFlightSaveRef.current === promise) inFlightSaveRef.current = null;
    }
  }, [dateString, refreshNotifications]);

  const flushPendingSave = useCallback(async (): Promise<boolean> => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    return saveLatest();
  }, [saveLatest]);

  useEffect(() => {
    if (!isLoaded || formsEqual(normalized(formState), savedRef.current)) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void saveLatest();
    }, 800);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [formState, isLoaded, saveLatest]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  return {
    formState,
    setFieldValue,
    setPreviousFocusResult,
    setPhoto,
    setPhotoCaption,
    focusedField,
    setFocusedField,
    saveStatus,
    isLoading: !isLoaded,
    isLoaded,
    progress,
    encouragement,
    placeholders,
    flushPendingSave,
  };
};
