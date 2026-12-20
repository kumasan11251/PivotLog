const LEGAL_URLS_JA = {
  PRIVACY: 'https://pivotlog.app/privacy',
  TERMS: 'https://pivotlog.app/terms',
  TOKUSHOHO: 'https://pivotlog.app/tokushoho',
} as const;

/** 表示言語に合う法務ページ。特定商取引法の表示は日本語だけ */
export const getLegalUrls = (english: boolean) => english ? {
  PRIVACY: 'https://pivotlog.app/en/privacy',
  TERMS: 'https://pivotlog.app/en/terms',
  TOKUSHOHO: LEGAL_URLS_JA.TOKUSHOHO,
} : LEGAL_URLS_JA;
