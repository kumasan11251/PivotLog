/**
 * 日記の「今日の1枚」（1日1枚の写真）
 *
 * 写真の本体は日記に入れず、参照だけを持つ（日記は全件を読み書きする作りのため）。
 * - 端末: documentDirectory/diary-photos/{id}.jpg と {id}_thumb.jpg
 * - クラウド: Firebase Storage users/{uid}/diaryPhotos/{id}.jpg（パスは uid と id から決まるので日記には持たない）
 *
 * 付けられるのはプレミアムだけ。解約したあとも、付けた写真は見る・外すができる（新しく付けられないだけ）。
 * 写真は AI に送らない。
 */
export interface DiaryPhoto {
  /** 写真のID。変えるたびに新しくする（キャッシュの取り違えを防ぐ） */
  id: string;
  width: number;
  height: number;
  /** ISO 8601 */
  updatedAt: string;
}

/** 保存する写真の長辺（px）と JPEG の品質 */
export const DIARY_PHOTO_MAX_EDGE = 1600;
export const DIARY_PHOTO_QUALITY = 0.7;
/** 一覧用の小さい版の長辺（px）。端末だけに置く */
export const DIARY_PHOTO_THUMB_EDGE = 240;
