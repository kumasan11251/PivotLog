import type { PhotoFocus } from '../utils/photoFrame';

/**
 * 日記の「今日の1枚」（1日1枚の写真）
 *
 * 写真の本体は日記に入れず、参照だけを持つ（日記は全件を読み書きする作りのため）。
 * - 端末: documentDirectory/diary-photos/{id}.jpg と {id}_thumb.jpg
 * - クラウド: Firebase Storage users/{uid}/diaryPhotos/{id}.jpg（パスは uid と id から決まるので日記には持たない）
 *
 * 付けられるのはプレミアムだけ。解約したあとも、付けた写真は見る・外すができる（新しく付けられないだけ）。
 * 写真も、添えたひとことも AI に送らない。
 */
export interface DiaryPhoto {
  /** 写真のID。変えるたびに新しくする（キャッシュの取り違えを防ぐ） */
  id: string;
  width: number;
  height: number;
  /** ISO 8601 */
  updatedAt: string;
  /**
   * 写真に添えるひとこと（日記の写真だけ。叶えたいことの表紙には付けない）。
   * 消したときは項目を省かず '' にする（Firestore は merge 保存なので、省くと前の文が残る）
   */
  caption?: string;
  /**
   * 枠に切り取って見せるときの中心（叶えたいことの表紙だけ。日記の写真は全体を見せるので使わない）。
   * 無ければ真ん中。写真を変えたら真ん中に戻す
   */
  focus?: PhotoFocus;
}

/** ひとことの上限（字）。長い話は3つの問いに書いてもらう */
export const DIARY_PHOTO_CAPTION_MAX = 50;

/** 保存する写真の長辺（px）と JPEG の品質 */
export const DIARY_PHOTO_MAX_EDGE = 1600;
export const DIARY_PHOTO_QUALITY = 0.7;
/** 一覧用の小さい版の長辺（px）。端末だけに置く */
export const DIARY_PHOTO_THUMB_EDGE = 240;
