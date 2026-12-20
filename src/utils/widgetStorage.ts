import { generationLanguage } from '../i18n';
import { localizePerspective } from '../i18n/perspectives';
/**
 * ウィジェット用ストレージユーティリティ
 * React Native アプリからウィジェットデータを保存・読み込み
 * @bacons/apple-targets の ExtensionStorage を使用
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, NativeModules, Appearance } from 'react-native';
import type { WidgetData, WidgetSettings, CountdownMode, MessageSource, WidgetCountdownMode } from '../types/widget';
import { DEFAULT_WIDGET_SETTINGS } from '../types/widget';
import { loadUserSettings, loadThemeSettings, loadDiaryEntries, getDiaryByDate } from './storage';
import type { DiaryEntry } from './storage';
import { calculateLifeProgress, calculateCurrentAge, calculateTimeLeft } from './timeCalculations';
import { getCurrentUser } from '../services/firebase/auth';
import {
  saveWidgetSettingsToFirestore,
  loadWidgetSettingsFromFirestore,
} from '../services/firebase/firestore';
import { getTodayPerspectiveMessage, formatPerspectiveMessage } from './perspectiveHelpers';
import { resolveTodayInsight } from './insightPerspectiveStorage';
import { getInsightIcon } from './lifeNotes';
import { calculateStreakFromEntries, getStreakEmoji } from './streakCalculator';
import { getEffectiveToday, formatDateToString } from './dateUtils';
import { WEEKDAYS, DAILY_MESSAGES } from '../constants/home';

// @bacons/apple-targets モジュールを動的にインポート
let ExtensionStorage: {
  new (groupId: string): {
    set: (key: string, value: string | number | Record<string, string | number> | undefined) => void;
    get: (key: string) => string | null;
    remove: (key: string) => void;
  };
  reloadWidget: (name?: string) => void;
} | null = null;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const appleTargets = require('@bacons/apple-targets');
  ExtensionStorage = appleTargets.ExtensionStorage;
} catch {
  console.log('[widgetStorage] @bacons/apple-targets module not available');
}

// Android用のWidgetBridgeモジュール（React Native NativeModules経由）
let WidgetBridge: {
  setWidgetData: (json: string, packageName: string) => Promise<boolean>;
} | null = null;

if (Platform.OS === 'android' && NativeModules.WidgetBridge) {
  WidgetBridge = NativeModules.WidgetBridge;
  console.log('[widgetStorage] WidgetBridge module loaded successfully');
} else if (Platform.OS === 'android') {
  console.log('[widgetStorage] WidgetBridge module not available');
}

// App Group ID
const APP_GROUP_ID = 'group.com.kumasan11251.pivotlog.expowidgets';
// Android package name
const ANDROID_PACKAGE_NAME = 'com.kumasan11251.pivotlog';

const WIDGET_SETTINGS_KEY = '@pivot_log_widget_settings';

// 気づきを「視点」に出せるか（プレミアムか）。課金状態は React 側でしか分からないので useWidgetInsightSync が伝える。
// 分かるまでは出せるものとして扱う（設定をオンにできるのはプレミアムだけ。違っていれば分かった時点で書き直す）
let canShowInsight = true;

/** 気づきを出せるかを伝える。前と変わったら true を返す */
export const setWidgetInsightAllowed = (allowed: boolean): boolean => {
  const changed = canShowInsight !== allowed;
  canShowInsight = allowed;
  return changed;
};

// 最後に始めた同期の番号（先に始めた同期が後から古い内容で上書きしないように）
let latestSyncId = 0;

type StoredWidgetSettings = Partial<Omit<WidgetSettings, 'messageSource' | 'countdownMode'>> & {
  messageSource?: string;
  countdownMode?: string;
};

const resolveMessageSource = (source: string | undefined): MessageSource => {
  if (source === 'daily') {
    return 'perspective';
  }
  if (source === 'todayFocus' || source === 'perspective' || source === 'custom') {
    return source;
  }
  return DEFAULT_WIDGET_SETTINGS.messageSource;
};

const normalizeWidgetSettings = (settings: StoredWidgetSettings): WidgetSettings => ({
  ...DEFAULT_WIDGET_SETTINGS,
  ...settings,
  messageSource: resolveMessageSource(settings.messageSource),
  countdownMode: resolveCountdownMode(settings.countdownMode) as WidgetCountdownMode,
});

/**
 * ウィジェット設定を保存（ローカル + クラウド同期）
 */
export const saveWidgetSettings = async (settings: WidgetSettings): Promise<void> => {
  try {
    const normalizedSettings = normalizeWidgetSettings(settings);

    // ローカルストレージに保存
    await AsyncStorage.setItem(WIDGET_SETTINGS_KEY, JSON.stringify(normalizedSettings));

    // ログインしている場合はFirestoreにも同期
    const user = getCurrentUser();
    if (user) {
      try {
        await saveWidgetSettingsToFirestore({
          customText: normalizedSettings.customText,
          messageSource: normalizedSettings.messageSource,
          showStreak: normalizedSettings.showStreak,
          showDiaryStatus: normalizedSettings.showDiaryStatus,
          showDateHeader: normalizedSettings.showDateHeader,
          countdownMode: normalizedSettings.countdownMode,
        });
        console.log('[widgetStorage] ウィジェット設定をFirestoreに同期しました');
      } catch (firestoreError) {
        console.error('[widgetStorage] Firestore同期エラー:', firestoreError);
        // ローカル保存は成功しているので、エラーは投げない
      }
    }

    // ウィジェットデータも更新
    await syncWidgetData();
  } catch (error) {
    console.error('ウィジェット設定の保存に失敗:', error);
    throw error;
  }
};

/**
 * ウィジェット設定を読み込み（クラウドからローカルへの同期を含む）
 */
export const loadWidgetSettings = async (): Promise<WidgetSettings> => {
  try {
    const data = await AsyncStorage.getItem(WIDGET_SETTINGS_KEY);
    if (data) {
      const parsed = JSON.parse(data) as StoredWidgetSettings;
      return normalizeWidgetSettings(parsed);
    }
    return DEFAULT_WIDGET_SETTINGS;
  } catch (error) {
    console.error('ウィジェット設定の読み込みに失敗:', error);
    return DEFAULT_WIDGET_SETTINGS;
  }
};

/**
 * Firestoreからウィジェット設定を同期（ログイン時に呼び出す）
 */
export const syncWidgetSettingsFromCloud = async (): Promise<void> => {
  try {
    const user = getCurrentUser();
    if (!user) {
      console.log('[widgetStorage] ユーザーがログインしていないため同期をスキップ');
      return;
    }

    const cloudSettings = await loadWidgetSettingsFromFirestore();
    if (cloudSettings && cloudSettings.customText !== undefined) {
      const settings = normalizeWidgetSettings({
        customText: cloudSettings.customText,
        messageSource: cloudSettings.messageSource,
        showStreak: cloudSettings.showStreak ?? DEFAULT_WIDGET_SETTINGS.showStreak,
        showDiaryStatus: cloudSettings.showDiaryStatus ?? DEFAULT_WIDGET_SETTINGS.showDiaryStatus,
        showDateHeader: cloudSettings.showDateHeader ?? DEFAULT_WIDGET_SETTINGS.showDateHeader,
        countdownMode: cloudSettings.countdownMode,
      });
      await AsyncStorage.setItem(WIDGET_SETTINGS_KEY, JSON.stringify(settings));
      console.log('[widgetStorage] クラウドからウィジェット設定を同期しました');

      // ウィジェットデータも更新
      await syncWidgetData();
    }
  } catch (error) {
    console.error('[widgetStorage] クラウド同期エラー:', error);
  }
};

/**
 * 今日の日付ラベルを生成
 * @returns "2月4日(火)" 形式
 */
const generateTodayDateLabel = (date: string, english: boolean): string => {
  const today = new Date(date + 'T12:00:00');
  if (english) return today.toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });
  const month = today.getMonth() + 1;
  const day = today.getDate();
  const weekday = WEEKDAYS[today.getDay()];
  return `${month}月${day}日(${weekday})`;
};

/**
 * 日替わりメッセージを取得（日付ベースで決定論的に選択）
 */
const getTodayDailyMessage = (): string => {
  const today = new Date();
  const dayOfYear = Math.floor(
    (today.getTime() - new Date(today.getFullYear(), 0, 0).getTime()) / (1000 * 60 * 60 * 24)
  );
  const index = dayOfYear % DAILY_MESSAGES.length;
  return DAILY_MESSAGES[index];
};

/**
 * カウントダウンモードを解決
 * 既存ユーザーが 'syncWithHome' や 'seasons' を設定していた場合は 'detailed' にフォールバック
 */
const resolveCountdownMode = (widgetMode: string | undefined): CountdownMode => {
  // 既存ユーザーのフォールバック
  if (widgetMode === 'syncWithHome' || widgetMode === 'seasons') {
    return 'detailed';
  }
  if (
    widgetMode === 'detailed' ||
    widgetMode === 'daysOnly' ||
    widgetMode === 'weeksOnly' ||
    widgetMode === 'yearsOnly'
  ) {
    return widgetMode;
  }
  return DEFAULT_WIDGET_SETTINGS.countdownMode;
};

/**
 * ウィジェットデータを計算して生成
 */
export const generateWidgetData = async (): Promise<WidgetData | null> => {
  try {
    const userSettings = await loadUserSettings();
    if (!userSettings) {
      return null;
    }

    const widgetSettings = await loadWidgetSettings();
    const timeLeft = calculateTimeLeft(userSettings.birthday, userSettings.targetLifespan);
    const lifeProgress = calculateLifeProgress(userSettings.birthday, userSettings.targetLifespan);
    const currentAge = calculateCurrentAge(userSettings.birthday);

    // テーマ設定を取得
    const themeSettings = await loadThemeSettings();
    const themeMode = themeSettings?.themeMode ?? 'system';

    // colorScheme は後方互換性のため引き続き計算（古いウィジェットバージョン用）
    let colorScheme: 'light' | 'dark' = 'light';
    if (themeMode === 'dark') {
      colorScheme = 'dark';
    } else if (themeMode === 'light') {
      colorScheme = 'light';
    } else {
      // system モードの場合は現在のシステム設定を取得（フォールバック用）
      const systemColorScheme = Appearance.getColorScheme();
      colorScheme = systemColorScheme === 'dark' ? 'dark' : 'light';
    }

    // --- 拡張データの生成 ---

    // 日記・ストリーク情報（視点メッセージのフィルタリングに必要なため先に取得）
    let hasTodayEntry = false;
    let streakDays = 0;
    let totalDays = 0;
    let effectiveTodayDate = '';
    let allDiaries: DiaryEntry[] = [];
    let diaryListLoaded = false;
    const dayStartHourValue = userSettings.dayStartHour ?? 0;
    try {
      const todayString = getEffectiveToday(dayStartHourValue);
      effectiveTodayDate = todayString;
      const todayEntry = await getDiaryByDate(todayString);
      hasTodayEntry = todayEntry !== null;

      allDiaries = await loadDiaryEntries();
      diaryListLoaded = true;
      const streakResult = calculateStreakFromEntries(allDiaries, dayStartHourValue);
      streakDays = streakResult.streakDays;
      totalDays = streakResult.totalDays;
    } catch (diaryError) {
      console.error('[widgetStorage] 日記データ取得エラー:', diaryError);
    }

    // widget 側の 0:00 跨ぎ自動更新用: 直近30日の日記日付配列
    // 日記取得に成功した場合のみ recentDiaryDates を出力。失敗時は undefined のままにして
    // native 側の既存 hasTodayEntry / streakDays fallback を使わせる。
    const todayStrForRecent = effectiveTodayDate || getEffectiveToday(dayStartHourValue);
    const recentDiaryDates = diaryListLoaded
      ? (() => {
          const [ty, tm, td] = todayStrForRecent.split('-').map(Number);
          const threshold = new Date(ty, tm - 1, td);
          threshold.setDate(threshold.getDate() - 29);
          const thresholdStr = formatDateToString(threshold);
          return Array.from(new Set(allDiaries.map((d) => d.date)))
            .filter((date) => date >= thresholdStr && date <= todayStrForRecent)
            .sort()
            .reverse()
            .slice(0, 30);
        })()
      : undefined;

    const recentDiaryTomorrows = diaryListLoaded
      ? (() => {
          const [ty, tm, td] = todayStrForRecent.split('-').map(Number);
          const threshold = new Date(ty, tm - 1, td);
          threshold.setDate(threshold.getDate() - 29);
          const thresholdStr = formatDateToString(threshold);
          const seenDates = new Set<string>();

          return allDiaries
            .filter((diary) => diary.date >= thresholdStr && diary.date <= todayStrForRecent)
            .sort((a, b) => b.date.localeCompare(a.date))
            .reduce<Array<{ date: string; text: string }>>((items, diary) => {
              const text = diary.tomorrow.trim();
              if (seenDates.has(diary.date) || text.length === 0 || items.length >= 30) {
                return items;
              }
              seenDates.add(diary.date);
              items.push({ date: diary.date, text });
              return items;
            }, []);
        })()
      : undefined;

    // 視点メッセージ（ストリーク・日記記入状態を渡してフィルタリング）
    const birthdayMonth = userSettings.birthday
      ? parseInt(userSettings.birthday.split('-')[1], 10)
      : undefined;
    const perspectiveMessage = getTodayPerspectiveMessage(birthdayMonth, {
      streakDays,
      hasTodayEntry,
    });
    const language = generationLanguage();
    const english = language === 'en';
    const formattedPerspective = formatPerspectiveMessage(localizePerspective(perspectiveMessage, english), {
      remainingYears: timeLeft.totalYears,
      remainingDays: timeLeft.totalDays,
      remainingWeeks: timeLeft.totalWeeks,
      currentAge,
      progressPercent: lifeProgress,
      streakDays,
    });

    // 気づきを「今日の視点」に出しているときは、ホームと同じ気づきに差し替える（補足は省き、本人の言葉に場所を使う）
    let perspective = formattedPerspective;
    if (canShowInsight) {
      try {
        const insight = await resolveTodayInsight(todayStrForRecent);
        if (insight) {
          perspective = { emoji: getInsightIcon(insight), mainText: insight.body.trim().replace(/\s*\n\s*/g, '\n') };
        }
      } catch (insightError) {
        console.error('[widgetStorage] 気づきの取得エラー:', insightError);
      }
    }

    // 日替わりメッセージ
    const dailyMessage = english ? formattedPerspective.mainText : getTodayDailyMessage();

    // ストリーク絵文字
    const streakEmoji = getStreakEmoji(streakDays);

    // 日付ラベル
    const todayDateLabel = generateTodayDateLabel(todayStrForRecent, english);

    // カウントダウンモード解決
    const countdownMode = resolveCountdownMode(widgetSettings.countdownMode);
    const messageSource = resolveMessageSource(widgetSettings.messageSource);

    return {
      language,
      birthday: userSettings.birthday,
      targetLifespan: userSettings.targetLifespan,
      lifeProgress,
      remainingYears: timeLeft.totalYears,
      remainingDays: Math.floor(timeLeft.totalDays),
      currentAge,
      customText: widgetSettings.customText,
      showProgress: true,
      showRemainingTime: true,
      showCustomText: true,
      colorScheme,
      themeMode,
      lastUpdated: new Date().toISOString(),

      // 拡張フィールド
      perspectiveEmoji: perspective.emoji,
      perspectiveMainText: perspective.mainText,
      perspectiveSubtext: perspective.subtext ?? '',
      dailyMessage,
      messageSource,
      recentDiaryTomorrows,

      hasTodayEntry,
      streakDays,
      totalDays,
      streakEmoji,

      todayDateLabel,
      effectiveTodayDate,

      countdownMode,
      totalWeeks: Math.floor(timeLeft.totalWeeks),

      showStreak: widgetSettings.showStreak,
      showDiaryStatus: widgetSettings.showDiaryStatus,
      showDateHeader: widgetSettings.showDateHeader,

      // 0:00 跨ぎ自動更新用: widget 側で再計算するための入力
      recentDiaryDates,
      dayStartHour: dayStartHourValue,
    };
  } catch (error) {
    console.error('ウィジェットデータの生成に失敗:', error);
    return null;
  }
};

/**
 * ウィジェットデータをネイティブ側に同期
 * iOS: @bacons/apple-targets の ExtensionStorage を使用 (App Groups UserDefaults)
 * Android: WidgetBridge モジュールを使用 (SharedPreferences)
 */
export const syncWidgetData = async (): Promise<boolean> => {
  const syncId = ++latestSyncId;
  try {
    const widgetData = await generateWidgetData();
    // 待っている間に新しい同期が始まっていたら、そちらに任せる
    if (syncId !== latestSyncId) return true;
    if (!widgetData) {
      console.log('[widgetStorage] ウィジェットデータが生成できませんでした');
      return false;
    }

    const jsonData = JSON.stringify(widgetData);

    if (Platform.OS === 'ios') {
      // iOS: @bacons/apple-targets の ExtensionStorage を使用
      if (!ExtensionStorage) {
        console.log('[widgetStorage] @bacons/apple-targets モジュールが利用できません');
        console.log('[widgetStorage] 同期予定のデータ:', jsonData);
        return false;
      }

      const storage = new ExtensionStorage(APP_GROUP_ID);
      storage.set('widgetData', jsonData);

      // ウィジェットをリロード
      ExtensionStorage.reloadWidget();

      console.log('[widgetStorage] iOSウィジェットデータを同期しました');
      return true;
    } else if (Platform.OS === 'android') {
      // Android: WidgetBridge モジュールを使用
      if (!WidgetBridge) {
        console.log('[widgetStorage] WidgetBridge モジュールが利用できません');
        console.log('[widgetStorage] 同期予定のデータ:', jsonData);
        return false;
      }

      try {
        await WidgetBridge.setWidgetData(jsonData, ANDROID_PACKAGE_NAME);
        console.log('[widgetStorage] Androidウィジェットデータを同期しました');
        return true;
      } catch (androidError) {
        console.error('[widgetStorage] Android同期エラー:', androidError);
        return false;
      }
    }

    console.log('[widgetStorage] 未対応のプラットフォーム:', Platform.OS);
    return false;
  } catch (error) {
    console.error('[widgetStorage] ウィジェットデータの同期に失敗:', error);
    return false;
  }
};

/**
 * ウィジェットのデータを消す（アカウント削除時）。生年月日から計算した残り時間などがホーム画面に残らないようにする
 */
export const clearWidgetData = async (): Promise<void> => {
  try {
    if (Platform.OS === 'ios' && ExtensionStorage) {
      new ExtensionStorage(APP_GROUP_ID).remove('widgetData');
      ExtensionStorage.reloadWidget();
    } else if (Platform.OS === 'android' && WidgetBridge) {
      // 何も保存していないときと同じ空のデータで上書きして、ウィジェットを描き直す
      await WidgetBridge.setWidgetData('{}', ANDROID_PACKAGE_NAME);
    }
  } catch (error) {
    console.error('[widgetStorage] ウィジェットデータの削除に失敗:', error);
  }
};

/**
 * ウィジェットをリロード（更新通知）
 */
export const reloadWidgets = async (): Promise<void> => {
  try {
    if (Platform.OS === 'ios' && ExtensionStorage) {
      ExtensionStorage.reloadWidget();
      console.log('ウィジェットをリロードしました');
    } else {
      // syncWidgetData を呼ぶことでウィジェットが自動的に更新される
      await syncWidgetData();
    }
  } catch (error) {
    console.error('ウィジェットのリロードに失敗:', error);
  }
};

/**
 * プラットフォーム情報を取得
 */
export const getWidgetPlatformInfo = (): {
  platform: string;
  supportsWidgets: boolean;
  minOSVersion: string;
} => {
  if (Platform.OS === 'ios') {
    return {
      platform: 'ios',
      supportsWidgets: true,
      minOSVersion: '14.0', // WidgetKit requires iOS 14+
    };
  } else if (Platform.OS === 'android') {
    return {
      platform: 'android',
      supportsWidgets: true,
      minOSVersion: '5.0', // App Widgets supported since Android 5.0
    };
  }
  return {
    platform: Platform.OS,
    supportsWidgets: false,
    minOSVersion: 'N/A',
  };
};
