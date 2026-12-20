// Never put raw provider messages or Firebase diagnostics into a reflection screen.
export function reflectionErrorCode(error: unknown): string {
  if (error instanceof Error && error.message === 'INSUFFICIENT_DATA') return 'INSUFFICIENT_DATA';
  const code = (error as { details?: { code?: unknown } } | null)?.details?.code;
  switch (code) {
    case 'MONTHLY_LIMIT_REACHED':
    case 'DAILY_LIMIT_REACHED':
    case 'REGENERATE_NOT_ALLOWED':
    case 'MODEL_SAFETY_BLOCKED':
      return code;
    default:
      return 'AI_GENERATION_FAILED';
  }
}
