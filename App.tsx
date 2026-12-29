import { useLanguageReady, useCopy } from './src/i18n';
import React, { useState, useEffect, useRef } from 'react';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View, ActivityIndicator, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer, DefaultTheme, DarkTheme, getStateFromPath as defaultGetStateFromPath, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import InitialSetupScreen from './src/screens/InitialSetupScreen';
import OnboardingScreen from './src/screens/OnboardingScreen';
import MainTabScreen from './src/screens/MainTabScreen';
import DiaryEntryScreen from './src/screens/DiaryEntryScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import EditBirthdayScreen from './src/screens/EditBirthdayScreen';
import EditLifespanScreen from './src/screens/EditLifespanScreen';
import LinkAccountScreen from './src/screens/LinkAccountScreen';
import AuthScreen from './src/screens/AuthScreen';
import WidgetSettingsScreen from './src/screens/WidgetSettingsScreen';
import ReminderSettingsScreen from './src/screens/ReminderSettingsScreen';
import WeeklyInsightScreen from './src/screens/WeeklyInsightScreen';
import MonthlyInsightScreen from './src/screens/MonthlyInsightScreen';
import PaywallScreen from './src/screens/PaywallScreen';
import LifeNoteListScreen from './src/screens/LifeNoteListScreen';
import { initializeReminder, clearBadge } from './src/services/notification';
import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import { ThemeProvider, useTheme } from './src/contexts/ThemeContext';
import { WeeklyInsightProvider } from './src/contexts/WeeklyInsightContext';
import { MonthlyInsightProvider } from './src/contexts/MonthlyInsightContext';
import { SubscriptionProvider } from './src/contexts/SubscriptionContext';
import { AIReflectionProvider } from './src/contexts/AIReflectionContext';
import { loadUserSettings, migrateDataToFirestore, hasLocalData, isMigrationComplete, isOnboardingComplete } from './src/utils/storage';
import { OfflineBanner } from './src/components/common/OfflineBanner';
import UpdateModal from './src/components/common/UpdateModal';
import { useUpdateCheck } from './src/hooks/useUpdateCheck';
import { getEffectiveToday } from './src/utils/dateUtils';
import { logAnalyticsEvent, logScreenView } from './src/services/firebase';
import { initCrashlytics } from './src/services/firebase/crashlytics';
import { useWidgetAppStateSync, useWidgetInsightSync } from './src/hooks/useWidgetSync';
import { syncWidgetData } from './src/utils/widgetStorage';
import { useFonts, NotoSansJP_400Regular, NotoSansJP_700Bold } from '@expo-google-fonts/noto-sans-jp';
import { colors, fonts, getColors } from './src/theme';
import type { RootStackParamList } from './src/types/navigation';

// クラッシュ・エラーの記録を最初に始める（起動中のエラーも拾うため）
initCrashlytics();

// フォント読み込み完了までネイティブスプラッシュを表示し続ける
SplashScreen.preventAutoHideAsync();

const Stack = createNativeStackNavigator<RootStackParamList>();

// ナビゲーションref（通知タップ時のナビゲーション用）
const navigationRef = createNavigationContainerRef<RootStackParamList>();

// ディープリンク設定
const linkingConfig = {
  screens: {
    Home: 'home',
    DiaryEntry: 'diary/:initialDate',
  },
};

const linking = {
  prefixes: ['pivotlog://'],
  config: linkingConfig,
  getStateFromPath: (path: string, options: Parameters<typeof defaultGetStateFromPath>[1]) => {
    // Expo development client のURLを除外
    if (path.includes('expo-development-client')) {
      return undefined;
    }
    const state = defaultGetStateFromPath(path, options);
    // DiaryEntryへのディープリンク時、Homeをスタック下部に挿入
    if (state?.routes?.length === 1 && state.routes[0].name === 'DiaryEntry') {
      return {
        ...state,
        routes: [{ name: 'Home' as const }, ...state.routes],
        index: 1,
      };
    }
    return state;
  },
};

// メインナビゲーション（認証済みユーザー用）
function MainNavigator() {
  const { t, english } = useCopy();
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isMigrating, setIsMigrating] = useState<boolean>(false);
  const [isSetupComplete, setIsSetupComplete] = useState<boolean>(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(false);
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);

  // ウィジェット同期: 初期化・移行完了 + 設定完了後にだけ走らせる
  const widgetSyncReady = !isLoading && !isMigrating && isSetupComplete;
  const syncedWidgetLanguage = useRef<boolean | null>(null);
  useWidgetAppStateSync(widgetSyncReady);
  useWidgetInsightSync(widgetSyncReady);

  useEffect(() => {
    if (!widgetSyncReady || syncedWidgetLanguage.current === english) return;
    syncedWidgetLanguage.current = null;
    let cancelled = false;
    const retryDelays = [0, 1000, 3000];
    const timers: ReturnType<typeof setTimeout>[] = [];

    const run = (index: number) => {
      const timer = setTimeout(async () => {
        if (cancelled || syncedWidgetLanguage.current === english) return;
        try {
          const success = await syncWidgetData();
          if (cancelled) return;
          if (success) {
            syncedWidgetLanguage.current = english;
          } else if (index + 1 < retryDelays.length) {
            run(index + 1);
          }
        } catch (error) {
          console.error('[MainNavigator] cold start widget sync failed:', error);
          if (index + 1 < retryDelays.length) {
            run(index + 1);
          }
        }
      }, retryDelays[index]);
      timers.push(timer);
    };

    run(0);

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [widgetSyncReady, english]);

  useEffect(() => {
    const initializeApp = async () => {
      // どこか一つの初期化が失敗しても AuthScreen/MainNavigator までは必ず到達できるよう、
      // 各ステップを個別の try/catch で包む（180c641 と同じ防御方針）
      try {
        // 1. オンボーディング完了状態
        try {
          const onboardingDone = await isOnboardingComplete();
          if (!onboardingDone) {
            setShowOnboarding(true);
          }
        } catch (onboardingError) {
          console.error('[Init] オンボーディング状態の取得に失敗:', onboardingError);
          // 失敗時はデフォルト（false = オンボーディング未完了扱い）で続行
          setShowOnboarding(true);
        }

        // 2. ローカルデータ移行判定と実行
        try {
          const hasLocal = await hasLocalData();
          const migrationDone = await isMigrationComplete();

          if (hasLocal && !migrationDone) {
            setIsMigrating(true);
            try {
              const result = await migrateDataToFirestore();
              console.log('移行結果:', result);
            } catch (migrationError) {
              console.error('[Init] データ移行に失敗:', migrationError);
            } finally {
              setIsMigrating(false);
            }
          }
        } catch (migrationCheckError) {
          console.error('[Init] 移行チェックに失敗:', migrationCheckError);
          setIsMigrating(false);
        }

        // 3. 設定読み込み（Firestoreから）
        try {
          const settings = await loadUserSettings();
          setIsSetupComplete(settings !== null);
        } catch (settingsError) {
          console.error('[Init] 設定読み込みに失敗:', settingsError);
          setIsSetupComplete(false);
        }

        // 4. 起動時バッジクリア
        try {
          await clearBadge();
        } catch (badgeError) {
          console.warn('[Init] バッジクリアに失敗:', badgeError);
        }
      } catch (error) {
        console.error('[Init] 初期化全体エラー:', error);
        setIsSetupComplete(false);
        setIsMigrating(false);
      } finally {
        setIsLoading(false);
      }
    };

    initializeApp();
  }, []);

  useEffect(() => {
    if (isLoading || isMigrating) return;
    void initializeReminder().catch(error => console.warn('[Init] Reminder scheduling failed', error));
  }, [english, isLoading, isMigrating]);

  if (isLoading || isMigrating) {
    return (
      <View style={[styles.container, { backgroundColor: themeColors.background }]}>
        <ActivityIndicator size="large" color={themeColors.primary} />
        {isMigrating && (
          <Text style={[styles.migratingText, { color: themeColors.text.secondary }]}>{t('syncApp')}</Text>
        )}
      </View>
    );
  }

  // ルーティングの決定: 設定完了 → Home、オンボーディング未完了 → Onboarding、それ以外 → InitialSetup
  const initialRouteName = isSetupComplete ? 'Home' : showOnboarding ? 'Onboarding' : 'InitialSetup';

  return (
    <View style={[styles.navigatorWrapper, { backgroundColor: themeColors.background }]}>
      <Stack.Navigator
        initialRouteName={initialRouteName}
        screenOptions={{
          headerShown: false,
          gestureEnabled: true,
          animation: 'slide_from_right',
          // 遷移アニメーション中に下地の白が見えないよう、画面背景をテーマ色で塗る
          contentStyle: { backgroundColor: themeColors.background },
        }}
      >
        <Stack.Screen name="Onboarding" component={OnboardingScreen} />
        <Stack.Screen name="InitialSetup" component={InitialSetupScreen} />
        <Stack.Screen name="Home" component={MainTabScreen} />
        <Stack.Screen
          name="DiaryEntry"
          component={DiaryEntryScreen}
          options={{ gestureEnabled: false }}
        />
        <Stack.Screen name="Settings" component={SettingsScreen} />
        <Stack.Screen name="EditBirthday" component={EditBirthdayScreen} />
        <Stack.Screen name="EditLifespan" component={EditLifespanScreen} />
        <Stack.Screen name="LinkAccount" component={LinkAccountScreen} />
        <Stack.Screen name="WidgetSettings" component={WidgetSettingsScreen} />
        <Stack.Screen name="ReminderSettings" component={ReminderSettingsScreen} />
        {/* 週次・月次ふりかえりは「読み返すページ」なので、設定画面などと同じ右からのpush遷移に統一。
            シート型モーダルは「下に引いて閉じる」操作が週カレンダーの横スワイプと競合していた */}
        <Stack.Screen name="WeeklyInsight" component={WeeklyInsightScreen} />
        <Stack.Screen name="MonthlyInsight" component={MonthlyInsightScreen} />
        <Stack.Screen name="LifeNoteList" component={LifeNoteListScreen} />
        <Stack.Screen
          name="Paywall"
          component={PaywallScreen}
          options={{
            presentation: 'modal',
            animation: 'slide_from_bottom',
          }}
        />
      </Stack.Navigator>
      <OfflineBanner />
    </View>
  );
}

// ルートナビゲーション（認証状態に応じて切り替え）
function RootNavigator() {
  const { isAuthenticated, isLoading, showAuthScreen } = useAuth();
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);

  if (isLoading) {
    // 認証処理中
    return (
      <View style={[styles.container, { backgroundColor: themeColors.background }]}>
        <ActivityIndicator size="large" color={themeColors.primary} />
      </View>
    );
  }

  // ログアウト後は認証画面を表示
  if (showAuthScreen || !isAuthenticated) {
    return <AuthScreen />;
  }

  return <MainNavigator />;
}

// StatusBarをテーマに応じて切り替えるコンポーネント
function ThemedStatusBar() {
  const { isDark } = useTheme();
  return <StatusBar style={isDark ? 'light' : 'dark'} />;
}

// NavigationContainerにテーマ背景色を適用するラッパー
// theme未指定だとDefaultTheme（白背景）が下地になり、ダークモードの画面遷移時に白が見える
function ThemedNavigationContainer({ children }: { children: React.ReactNode }) {
  const { isDark } = useTheme();
  const themeColors = getColors(isDark);
  const baseTheme = isDark ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background: themeColors.background,
      card: themeColors.background,
    },
  };

  // アナリティクスの画面ビュー計測用（直前の画面名を保持し、変化時のみ送信）
  const currentRouteNameRef = React.useRef<string | undefined>(undefined);

  return (
    <NavigationContainer
      ref={navigationRef}
      linking={linking}
      theme={navigationTheme}
      onReady={() => {
        const routeName = navigationRef.getCurrentRoute()?.name;
        currentRouteNameRef.current = routeName;
        if (routeName) logScreenView(routeName);
      }}
      onStateChange={() => {
        const routeName = navigationRef.getCurrentRoute()?.name;
        if (routeName && routeName !== currentRouteNameRef.current) {
          currentRouteNameRef.current = routeName;
          logScreenView(routeName);
        }
      }}
    >
      {children}
    </NavigationContainer>
  );
}

// アップデート促進モーダルのホスト
// ナビゲーションツリー外（NavigationContainer の兄弟）に置くことで、
// 認証前の AuthScreen 含む全画面に被せる。ThemeContext のみに依存する
function UpdateModalHost() {
  const { english } = useCopy();
  const { result, dismissOptional } = useUpdateCheck();

  if (!result) {
    return null;
  }

  return (
    <UpdateModal
      visible
      mode={result.status}
      latestVersion={result.latestVersion}
      storeUrl={result.storeUrl}
      message={english ? result.messageEn : result.message}
      onLater={dismissOptional}
    />
  );
}

// 生成中の状態と日付別の結果を別のユーザーに引き継がない。
function AccountNavigation() {
  const { user } = useAuth();
  return (
    <AIReflectionProvider key={user?.uid ?? 'signed-out'}>
      <WeeklyInsightProvider>
        <MonthlyInsightProvider>
          <ThemedNavigationContainer>
            <RootNavigator />
          </ThemedNavigationContainer>
        </MonthlyInsightProvider>
      </WeeklyInsightProvider>
    </AIReflectionProvider>
  );
}

export default function App() {
  const languageReady = useLanguageReady();
  const [fontsLoaded] = useFonts({
    NotoSansJP_400Regular,
    NotoSansJP_700Bold,
  });

  // 通知レスポンスリスナーのref
  const notificationResponseListener = useRef<Notifications.Subscription | null>(null);
  // 処理済みの通知タップ（リスナーと getLastNotificationResponseAsync が同じタップに両方発火するケースの二重計測ガード）
  const handledNotificationTapsRef = useRef<Set<string>>(new Set());

  // 通知タップ時のハンドリング
  useEffect(() => {
    const handleNotificationResponse = (response: Notifications.NotificationResponse) => {
      const { notification } = response;
      const data = notification.request.content.data;

      // リマインダー通知以外は対象外
      if (data?.type !== 'daily_reminder') return;

      // identifier は日々再利用されるため、配信時刻と組み合わせてデデュープする
      const dedupeKey = `${notification.request.identifier}:${notification.date}`;
      if (handledNotificationTapsRef.current.has(dedupeKey)) return;
      handledNotificationTapsRef.current.add(dedupeKey);

      console.log('通知がタップされました:', data);
      logAnalyticsEvent('notification_opened', {
        type: String(data.type),
        personalized: data.personalized === 1 ? 1 : 0,
      });

      // バッジをクリア
      clearBadge();

      // 日曜の週末版はホームに着地させ、「週末のふりかえり」カードから始めてもらう
      const isWeekendReview = data.weekend === 1;
      if (isWeekendReview) {
        logAnalyticsEvent('weekend_review_step_tapped', { step: 'diary', from: 'notification' });
      }

      // コールドスタート時はナビゲーションの準備完了までリトライして遷移する
      const navigateToToday = async (attempt: number) => {
        if (!navigationRef.isReady() || !navigationRef.getCurrentRoute()) {
          if (attempt < 50) {
            setTimeout(() => { void navigateToToday(attempt + 1); }, 200);
          }
          return;
        }
        let dayStartHour = 0;
        try {
          const settings = await loadUserSettings();
          dayStartHour = settings?.dayStartHour ?? 0;
        } catch {
          // 設定読み込み失敗時はデフォルト値（dayStartHour=0）を使用
        }
        if (isWeekendReview) {
          navigationRef.navigate('Home', { initialTab: 'home' });
          return;
        }
        const effectiveToday = getEffectiveToday(dayStartHour);
        navigationRef.navigate('DiaryEntry', { initialDate: effectiveToday });
      };
      setTimeout(() => { void navigateToToday(0); }, 100);
    };

    // フォアグラウンド／バックグラウンド起動中の通知タップ
    notificationResponseListener.current = Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);

    // コールドスタート: アプリ完全終了状態から通知タップで起動したケースを拾う
    try {
      const lastResponse = Notifications.getLastNotificationResponse();
      if (lastResponse) {
        handleNotificationResponse(lastResponse);
        // 次回以降の再取得（履歴からの再起動等）で同じレスポンスを再処理しないようクリア
        Notifications.clearLastNotificationResponse();
      }
    } catch (error) {
      console.warn('起動時の通知レスポンス取得に失敗:', error);
    }

    return () => {
      if (notificationResponseListener.current) {
        notificationResponseListener.current.remove();
      }
    };
  }, []);

  // フォント読み込み完了でスプラッシュを閉じる
  useEffect(() => {
    if (fontsLoaded && languageReady) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, languageReady]);

  if (!fontsLoaded || !languageReady) {
    // スプラッシュ表示中のため何も描画しない
    return null;
  }

  return (
    // 人生ノートTOPの長押しドラッグ（react-native-sortables）が gesture-handler を使うため、いちばん外側に置く
    <GestureHandlerRootView style={styles.gestureRoot}>
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <SubscriptionProvider>
            <AccountNavigation />
          </SubscriptionProvider>
        </AuthProvider>
        <UpdateModalHost />
        <ThemedStatusBar />
      </ThemeProvider>
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  gestureRoot: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  migratingText: {
    marginTop: 16,
    fontSize: 14,
    color: colors.text.secondary,
    fontFamily: fonts.family.regular,
  },
  navigatorWrapper: {
    flex: 1,
  },
});
