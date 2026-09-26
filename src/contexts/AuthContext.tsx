/**
 * 認証コンテキスト
 * アプリ全体で認証状態を共有するためのContext
 * 初回起動時は自動で匿名ログインしてオンボーディングへ直行する（登録フォームで離脱させない）。
 * ログアウト後・この端末で一度ログインしたことがある場合は認証画面を表示
 */
import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { onAuthStateChanged, signInAnonymously, User, signOut as firebaseSignOut, logAnalyticsEvent } from '../services/firebase';
import { syncWidgetSettingsFromCloud } from '../utils/widgetStorage';
import { logoutRevenueCat } from '../services/revenueCat';

/** この端末で一度でもログイン状態になったか（端末単位・同期なし）。無ければ初回起動とみなす */
const HAS_SIGNED_IN_KEY = '@pivot_log_has_signed_in';

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /** ログイン画面を表示すべきかどうか（ログアウト後・既存アカウントでログインするとき） */
  showAuthScreen: boolean;
  /** ログアウト経由で認証画面に戻ったかどうか */
  isReturningUser: boolean;
  /** 匿名ユーザーが「すでにアカウントをお持ちの方」から開いた認証画面か（閉じて戻れる） */
  canDismissAuthScreen: boolean;
  /** ログアウト処理（AuthContextが状態を管理） */
  logout: () => Promise<void>;
  /** 匿名ログインで始める */
  startAnonymously: () => Promise<void>;
  /** 既存アカウントでログインするための認証画面を開く（オンボーディングから） */
  openSignIn: () => void;
  /** openSignIn で開いた認証画面を閉じる */
  closeSignIn: () => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  isLoading: true,
  isAuthenticated: false,
  showAuthScreen: false,
  isReturningUser: false,
  canDismissAuthScreen: false,
  logout: async () => {},
  startAnonymously: async () => {},
  openSignIn: () => {},
  closeSignIn: () => {},
});

interface AuthProviderProps {
  children: React.ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showAuthScreen, setShowAuthScreen] = useState(false);
  const [isReturningUser, setIsReturningUser] = useState(false);
  const [canDismissAuthScreen, setCanDismissAuthScreen] = useState(false);
  // signOut 直後の onAuthStateChanged(null) で自動匿名ログインしないためのガード
  const isLoggingOutRef = useRef(false);
  // 自動匿名ログインは起動ごとに1回だけ試す（失敗時は認証画面へ）
  const autoSignInAttemptedRef = useRef(false);

  useEffect(() => {
    // 認証状態の変更を監視
    const unsubscribe = onAuthStateChanged(async (firebaseUser) => {
      if (firebaseUser) {
        // 既にログイン済み
        setUser(firebaseUser);
        setShowAuthScreen(false);
        setCanDismissAuthScreen(false);
        setIsLoading(false);
        isLoggingOutRef.current = false;
        AsyncStorage.setItem(HAS_SIGNED_IN_KEY, 'true').catch(() => {});

        // ウィジェット設定をクラウドから同期
        syncWidgetSettingsFromCloud().catch((error) => {
          console.error('[AuthContext] ウィジェット設定の同期エラー:', error);
        });
        return;
      }

      setUser(null);

      // 初回起動（この端末で一度もログインしていない）なら、登録フォームを見せずに匿名で始める
      if (!isLoggingOutRef.current && !autoSignInAttemptedRef.current) {
        autoSignInAttemptedRef.current = true;
        let hasSignedInBefore = true;
        try {
          // 印が入る前（1.0.7以前）にログアウトした人は、ユーザー別キャッシュ（@pivot_log_cache_{uid}_*）の有無で見分ける
          const keys = await AsyncStorage.getAllKeys();
          hasSignedInBefore = keys.includes(HAS_SIGNED_IN_KEY)
            || keys.some((key) => key.startsWith('@pivot_log_cache_'));
        } catch {
          // 読めないときは従来どおり認証画面を出す
        }
        if (!hasSignedInBefore) {
          try {
            await signInAnonymously();
            logAnalyticsEvent('sign_up', { method: 'anonymous_auto' });
            // onAuthStateChanged が呼ばれて状態が更新される
            return;
          } catch (error) {
            console.error('[AuthContext] 自動匿名ログインに失敗:', error);
          }
        }
      }

      // 未ログインの場合は認証画面を表示
      setShowAuthScreen(true);
      setIsLoading(false);
    });

    // クリーンアップ
    return unsubscribe;
  }, []);

  // ログアウト処理
  const logout = useCallback(async () => {
    try {
      // RevenueCatリセットは失敗してもログアウトをブロックしない
      try {
        await logoutRevenueCat();
      } catch (rcError) {
        console.error('RevenueCat logout failed:', rcError);
      }
      isLoggingOutRef.current = true;
      // Firebaseからログアウト
      await firebaseSignOut();
      // 状態を更新（onAuthStateChangedでも更新されるが、即座に反映するため）
      setUser(null);
      setIsReturningUser(true);
      setCanDismissAuthScreen(false);
      setShowAuthScreen(true);
    } catch (error) {
      isLoggingOutRef.current = false;
      console.error('ログアウトエラー:', error);
      throw error;
    }
  }, []);

  // 匿名ログインで始める
  const startAnonymously = useCallback(async () => {
    try {
      await signInAnonymously();
      // onAuthStateChangedが呼ばれて状態が更新される
    } catch (error) {
      console.error('匿名ログインエラー:', error);
      throw error;
    }
  }, []);

  // 既存アカウントでログインする（自動匿名ログイン中のユーザーが、機種変更などで戻ってきたとき）
  const openSignIn = useCallback(() => {
    setCanDismissAuthScreen(true);
    setShowAuthScreen(true);
  }, []);

  const closeSignIn = useCallback(() => {
    setCanDismissAuthScreen(false);
    setShowAuthScreen(false);
  }, []);

  const value: AuthContextType = {
    user,
    isLoading,
    isAuthenticated: user !== null,
    showAuthScreen,
    isReturningUser,
    canDismissAuthScreen,
    logout,
    startAnonymously,
    openSignIn,
    closeSignIn,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

/**
 * 認証状態を取得するカスタムフック
 */
export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
