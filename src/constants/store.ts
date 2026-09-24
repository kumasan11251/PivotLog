export const STORE_URLS = {
  IOS: 'itms-apps://apps.apple.com/jp/app/id6760384852',
  IOS_FALLBACK: 'https://apps.apple.com/jp/app/id6760384852',
  ANDROID: 'market://details?id=com.kumasan11251.pivotlog',
  ANDROID_FALLBACK: 'https://play.google.com/store/apps/details?id=com.kumasan11251.pivotlog',
} as const;

/**
 * ストアの評価・レビュー書き込みページ。
 * iOS は `action=write-review` で評価入力が開いた状態になる。
 * Android は Play に「レビューを書く」への直リンクがないため掲載ページを開く（評価欄は上部にある）。
 * 純正の In-App Review はボタンから呼ばない（表示保証がなく、何も起きないボタンになりうるため）
 */
export const STORE_REVIEW_URLS = {
  IOS: 'itms-apps://apps.apple.com/jp/app/id6760384852?action=write-review',
  IOS_FALLBACK: 'https://apps.apple.com/jp/app/id6760384852?action=write-review',
  ANDROID: 'market://details?id=com.kumasan11251.pivotlog',
  ANDROID_FALLBACK: 'https://play.google.com/store/apps/details?id=com.kumasan11251.pivotlog',
} as const;
