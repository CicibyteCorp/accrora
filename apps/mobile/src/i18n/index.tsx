import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import { errorKeys } from '../lib/errors.ts';
import type { Lang } from '../lib/format.ts';
import { lookup, translate, type Vars } from './catalog.ts';

const KEY = 'accrora.language';
const deviceLanguage = (): Lang => (getLocales()[0]?.languageCode === 'tr' ? 'tr' : 'en');

interface I18nValue {
  lang: Lang;
  setLang(lang: Lang): void;
  t(key: string, vars?: Vars): string;
  errorText(error: unknown): string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>(deviceLanguage);
  useEffect(() => {
    void SecureStore.getItemAsync(KEY).then((v) => { if (v === 'tr' || v === 'en') setState(v); }).catch(() => {});
  }, []);
  const value = useMemo<I18nValue>(() => ({
    lang,
    setLang(next) {
      setState(next);
      void SecureStore.setItemAsync(KEY, next).catch(() => {});
    },
    t: (key, vars) => translate(lang, key, vars),
    errorText(error) {
      for (const key of errorKeys(error)) {
        const text = lookup(lang, key);
        if (text) return text;
      }
      return translate(lang, 'm.error.generic');
    },
  }), [lang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n outside I18nProvider');
  return value;
}
