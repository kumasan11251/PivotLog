/**
 * 通知サービス
 * expo-notificationsを使用したローカル通知の管理
 */

import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ReminderSettings, NotificationMessage } from '../../types/reminder';
import { DEFAULT_REMINDER_SETTINGS } from '../../types/reminder';
import { generationLanguage } from '../../i18n';
import { EN_DAILY, visibleQuote, DAILY_REMINDER_MESSAGES, getMessageByDate, getScheduledReminderMessage } from './messages';
import { logAnalyticsEvent } from '../firebase';

const REMINDER_SETTINGS_KEY = '@pivot_log_reminder_settings';
const DAILY_REMINDER_IDENTIFIER = 'daily-reminder';
const DAILY_REMINDER_BACKUP_PREFIX = 'pivot_log_reminder_backup_';
const BACKUP_DAYS = 7;

// Serialize language switches, diary saves and changes to reminder settings. An earlier
// failure must not prevent a later change from applying.
let pending: Promise<void> = Promise.resolve();
function serializeReminder<T>(work: () => Promise<T>): Promise<T> {
  const result = pending.then(work);
  pending = result.then(() => undefined, () => undefined);
  return result;
}

type DailyReminderTrigger = {
  type: Notifications.SchedulableTriggerInputTypes.DAILY;
  hour: number;
  minute: number;
};

type DateReminderTrigger = {
  type: Notifications.SchedulableTriggerInputTypes.DATE;
  date: Date | number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isDailyReminderTrigger = (
  trigger: Notifications.NotificationTrigger | null
): trigger is DailyReminderTrigger => {
  if (!isRecord(trigger)) return false;
  const candidate = trigger as Record<string, unknown>;

  return (
    candidate.type === Notifications.SchedulableTriggerInputTypes.DAILY &&
    typeof candidate.hour === 'number' &&
    typeof candidate.minute === 'number'
  );
};

const isDateReminderTrigger = (
  trigger: Notifications.NotificationTrigger | null
): trigger is DateReminderTrigger => {
  if (!isRecord(trigger)) return false;
  const candidate = trigger as Record<string, unknown>;

  return (
    candidate.type === Notifications.SchedulableTriggerInputTypes.DATE &&
    (candidate.date instanceof Date || typeof candidate.date === 'number')
  );
};

// 通知のデフォルト設定
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

/**
 * 通知権限をリクエスト
 */
export const requestNotificationPermissions = async (): Promise<boolean> => {
  if (!Device.isDevice) {
    console.log('通知はシミュレーターでは動作しません');
    return false;
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    console.log('通知の権限が許可されませんでした');
    return false;
  }

  // Android用のチャンネル設定
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: generationLanguage() === 'en' ? 'Reminders' : 'リマインダー',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#8B9D83',
    });
  }

  return true;
};

/**
 * 通知権限の状態を確認
 */
export const checkNotificationPermissions = async (): Promise<boolean> => {
  const { status } = await Notifications.getPermissionsAsync();
  return status === 'granted';
};

/**
 * リマインダー設定を保存
 */
export const saveReminderSettings = async (settings: ReminderSettings): Promise<void> => {
  try {
    await AsyncStorage.setItem(REMINDER_SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    console.error('リマインダー設定の保存に失敗:', error);
    throw error;
  }
};

/**
 * リマインダー設定を読み込み
 */
export const loadReminderSettings = async (): Promise<ReminderSettings> => {
  try {
    const json = await AsyncStorage.getItem(REMINDER_SETTINGS_KEY);
    if (json) {
      // 既存ユーザーのストレージには後から追加したキー（quoteTomorrow等）が無いため、
      // デフォルト値とマージして返す（マイグレーション）
      return { ...DEFAULT_REMINDER_SETTINGS, ...(JSON.parse(json) as Partial<ReminderSettings>) };
    }
    return DEFAULT_REMINDER_SETTINGS;
  } catch (error) {
    console.error('リマインダー設定の読み込みに失敗:', error);
    return DEFAULT_REMINDER_SETTINGS;
  }
};

/**
 * 毎日のリマインダー通知をスケジュール
 */
const scheduleDaily = async (
  hour: number,
  minute: number,
  message?: NotificationMessage
): Promise<string | null> => {
  try {
    const language = generationLanguage();
    const notificationMessage = message || getMessageByDate(language === 'en' ? EN_DAILY : DAILY_REMINDER_MESSAGES);

    const identifier = await Notifications.scheduleNotificationAsync({
      content: {
        title: notificationMessage.title,
        body: notificationMessage.body,
        data: { type: 'daily_reminder', personalized: 0, language },
        badge: 1,
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour,
        minute,
      },
      identifier: DAILY_REMINDER_IDENTIFIER,
    });

    logAnalyticsEvent('reminder_scheduled', { personalized: 0 });
    console.log(`リマインダーをスケジュール: ${hour}:${minute.toString().padStart(2, '0')}`);
    return identifier;
  } catch (error) {
    console.error('リマインダーのスケジュールに失敗:', error);
    return null;
  }
};

/**
 * 毎日のリマインダーをキャンセル
 */
const cancelDaily = async (): Promise<void> => {
  try {
    await Notifications.cancelScheduledNotificationAsync(DAILY_REMINDER_IDENTIFIER);
    // バックアップ DATE trigger も全てキャンセル
    for (let i = 2; i <= BACKUP_DAYS; i++) {
      await Notifications.cancelScheduledNotificationAsync(
        `${DAILY_REMINDER_BACKUP_PREFIX}${i}`
      );
    }
    console.log('リマインダーをキャンセルしました');
  } catch (error) {
    // 既存の通知がない場合はエラーを無視
    console.log('キャンセルする通知がありませんでした');
  }
};

/**
 * すべてのスケジュール済み通知をキャンセル
 */
export const cancelAllScheduledNotifications = () =>
  serializeReminder(() => Notifications.cancelAllScheduledNotificationsAsync());

export const cancelDailyReminder = () => serializeReminder(cancelDaily);
export const scheduleDailyReminder = (hour: number, minute: number, message?: NotificationMessage) =>
  serializeReminder(async () => {
    await cancelDaily();
    return scheduleDaily(hour, minute, message);
  });

/**
 * スケジュール済みの通知を取得
 */
export const getScheduledNotifications = async (): Promise<Notifications.NotificationRequest[]> => {
  return await Notifications.getAllScheduledNotificationsAsync();
};

/**
 * リマインダーを有効化
 */
export const enableReminder = async (hour: number, minute: number): Promise<boolean> => {
  const hasPermission = await requestNotificationPermissions();
  if (!hasPermission) {
    return false;
  }

  const currentSettings = await loadReminderSettings();
  const settings: ReminderSettings = {
    ...currentSettings,
    enabled: true,
    hour,
    minute,
  };

  await saveReminderSettings(settings);
  await scheduleDailyReminder(hour, minute);
  return true;
};

/**
 * リマインダーを無効化
 */
export const disableReminder = async (): Promise<void> => {
  const settings = await loadReminderSettings();
  settings.enabled = false;
  await saveReminderSettings(settings);
  await cancelDailyReminder();
};

/**
 * リマインダー設定を更新してスケジュールし直す
 */
export const updateReminderSchedule = async (settings: ReminderSettings): Promise<void> => {
  await saveReminderSettings(settings);

  if (settings.enabled) {
    const hasPermission = await checkNotificationPermissions();
    if (hasPermission) {
      await scheduleDailyReminder(settings.hour, settings.minute);
    }
  } else {
    await cancelDailyReminder();
  }
};

/**
 * アプリ起動時にリマインダーを再スケジュール
 * （アプリ再インストール後などに必要）
 */
export const initializeReminder = () => serializeReminder(async () => {
  const settings = await loadReminderSettings();
  if (!settings.enabled || !await checkNotificationPermissions()) return;
  const language = generationLanguage();
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const identifiers = [DAILY_REMINDER_IDENTIFIER, ...Array.from({ length: BACKUP_DAYS - 1 },
    (_, i) => `${DAILY_REMINDER_BACKUP_PREFIX}${i + 2}`)];
  const ours = scheduled.filter(n => identifiers.includes(n.identifier));
  const first = ours.find(n => n.identifier === DAILY_REMINDER_IDENTIFIER);
  const { hour, minute } = settings;
  if (!ours.length) {
    await scheduleDaily(hour, minute);
    return;
  }

  // 翌日分が鳴ったあとで予備だけが残っている → 毎日くり返す通知に戻す。
  // 予備のままだと7日目で通知が途切れる。先に予約し、できたときだけ予備を消す
  if (!first) {
    if (await scheduleDaily(hour, minute)) {
      for (const backup of ours) await Notifications.cancelScheduledNotificationAsync(backup.identifier);
    }
    return;
  }

  // A repeating daily trigger has no weekend flag.
  const repeating = first.content.data?.weekend === undefined &&
    !isDateReminderTrigger(first.trigger) && ours.length === 1;
  if (repeating) {
    const trigger = first.trigger;
    const timeChanged = isDailyReminderTrigger(trigger) &&
      (trigger.hour !== hour || trigger.minute !== minute);
    if (timeChanged || (first.content.data?.language ?? 'ja') !== language) {
      await scheduleDaily(hour, minute);
    }
    return;
  }

  for (const item of ours) {
    const offset = identifiers.indexOf(item.identifier) + 1;
    const data = item.content.data ?? {};
    const trigger = item.trigger;
    const fireAt = typeof data.fireAt === 'number' ? data.fireAt
      : isDateReminderTrigger(trigger) ? trigger.date
      : isRecord(trigger) && 'value' in trigger && typeof trigger.value === 'number' ? trigger.value : null;
    // Older iOS interval triggers have no absolute date. The original day-one
    // reminder, if pending, is due today or tomorrow at the configured time.
    const target = fireAt == null ? new Date() : new Date(fireAt);
    if (fireAt == null) {
      target.setHours(hour, minute, 0, 0);
      const next = target.getTime() > Date.now() ? 0 : 1;
      const earliest = Math.min(...ours.map(n => identifiers.indexOf(n.identifier) + 1));
      target.setDate(target.getDate() + next + offset - earliest);
    }
    if (!Number.isFinite(target.getTime()) || target.getTime() <= Date.now()) continue;
    const timeChanged = target.getHours() !== hour || target.getMinutes() !== minute;
    if (!timeChanged && (data.language ?? 'ja') === language && (settings.quoteTomorrow || !data.personalized)) continue;
    target.setHours(hour, minute, 0, 0);
    if (target.getTime() <= Date.now()) continue;
    const quote = settings.quoteTomorrow && data.personalized ? visibleQuote(item.content.body) : undefined;
    const streak = typeof data.streakDays === 'number' ? data.streakDays : 0;
    await scheduleOneTime(offset, target, language, quote, streak);
  }
});

async function scheduleOneTime(offset: number, target: Date, language: 'ja' | 'en', tomorrowText?: string, streakDays = 0) {
  const { message, personalized, weekend } = getScheduledReminderMessage(offset, target, {
    english: language === 'en', tomorrowText, streakDays,
  });
  // Reuse the same OS identifier. A failed replacement leaves the previous request
  // available for a retry, without marking the entire batch as translated.
  await Notifications.scheduleNotificationAsync({
    content: {
      ...message,
      data: { type: 'daily_reminder', personalized: personalized ? 1 : 0, weekend: weekend ? 1 : 0,
        language, fireAt: target.getTime(), streakDays: offset === 1 ? streakDays : 0 },
      badge: 1,
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: target },
    identifier: offset === 1 ? DAILY_REMINDER_IDENTIFIER : `${DAILY_REMINDER_BACKUP_PREFIX}${offset}`,
  });
  return personalized;
}

export interface RescheduleOptions {
  /** 保存した日記の「明日、大切にしたいこと」。翌日分の通知本文への引用に使う */
  tomorrowText?: string;
  /**
   * 保存時点の連続記録日数（保存した日を含む）の遅延取得。
   * 引用が使えない場合のみ呼ばれる。storageへの依存を呼び出し側に寄せるための関数渡し
   */
  getStreakDays?: () => Promise<number>;
}

/**
 * 当日のリマインダーをキャンセルし、翌日〜7日後の DATE trigger で再スケジュール
 * 日記を書いた後に呼び出す
 *
 * 保存時刻に関わらず常に 7日分の DATE trigger に統一する
 * （時刻後の保存を DAILY に戻すと、翌日分の DATE と重なって二重通知になるため）。
 * 文言は日別に出し分ける: 1日目=引用または実streak値、2〜7日目=復帰文言
 */
export const cancelTodayReminderAndReschedule = (
  options: RescheduleOptions = {}
): Promise<void> => serializeReminder(async () => {
  try {
    const settings = await loadReminderSettings();
    if (!settings.enabled) return;

    const hasPermission = await checkNotificationPermissions();
    if (!hasPermission) return;

    await cancelDaily();

    // 引用が使えない場合のみ streak を算出する（保存のたびの全件読み込みを避ける）
    const tomorrowText = settings.quoteTomorrow ? options.tomorrowText?.trim() : undefined;
    let streakDays = 0;
    if (!tomorrowText && options.getStreakDays) {
      try {
        streakDays = await options.getStreakDays();
      } catch (streakError) {
        console.error('streak算出に失敗（汎用文言で続行）:', streakError);
      }
    }

    // DATE trigger は1回限りのため、アプリを開かない期間をカバーするために
    // 翌日〜7日後の DATE trigger を個別にスケジュールする
    const language = generationLanguage();
    let hasPersonalized = false;
    for (let i = 1; i <= BACKUP_DAYS; i++) {
      const targetDate = new Date();
      targetDate.setDate(targetDate.getDate() + i);
      targetDate.setHours(settings.hour, settings.minute, 0, 0);

      if (await scheduleOneTime(i, targetDate, language, tomorrowText, streakDays)) hasPersonalized = true;
    }

    logAnalyticsEvent('reminder_scheduled', { personalized: hasPersonalized ? 1 : 0 });
    console.log(`翌日〜${BACKUP_DAYS}日後の DATE trigger でリマインダーをスケジュール`);
  } catch (error) {
    console.error('リマインダーの再スケジュールに失敗:', error);
  }
});

/**
 * アプリバッジ数を設定
 */
export const setBadgeCount = async (count: number): Promise<void> => {
  try {
    await Notifications.setBadgeCountAsync(count);
  } catch (error) {
    console.error('バッジ設定に失敗:', error);
  }
};

/**
 * アプリバッジをクリア
 */
export const clearBadge = async (): Promise<void> => {
  await setBadgeCount(0);
};
