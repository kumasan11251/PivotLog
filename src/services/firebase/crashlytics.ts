/**
 * Firebase Crashlytics サービス
 *
 * - ネイティブのクラッシュと、JS の未処理エラー（落ちるもの・未処理の Promise）は
 *   ライブラリが自動で送る（設定は firebase.json の react-native）。開発ビルドでは送らない
 * - アプリが落ちない失敗（保存・AI・同期など）は、本番だけ console.error を見張って
 *   「落ちないエラー」として送る。各所の console.error('[場所] ...', error) をそのまま使う
 *
 * 方針:
 * - console.error の引数には本文や API 応答が混ざるため、手動報告は既知の例外種別と
 *   バンドル内の位置だけに限定する。元のメッセージ・ログ・ファイルパスは送らない
 * - 圏外など、利用者の環境で普通に起きる失敗は送らない（数が多く、不具合と見分けにくい）
 * - 計測の失敗がアプリの動作に影響しないよう、ここで起きたエラーは握りつぶす
 */
import { getCrashlytics, recordError } from '@react-native-firebase/crashlytics';

// 圏外・一時的な混雑など、不具合ではない失敗のコード（Firebase の error.code）
const IGNORED_ERROR_CODES = new Set([
  'unavailable',
  'deadline-exceeded',
  'firestore/unavailable',
  'firestore/deadline-exceeded',
  'functions/unavailable',
  'functions/deadline-exceeded',
  'auth/network-request-failed',
  'storage/retry-limit-exceeded',
  'storage/canceled',
]);

const IGNORED_MESSAGE_PATTERNS = [
  /network request failed/i,
  /the internet connection appears to be offline/i,
  /client is offline/i,
];

const ERROR_NAMES = new Set(['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'FirebaseError']);

let installed = false;

/** 起動直後に1回だけ呼ぶ。読み込みで JS の未処理エラーの受け口が入り、本番では console.error も見張る */
export function initCrashlytics(): void {
  if (installed) return;
  installed = true;

  try {
    getCrashlytics();
  } catch {
    return;
  }

  if (__DEV__) return;

  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    originalConsoleError(...args);
    try {
      const error = args.find(arg => arg instanceof Error);
      if (error) recordNonFatalError(error);
    } catch {
      // 計測の失敗は無視する
    }
  };
}

export function recordNonFatalError(error: unknown): void {
  try {
    if (__DEV__ || !(error instanceof Error) || isIgnorableError(error)) return;
    const name = ERROR_NAMES.has(error.name) ? error.name : 'Error';
    const safe = new Error('Handled exception');
    safe.name = name;
    // Hermes のスタックから行・列だけを再構成する。取得できない場合は報告元のスタックを使う。
    const frames = (error.stack ?? '').split('\n').flatMap(line => {
      const match = line.match(/^\s*at .*(index\.android\.bundle|main\.jsbundle|index\.bundle):(\d+):(\d+)\)?$/);
      return match ? [`    at anonymous (${match[1]}:${match[2]}:${match[3]})`] : [];
    });
    if (frames.length) safe.stack = [safe.toString(), ...frames].join('\n');
    recordError(getCrashlytics(), safe, name);
  } catch {
    // 計測の失敗は無視する
  }
}

function isIgnorableError(error: Error): boolean {
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && IGNORED_ERROR_CODES.has(code)) return true;
  return IGNORED_MESSAGE_PATTERNS.some((pattern) => pattern.test(error.message));
}
