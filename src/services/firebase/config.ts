/**
 * Firebase設定ファイル
 * @react-native-firebase/app は app.config.js のプラグイン設定で自動的に初期化されます
 */
import { getApps } from '@react-native-firebase/app';
import { getFirestore } from '@react-native-firebase/firestore';

// Firebaseが初期化されているか確認
export const isFirebaseInitialized = (): boolean => {
  return getApps().length > 0;
};

// Firestore インスタンス
export const db = getFirestore();

// Firestoreのコレクション名
export const COLLECTIONS = {
  USERS: 'users',
  SETTINGS: 'settings',
  DIARIES: 'diaries',
  WEEKLY_INSIGHTS: 'weeklyInsights',
  MONTHLY_INSIGHTS: 'monthlyInsights',
  HABITS: 'habits',
  WEEKLY_GOALS: 'weeklyGoals',
  NOTES: 'notes',
  USAGE: 'usage',
  SUBSCRIPTION: 'subscription',
  APP_CONFIG: 'appConfig',
} as const;
