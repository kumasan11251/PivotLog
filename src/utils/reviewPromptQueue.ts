/**
 * 「体験の直後」に成立したレビュー依頼トリガーを、ホームに戻るまで預かる小さなキュー。
 *
 * Apple / Google はどちらも「ボタン操作の応答としてではなく、価値を体験したあとの
 * 画面遷移の区切りで依頼する」ことを推奨している。AIの気づきや週間ふりかえりは
 * 別画面で受け取るので、そこで直接ダイアログを出さず、ホームへ戻ったタイミングで
 * useReviewRequest（30日間隔・年3回などのガード込み）に渡す。
 *
 * 端末再起動をまたいで持ち越す必要はないのでメモリ上だけで管理する。
 * 同時に複数たまった場合は最後のものだけを残す（どれも「今日の体験」なので区別しない）。
 */

import type { ReviewPromptTrigger } from './reviewPrompt';

let pendingTrigger: ReviewPromptTrigger | null = null;

/** トリガーを預ける（既に預かっている分は置き換える） */
export const queueReviewPromptTrigger = (trigger: ReviewPromptTrigger): void => {
  pendingTrigger = trigger;
};

/** 預かっているトリガーを取り出す（取り出したら空になる） */
export const takePendingReviewPromptTrigger = (): ReviewPromptTrigger | null => {
  const trigger = pendingTrigger;
  pendingTrigger = null;
  return trigger;
};

/** 預かっているトリガーを覗く（取り出さない） */
export const peekPendingReviewPromptTrigger = (): ReviewPromptTrigger | null => pendingTrigger;

/** テスト・デバッグ用：キューを空にする */
export const clearPendingReviewPromptTrigger = (): void => {
  pendingTrigger = null;
};
