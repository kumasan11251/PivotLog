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
import { logAnalyticsEvent } from '../services/firebase';
import { normalizePreviousFocusResult, type PreviousFocusResult } from '../utils/previousFocus';

export type DiaryFieldKey = 'goodTime' | 'wastedTime' | 'tomorrow';
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface DiaryFormState {
  goodTime: string;
  wastedTime: string;
  tomorrow: string;
  /** 前日の「明日、大切にしたいこと」への答え（null＝未回答） */
  previousFocusResult: PreviousFocusResult | null;
}

const EMPTY_FORM: DiaryFormState = { goodTime: '', wastedTime: '', tomorrow: '', previousFocusResult: null };

const normalized = (form: DiaryFormState): DiaryFormState => ({
  goodTime: form.goodTime.trim(),
  wastedTime: form.wastedTime.trim(),
  tomorrow: form.tomorrow.trim(),
  previousFocusResult: form.previousFocusResult,
});
const formsEqual = (a: DiaryFormState, b: DiaryFormState) =>
  a.goodTime === b.goodTime && a.wastedTime === b.wastedTime && a.tomorrow === b.tomorrow &&
  a.previousFocusResult === b.previousFocusResult;
// 本文が空なら日記は無い扱い（答えだけでは日記を作らない。本文を書いたときに一緒に保存される）
const isEmpty = (form: DiaryFormState) => !form.goodTime && !form.wastedTime && !form.tomorrow;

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

  const saveLatest = useCallback(async (): Promise<boolean> => {
    if (!isLoadedRef.current) return true;
    if (inFlightSaveRef.current) await inFlightSaveRef.current;

    const run = async (): Promise<boolean> => {
      while (true) {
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
            logAnalyticsEvent('diary_saved', {
              is_new: isNewEntry ? 1 : 0,
              filled_fields: [snapshot.goodTime, snapshot.wastedTime, snapshot.tomorrow].filter(Boolean).length,
            });

            const userSettings = await loadUserSettings();
            const dayStartHour = userSettings?.dayStartHour ?? 0;
            if (dateString === getEffectiveToday(dayStartHour)) {
              try {
                await cancelTodayReminderAndReschedule({
                  tomorrowText: snapshot.tomorrow,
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
            }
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
  }, [dateString]);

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
