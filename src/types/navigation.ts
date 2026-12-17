import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { NoteKind } from './note';

// メインタブ（ホーム画面内のクライアントサイドタブ）の種類
export type MainTabType = 'home' | 'diaryList' | 'habit' | 'notes';

// ルートナビゲーションのパラメータ定義
export type RootStackParamList = {
  Splash: undefined;
  Onboarding: undefined;
  InitialSetup: undefined;
  Home:
    | {
        initialTab?: MainTabType;
        /** 習慣タブで選択する日（YYYY-MM-DD）。週末のふりかえりから「来週の目標」などへ直接飛ぶときに使う。受け取ったら消費して消す */
        habitDate?: string;
        /** 習慣タブの「今週、やりとげたいこと」を開いた状態にする（habitDate と一緒に使う） */
        expandWeeklyGoals?: boolean;
      }
    | undefined;
  DiaryEntry: { initialDate?: string };
  Settings: undefined;
  EditBirthday: undefined;
  EditLifespan: undefined;
  LinkAccount: undefined;
  WidgetSettings: undefined;
  ReminderSettings: undefined;
  WeeklyInsight: { weekKey?: string } | undefined;
  MonthlyInsight: { monthKey?: string } | undefined;
  /** 人生ノートの1冊の中身（TOPでノートを選んだとき） */
  LifeNoteList: { kind: NoteKind };
  Paywall: {
    source?:
      | 'limit_reached'
      | 'regenerate'
      | 'weekly_insight'
      | 'monthly_insight'
      | 'weekly_insight_teaser'
      | 'monthly_insight_teaser'
      | 'settings'
      | 'welcome_offer'
      | 'notes_limit'
      | 'wish_limit'
      | 'diary_photo'
      | 'note_cover'
      | 'insight_perspective';
  } | undefined;
};

// 各画面のナビゲーションプロップの型定義
export type SplashScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Splash'>;
export type OnboardingScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Onboarding'>;
export type InitialSetupScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'InitialSetup'>;
export type HomeScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Home'>;
export type DiaryEntryScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'DiaryEntry'>;
export type SettingsScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Settings'>;
export type EditBirthdayScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'EditBirthday'>;
export type EditLifespanScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'EditLifespan'>;
export type LinkAccountScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'LinkAccount'>;
export type WidgetSettingsScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'WidgetSettings'>;
export type ReminderSettingsScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'ReminderSettings'>;
export type WeeklyInsightScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'WeeklyInsight'>;
export type MonthlyInsightScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'MonthlyInsight'>;
export type PaywallScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'Paywall'>;
export type LifeNoteListScreenNavigationProp = NativeStackNavigationProp<RootStackParamList, 'LifeNoteList'>;
