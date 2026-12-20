import { requireOptionalNativeModule } from 'expo';
import * as Updates from 'expo-updates';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Pressable, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createInstance } from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import { formatLocale, readPreference, resolveLanguage, savePreference, type Preference } from './language';
import { setAnalyticsLanguage } from '../services/firebase/analytics';
import { en, ja } from './messages';

const enabled = __DEV__ || Updates.channel === 'preview';
const i18n = createInstance();
void i18n.use(initReactI18next).init({
  lng: 'ja', fallbackLng: 'ja', initAsync: false, showSupportNotice: false, interpolation: { escapeValue: false },
  resources: { ja: { translation: ja }, en: { translation: en } },
});

function locales() {
  if (enabled) {
    // Metro reports a missing native module even inside try/catch on older clients.
    if (requireOptionalNativeModule('ExpoLocalization')) {
      return (require('expo-localization') as typeof import('expo-localization')).getLocales();
    }
    const languageTag = Intl.DateTimeFormat().resolvedOptions().locale;
    return [{ languageTag, regionCode: languageTag.split('-')[1] }];
  }
  return [{ languageTag: 'ja', regionCode: 'JP' }];
}

let preference: Preference = 'ja';
let writes = Promise.resolve();
let startup: Promise<void> | undefined;

async function applyLanguage(newInstall = false) {
  const list = locales();
  const language = resolveLanguage(preference, list.map(l => l.languageTag));
  await i18n.changeLanguage(formatLocale(language, list[0]?.regionCode));
  setAnalyticsLanguage(language, newInstall);
}

export function useLanguageReady() {
  const [ready, setReady] = useState(!enabled);
  useEffect(() => {
    if (!enabled) return;
    let newInstall = false;
    startup ??= readPreference(true, AsyncStorage, () => { newInstall = true; }).then(value => {
      preference = value;
      return applyLanguage(newInstall);
    });
    void startup.catch(() => console.warn('Language initialization failed')).finally(() => setReady(true));
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active' && preference === 'system') void applyLanguage();
    });
    return () => listener.remove();
  }, []);
  return ready;
}

// Read once before any asynchronous work. Changing language must not restart an AI task.
export function generationLanguage(): 'ja' | 'en' {
  return i18n.resolvedLanguage === 'en' ? 'en' : 'ja';
}

export function translate(key: keyof typeof ja, params?: Record<string, string | number>) {
  return i18n.t(key, params);
}

export function useCopy() {
  const { t, i18n: instance } = useTranslation(undefined, { i18n });
  return {
    t: useCallback((key: keyof typeof ja, params?: Record<string, string | number>) => t(key, params), [t]),
    locale: instance.language,
    english: instance.resolvedLanguage === 'en',
  };
}

export function LanguagePicker({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  const { t } = useCopy();
  if (!enabled) return null;
  const select = (value: Preference) => {
    preference = value;
    writes = writes.then(() => savePreference(AsyncStorage, value));
    void applyLanguage();
  };
  const labels = { system: t('system'), ja: '日本語', en: 'English' };
  return (
    <Pressable accessibilityRole="button" style={{ alignSelf: 'center', padding: 12 }}
      onPress={() => Alert.alert('Language / 言語', undefined,
        (['system', 'ja', 'en'] as const).map(value => ({
          text: (preference === value ? '✓ ' : '') + labels[value], onPress: () => select(value),
        })), { cancelable: true })}>
      <Text style={{ color: dark ? '#B5DAD4' : '#245E58' }}>Language / 言語{!compact && ` · ${labels[preference]}`}</Text>
    </Pressable>
  );
}
