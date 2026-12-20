export type Language = 'ja' | 'en';
export type Preference = Language | 'system';
export const languageKey = '@pivot_log_language';
const legacyKeys = new Set([
  '@pivot_log_has_signed_in', '@pivot_log_settings', '@pivot_log_diaries',
  '@pivot_log_onboarding_complete',
]);

export function resolveLanguage(preference: Preference, tags: string[]): Language {
  if (preference !== 'system') return preference;
  for (const tag of tags) {
    const code = tag.toLowerCase().split(/[-_]/)[0];
    if (code === 'ja' || code === 'en') return code;
  }
  return 'en';
}

export function formatLocale(language: Language, region?: string | null) {
  return language + '-' + (region && /^[a-z]{2}$/i.test(region)
    ? region.toUpperCase() : language === 'ja' ? 'JP' : 'US');
}

interface Storage {
  getItem(key: string): Promise<string | null>;
  getAllKeys(): Promise<readonly string[]>;
  setItem(key: string, value: string): Promise<void>;
}

export async function readPreference(enabled: boolean, storage: Storage, onNewInstall?: () => void): Promise<Preference> {
  if (!enabled) return 'ja';
  try {
    const saved = await storage.getItem(languageKey);
    if (saved === 'ja' || saved === 'en' || saved === 'system') return saved;
    const keys = await storage.getAllKeys();
    const existing = keys.some(key => legacyKeys.has(key) || key.startsWith('@pivot_log_cache_'));
    const initial = existing ? 'ja' : 'system';
    await savePreference(storage, initial);
    if (!existing) onNewInstall?.();
    return initial;
  } catch {
    // A failed read is not evidence of a fresh install.
    return 'ja';
  }
}

export async function savePreference(storage: Storage, value: Preference) {
  try {
    await storage.setItem(languageKey, value);
  } catch {
    try {
      await storage.setItem(languageKey, value);
    } catch {
      console.warn('Language preference could not be saved');
    }
  }
}
