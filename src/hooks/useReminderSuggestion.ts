/**
 * ホームの「毎晩のお知らせ」提案カードの表示判定と回答処理
 * - 記録が1日以上あり、リマインダーがオフで、この端末でまだ答えていないときだけ出す
 * - 回答（お知らせする／いまはいい）は端末単位で1回だけ記録し、以後は出さない
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { translate as t } from '../i18n';
import { enableReminder, loadReminderSettings } from '../services/notification';
import { logAnalyticsEvent } from '../services/firebase/analytics';

/** 提案カードへの回答（accepted / declined=許可されなかった / dismissed）。端末単位・同期なし */
const REMINDER_SUGGESTION_KEY = '@pivot_log_reminder_suggestion';
const SUGGESTED_HOUR = 21;
const SUGGESTED_MINUTE = 0;

interface UseReminderSuggestionParams {
  /** ホームが見えていて、記録日数の読み込みが済んでいる */
  enabled: boolean;
  totalDays: number;
}

export const useReminderSuggestion = ({ enabled, totalDays }: UseReminderSuggestionParams) => {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const shownLoggedRef = useRef(false);

  useEffect(() => {
    if (!enabled || totalDays < 1) return;
    let cancelled = false;
    (async () => {
      try {
        const answered = await AsyncStorage.getItem(REMINDER_SUGGESTION_KEY);
        if (answered) return;
        const settings = await loadReminderSettings();
        if (cancelled || settings.enabled) return;
        setVisible(true);
        if (!shownLoggedRef.current) {
          shownLoggedRef.current = true;
          logAnalyticsEvent('reminder_suggestion_shown');
        }
      } catch (error) {
        console.warn('[useReminderSuggestion] 表示判定に失敗:', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, totalDays]);

  const markAnswered = useCallback(async (value: 'accepted' | 'declined' | 'dismissed') => {
    setVisible(false);
    try {
      await AsyncStorage.setItem(REMINDER_SUGGESTION_KEY, value);
    } catch (error) {
      console.warn('[useReminderSuggestion] 回答の保存に失敗:', error);
    }
  }, []);

  const accept = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    let granted = false;
    try {
      granted = await enableReminder(SUGGESTED_HOUR, SUGGESTED_MINUTE);
    } catch (error) {
      console.error('[useReminderSuggestion] リマインダーの設定に失敗:', error);
    }
    setBusy(false);
    logAnalyticsEvent('reminder_suggestion_answered', { action: 'accept', granted: granted ? 1 : 0 });
    await markAnswered(granted ? 'accepted' : 'declined');
    if (!granted) {
      Alert.alert(
        t('suggestOff'),
        t('suggestOffBody'),
        [
          { text: t('close'), style: 'cancel' },
          { text: t('reminderOpen'), onPress: () => { void Linking.openSettings(); } },
        ]
      );
    }
  }, [busy, markAnswered]);

  const dismiss = useCallback(async () => {
    logAnalyticsEvent('reminder_suggestion_answered', { action: 'dismiss', granted: 0 });
    await markAnswered('dismissed');
  }, [markAnswered]);

  return { visible, busy, accept, dismiss };
};
