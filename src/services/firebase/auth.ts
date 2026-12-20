import { ja } from '../../i18n/messages';
/**
 * Firebase Authentication サービス
 * ユーザー認証関連の機能を提供
 */
import {
  AppleAuthProvider,
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  linkWithCredential,
  onAuthStateChanged as firebaseOnAuthStateChanged,
  sendPasswordResetEmail as firebaseSendPasswordResetEmail,
  signInAnonymously as firebaseSignInAnonymously,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
} from '@react-native-firebase/auth';
import type { NativeFirebaseAuthError, User as FirebaseUser } from '@react-native-firebase/auth';
import {
  GoogleSignin,
  statusCodes,
} from '@react-native-google-signin/google-signin';
import { Platform } from 'react-native';

// Apple認証はiOSのみでインポート
// eslint-disable-next-line @typescript-eslint/no-require-imports
const appleAuth = Platform.OS === 'ios' ? require('@invertase/react-native-apple-authentication').appleAuth : null;

export type User = FirebaseUser;

// 認証プロバイダーの種類
export type AuthProvider = 'password' | 'google.com' | 'apple.com' | 'anonymous';

/**
 * 現在のユーザーの連携済みプロバイダーを取得
 */
export const getLinkedProviders = (): AuthProvider[] => {
  const currentUser = getAuth().currentUser;
  if (!currentUser) {
    return [];
  }
  return currentUser.providerData.map(provider => provider.providerId as AuthProvider);
};

/**
 * 指定したプロバイダーで連携済みかどうかを確認
 */
export const isLinkedWithProvider = (providerId: AuthProvider): boolean => {
  const providers = getLinkedProviders();
  return providers.includes(providerId);
};

/**
 * 匿名ユーザーかどうかを確認
 */
export const isAnonymousUser = (): boolean => {
  const currentUser = getAuth().currentUser;
  return currentUser?.isAnonymous ?? false;
};

// Google Sign-In の設定
GoogleSignin.configure({
  webClientId: '882479887406-fu7bih5n3ddlppr1du8qqecrcf0dstnf.apps.googleusercontent.com',
  iosClientId: '882479887406-e4u4v0e8e63lepdlgcc5oqa0jcc7sh7v.apps.googleusercontent.com',
  offlineAccess: true,
});

/**
 * 現在のユーザーを取得
 */
export const getCurrentUser = (): User | null => {
  return getAuth().currentUser;
};

/**
 * メールアドレスとパスワードでユーザー登録
 */
export const signUpWithEmail = async (
  email: string,
  password: string
): Promise<User> => {
  try {
    const userCredential = await createUserWithEmailAndPassword(
      getAuth(),
      email,
      password
    );
    return userCredential.user;
  } catch (error) {
    console.error('ユーザー登録エラー:', error);
    throw error;
  }
};

/**
 * メールアドレスとパスワードでログイン
 */
export const signInWithEmail = async (
  email: string,
  password: string
): Promise<User> => {
  try {
    const userCredential = await signInWithEmailAndPassword(
      getAuth(),
      email,
      password
    );
    return userCredential.user;
  } catch (error) {
    console.error('ログインエラー:', error);
    throw error;
  }
};

/**
 * 匿名ログイン（アカウント作成なしで使い始められる）
 */
export const signInAnonymously = async (): Promise<User> => {
  try {
    const userCredential = await firebaseSignInAnonymously(getAuth());
    return userCredential.user;
  } catch (error) {
    console.error('匿名ログインエラー:', error);
    throw error;
  }
};

/**
 * ログアウト
 */
export const signOut = async (): Promise<void> => {
  try {
    await firebaseSignOut(getAuth());
  } catch (error) {
    console.error('ログアウトエラー:', error);
    throw error;
  }
};

/**
 * パスワードリセットメールを送信
 */
export const sendPasswordResetEmail = async (email: string): Promise<void> => {
  try {
    await firebaseSendPasswordResetEmail(getAuth(), email);
  } catch (error) {
    console.error('パスワードリセットメール送信エラー:', error);
    throw error;
  }
};

/**
 * 認証状態の変更を監視
 * @param callback ユーザー状態が変わった時に呼ばれる関数
 * @returns 購読解除関数
 */
export const onAuthStateChanged = (
  callback: (user: User | null) => void
): (() => void) => {
  return firebaseOnAuthStateChanged(getAuth(), callback);
};

/**
 * 現在のアカウントにメール認証を追加（匿名・既存アカウント両対応）
 */
export const linkAccountWithEmail = async (
  email: string,
  password: string
): Promise<User> => {
  try {
    const credential = EmailAuthProvider.credential(email, password);
    const currentUser = getAuth().currentUser;

    if (!currentUser) {
      throw new Error('ログインしていません');
    }

    // 既にメール認証で連携済みの場合はエラー
    if (isLinkedWithProvider('password')) {
      throw new Error('既にメールアドレスで連携済みです');
    }

    const userCredential = await linkWithCredential(currentUser, credential);
    return userCredential.user;
  } catch (error) {
    console.error('メールアカウントリンクエラー:', error);
    throw error;
  }
};

/**
 * 匿名アカウントをメールアカウントにアップグレード（後方互換性のため残す）
 */
export const linkAnonymousAccountWithEmail = linkAccountWithEmail;

/**
 * Googleでサインイン
 */
export const signInWithGoogle = async (): Promise<User> => {
  try {
    // Google Play Servicesが利用可能か確認
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

    // 既存のサインインセッションをクリア
    try {
      await GoogleSignin.signOut();
    } catch {
      // サインアウトエラーは無視（サインインしていない場合など）
    }

    // Googleサインインフローを開始
    const signInResult = await GoogleSignin.signIn();

    // IDトークンを取得
    const idToken = signInResult.data?.idToken;
    if (!idToken) {
      throw new Error('Google認証に失敗しました（IDトークンが取得できません）');
    }

    // Firebase認証情報を作成
    const googleCredential = GoogleAuthProvider.credential(idToken);

    // Firebaseでサインイン
    const userCredential = await signInWithCredential(getAuth(), googleCredential);
    return userCredential.user;
  } catch (error) {
    console.error('Googleサインインエラー:', error);
    throw error;
  }
};

/**
 * 現在のアカウントにGoogle認証を追加（匿名・既存アカウント両対応）
 */
export const linkAccountWithGoogle = async (): Promise<User> => {
  try {
    // 既にGoogle認証で連携済みの場合はエラー
    if (isLinkedWithProvider('google.com')) {
      throw new Error('既にGoogleアカウントで連携済みです');
    }

    // Google Play Servicesが利用可能か確認
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

    // 既存のサインインセッションをクリア
    try {
      await GoogleSignin.signOut();
    } catch {
      // サインアウトエラーは無視（サインインしていない場合など）
    }

    // Googleサインインフローを開始
    const signInResult = await GoogleSignin.signIn();

    // IDトークンを取得
    const idToken = signInResult.data?.idToken;
    if (!idToken) {
      throw new Error('Google認証に失敗しました（IDトークンが取得できません）');
    }

    // Firebase認証情報を作成
    const googleCredential = GoogleAuthProvider.credential(idToken);

    const currentUser = getAuth().currentUser;
    if (!currentUser) {
      throw new Error('ログインしていません');
    }

    // 現在のアカウントにGoogleアカウントをリンク
    const userCredential = await linkWithCredential(currentUser, googleCredential);
    return userCredential.user;
  } catch (error) {
    console.error('Googleアカウントリンクエラー:', error);
    throw error;
  }
};

/**
 * 匿名アカウントをGoogleアカウントにアップグレード（後方互換性のため残す）
 */
export const linkAnonymousAccountWithGoogle = linkAccountWithGoogle;

/**
 * Apple でサインイン（iOS のみ）
 */
export const signInWithApple = async (): Promise<User> => {
  if (Platform.OS !== 'ios' || !appleAuth) {
    throw new Error('AppleサインインはiOSのみ対応しています');
  }

  try {
    // Appleサインインリクエストを実行
    const appleAuthRequestResponse = await appleAuth.performRequest({
      requestedOperation: appleAuth.Operation.LOGIN,
      requestedScopes: [appleAuth.Scope.EMAIL, appleAuth.Scope.FULL_NAME],
    });

    // 認証状態を確認
    const credentialState = await appleAuth.getCredentialStateForUser(
      appleAuthRequestResponse.user
    );

    if (credentialState !== appleAuth.State.AUTHORIZED) {
      throw new Error('Apple認証が承認されませんでした');
    }

    const { identityToken, nonce } = appleAuthRequestResponse;
    if (!identityToken) {
      throw new Error('Apple認証に失敗しました（IDトークンが取得できません）');
    }

    // Firebase認証情報を作成
    const appleCredential = AppleAuthProvider.credential(
      identityToken,
      nonce
    );

    // Firebaseでサインイン
    const userCredential = await signInWithCredential(getAuth(), appleCredential);
    return userCredential.user;
  } catch (error) {
    console.error('Appleサインインエラー:', error);
    throw error;
  }
};

/**
 * 匿名アカウントをAppleアカウントにアップグレード（iOS のみ）
 */
export const linkAnonymousAccountWithApple = async (): Promise<User> => {
  if (Platform.OS !== 'ios' || !appleAuth) {
    throw new Error('AppleサインインはiOSのみ対応しています');
  }

  try {
    // Appleサインインリクエストを実行
    const appleAuthRequestResponse = await appleAuth.performRequest({
      requestedOperation: appleAuth.Operation.LOGIN,
      requestedScopes: [appleAuth.Scope.EMAIL, appleAuth.Scope.FULL_NAME],
    });

    // 認証状態を確認
    const credentialState = await appleAuth.getCredentialStateForUser(
      appleAuthRequestResponse.user
    );

    if (credentialState !== appleAuth.State.AUTHORIZED) {
      throw new Error('Apple認証が承認されませんでした');
    }

    const { identityToken, nonce } = appleAuthRequestResponse;
    if (!identityToken) {
      throw new Error('Apple認証に失敗しました（IDトークンが取得できません）');
    }

    // Firebase認証情報を作成
    const appleCredential = AppleAuthProvider.credential(
      identityToken,
      nonce
    );

    const currentUser = getAuth().currentUser;
    if (!currentUser) {
      throw new Error('ログインしていません');
    }

    // 匿名アカウントとAppleアカウントをリンク
    const userCredential = await linkWithCredential(currentUser, appleCredential);
    return userCredential.user;
  } catch (error) {
    console.error('Appleアカウントリンクエラー:', error);
    throw error;
  }
};

/**
 * アカウントを削除
 */
export const deleteAccount = async (): Promise<void> => {
  try {
    const currentUser = getAuth().currentUser;

    if (!currentUser) {
      throw new Error('ログインしていません');
    }

    await deleteUser(currentUser);
  } catch (error) {
    console.error('アカウント削除エラー:', error);
    throw error;
  }
};

/**
 * Firebaseエラーメッセージを日本語に変換
 */
export const getErrorMessage = (error: unknown, t: (key: keyof typeof ja) => string = key => ja[key]): string => {
  if (error instanceof Error) {
    const errorCode = (error as NativeFirebaseAuthError).code;
    const errorMessage = error.message;

    // Google Sign-In エラー
    if (errorMessage?.includes('SIGN_IN_CANCELLED') || errorCode === String(statusCodes.SIGN_IN_CANCELLED)) {
      return t('authCancel');
    }
    if (errorMessage?.includes('IN_PROGRESS') || errorCode === String(statusCodes.IN_PROGRESS)) {
      return t('authProgress');
    }
    if (errorMessage?.includes('PLAY_SERVICES_NOT_AVAILABLE') || errorCode === String(statusCodes.PLAY_SERVICES_NOT_AVAILABLE)) {
      return t('authPlay');
    }

    // Apple Sign-In エラー
    if (errorMessage?.includes('1001') || errorMessage?.includes('canceled')) {
      return t('authCancel');
    }

    switch (errorCode) {
      // ユーザー登録関連
      case 'auth/email-already-in-use':
        return t('authTaken');
      case 'auth/invalid-email':
        return t('authInvalidEmail');
      case 'auth/operation-not-allowed':
        return t('authDenied');
      case 'auth/weak-password':
        return t('authWeak');

      // ログイン関連
      case 'auth/user-disabled':
        return t('authDisabled');
      case 'auth/user-not-found':
        return t('authMissing');
      case 'auth/wrong-password':
        return t('authPassword');
      case 'auth/invalid-credential':
        return t('authCredentials');

      // レート制限・ネットワーク関連
      case 'auth/too-many-requests':
        return t('authLimit');
      case 'auth/network-request-failed':
        return t('authOffline');

      // 匿名認証関連
      case 'auth/admin-restricted-operation':
        return t('authRestricted');

      // メール認証関連
      case 'auth/expired-action-code':
        return t('authExpired');
      case 'auth/invalid-action-code':
        return t('authInvalid');

      // アカウント関連
      case 'auth/requires-recent-login':
        return t('authRecent');
      case 'auth/credential-already-in-use':
        return t('authInUse');
      case 'auth/email-change-needs-verification':
        return t('authVerify');

      // セッション関連
      case 'auth/user-token-expired':
        return t('authSession');
      case 'auth/invalid-user-token':
        return t('authToken');

      // その他
      case 'auth/internal-error':
        return t('authServer');
      case 'auth/invalid-api-key':
        return t('authConfig');
      case 'auth/app-not-authorized':
        return t('authUnauthorized');
      case 'auth/keychain-error':
        return t('authKeychain');
      case 'auth/missing-email':
        return t('authNeedEmail');
      case 'auth/missing-password':
        return t('authNeedPassword');

      default:
        console.warn('未対応のFirebaseエラーコード:', errorCode);
        return t('authError');
    }
  }
  return t('authUnexpected');
};

/** 非同期処理の開始時と、送信・保存の直前で同じログイン先かを確かめる。 */
export const accountGuard = () => {
  const uid = getCurrentUser()?.uid;
  return () => {
    if (!uid || getCurrentUser()?.uid !== uid) throw new Error('ログイン状態が変わりました。もう一度お試しください。');
  };
};
