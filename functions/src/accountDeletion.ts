/**
 * アカウントの削除（deleteMyAccount）
 *
 * - Firestore の users/{uid} を下のサブコレクションごと消し、Storage の users/{uid}/ 以下（日記の写真）も消してから、Auth のユーザーを消す
 * - サーバーで消すので、ログインから時間がたっていても（auth/requires-recent-login にならず）、匿名ログインの人でも消せる
 * - 先にデータを消し、Auth の削除に失敗しても、もう一度呼べば続きから消せる（どちらも何度呼んでも同じ結果）
 * - Apple / Google / RevenueCat 側の購入履歴は消せない（アカウント削除ページに記載）
 */
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import { initializeApp, getApps } from 'firebase-admin/app';

if (getApps().length === 0) {
  initializeApp();
}

export const deleteMyAccount = onCall(
  {
    region: 'asia-northeast1',
    memory: '256MiB',
    timeoutSeconds: 120,
    // 新しく作る 2nd Gen の関数は Cloud Run の呼び出し権限が付かないことがあるので明示する（認証は request.auth で確かめる）
    invoker: 'public',
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', '認証が必要です。ログインしてから再度お試しください。');
    }
    const uid = request.auth.uid;
    const db = getFirestore();

    try {
      // サブコレクション（日記・習慣・人生ノート・利用回数など）も含めて丸ごと消す。今後サブコレクションが増えても漏れない
      await db.recursiveDelete(db.collection('users').doc(uid));
    } catch (error) {
      console.error(`[deleteMyAccount] Firestore の削除に失敗 uid=${uid}`, error);
      throw new HttpsError('internal', 'データの削除に失敗しました。時間をおいて、もう一度お試しください。');
    }

    try {
      // 日記の「今日の1枚」（users/{uid}/diaryPhotos/）。今後 users/{uid}/ の下に置くものが増えても漏れない
      await getStorage().bucket().deleteFiles({ prefix: `users/${uid}/` });
    } catch (error) {
      // バケットがまだ無い（Storage を使い始める前）なら、消すものも無い
      if ((error as { code?: number }).code !== 404) {
        console.error(`[deleteMyAccount] Storage の削除に失敗 uid=${uid}`, error);
        throw new HttpsError('internal', 'データの削除に失敗しました。時間をおいて、もう一度お試しください。');
      }
    }
    try {
      await getAuth().deleteUser(uid);
    } catch (error) {
      // すでに消えている（2回目の呼び出しなど）なら成功として扱う
      if ((error as { code?: string }).code !== 'auth/user-not-found') {
        console.error(`[deleteMyAccount] Auth の削除に失敗 uid=${uid}`, error);
        throw new HttpsError('internal', 'アカウントの削除に失敗しました。時間をおいて、もう一度お試しください。');
      }
    }

    console.log(`[deleteMyAccount] 削除しました uid=${uid}`);
    return { deleted: true };
  }
);
