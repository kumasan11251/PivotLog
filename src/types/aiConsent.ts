/**
 * AI機能の同意状態を管理する型定義
 */

/** 同意状態 */
export interface AIConsentStatus {
  /** 同意済みかどうか */
  hasConsented: boolean;
  /** 同意日時（ISO 8601） */
  consentedAt?: string;
  /** 同意したプライバシーポリシーのバージョン */
  version: number;
}

/**
 * 現在の同意バージョン（プライバシーポリシー更新時にインクリメント）
 * - 2: AIの送信先を Google Gemini から Anthropic Claude に変更し、習慣・週の目標も送ることを明記（2026-12）。同意済みの人にも同意し直してもらう
 * - 3: 叶えたいことと一歩の履歴を使った AI 提案を追加
 */
export const CURRENT_CONSENT_VERSION = 3;
