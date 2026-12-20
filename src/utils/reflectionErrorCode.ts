// Never put raw provider messages or Firebase diagnostics into a reflection screen.
export function reflectionErrorCode(error: unknown): string {
  if (error instanceof Error && error.message === 'INSUFFICIENT_DATA') return 'INSUFFICIENT_DATA';
  const code = (error as { details?: { code?: unknown } } | null)?.details?.code;
  switch (code) {
    case 'MONTHLY_LIMIT_REACHED':
    case 'DAILY_LIMIT_REACHED':
    case 'REGENERATE_NOT_ALLOWED':
    case 'MODEL_SAFETY_BLOCKED':
    case 'AI_SERVICE_UNAVAILABLE':
      return code;
    default:
      return 'AI_GENERATION_FAILED';
  }
}

/** 週間・月間ふりかえりのエラー画面に出す説明（文言のキー） */
export function reflectionErrorMessageKey(code: string) {
  switch (code) {
    case 'MONTHLY_LIMIT_REACHED':
      return 'aiMonthLimit';
    case 'REGENERATE_NOT_ALLOWED':
      return 'aiRegenerate';
    case 'DAILY_LIMIT_REACHED':
      return 'aiDayLimit';
    case 'MODEL_SAFETY_BLOCKED':
      return 'aiSafety';
    // 課金停止など、通信を直しても回復しない失敗。通信環境のせいにしない
    case 'AI_SERVICE_UNAVAILABLE':
      return 'aiUnavailable';
    default:
      return 'noteNetwork';
  }
}
