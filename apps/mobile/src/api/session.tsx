// Oturum: belirteç yalnız Android Keystore destekli SecureStore'da; parola hiç saklanmaz.
// Çıkışta (veya sunucu oturumu geçersiz saydığında) belirteç ve önbellekteki tüm mali veri silinir.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import { useQueryClient } from '@tanstack/react-query';
import { API_URL, APP_VERSION } from './config.ts';
import { clearSharedFiles } from '../lib/files.ts';
import { createApi, type Api } from './http.ts';

const TOKEN_KEY = 'accrora.session';
const ORG_KEY = 'accrora.organization';
const LOCK_KEY = 'accrora.applock';
/** Uygulama arka planda bundan uzun kaldıysa kilit yeniden istenir. */
const LOCK_AFTER_MS = 60_000;

export type SessionStatus = 'loading' | 'signed-out' | 'locked' | 'signed-in';

interface SessionValue {
  status: SessionStatus;
  api: Api;
  organizationId: string | null;
  selectOrganization(id: string | null): void;
  /** Giriş başarılı olduktan (belirteç yazıldıktan) sonra çağrılır. */
  completeSignIn(): void;
  signOut(): Promise<void>;
  appLock: boolean;
  setAppLock(enabled: boolean, prompt: string): Promise<boolean>;
  unlock(prompt: string): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const queries = useQueryClient();
  const token = useRef<string | null>(null);
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  const [appLock, setAppLockState] = useState(false);
  const backgroundedAt = useRef<number | null>(null);

  const clear = useCallback(() => {
    token.current = null;
    queries.cancelQueries();
    queries.clear();
    setOrganizationId(null);
    setAppLockState(false);
    setStatus('signed-out');
    // Paylaşmak için indirilen PDF/CSV/ekler de cihazda kalmaz.
    void (async () => clearSharedFiles())().catch(() => {});
    void Promise.all([TOKEN_KEY, ORG_KEY, LOCK_KEY].map((key) => SecureStore.deleteItemAsync(key))).catch(() => {});
  }, [queries]);

  const api = useMemo(() => createApi({
    baseUrl: API_URL,
    fetch: expoFetch as unknown as typeof fetch,
    userAgent: `Accrora/${APP_VERSION} (${Platform.OS} ${String(Platform.Version)})`,
    tokens: {
      get: () => token.current,
      set: (value) => {
        token.current = value;
        void SecureStore.setItemAsync(TOKEN_KEY, value).catch(() => {});
      },
    },
    onUnauthorized: clear,
  }), [clear]);

  useEffect(() => {
    void (async () => {
      try {
        const [stored, org, lock] = await Promise.all([TOKEN_KEY, ORG_KEY, LOCK_KEY].map((key) => SecureStore.getItemAsync(key)));
        token.current = stored ?? null;
        setOrganizationId(org ?? null);
        setAppLockState(lock === '1');
        setStatus(!stored ? 'signed-out' : lock === '1' ? 'locked' : 'signed-in');
      } catch {
        // Anahtar deposu okunamıyorsa (ör. cihaz geri yüklendi) temiz başla.
        clear();
      }
    })();
  }, [clear]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') backgroundedAt.current = Date.now();
      if (state === 'active' && backgroundedAt.current !== null) {
        const away = Date.now() - backgroundedAt.current;
        backgroundedAt.current = null;
        if (appLock && away > LOCK_AFTER_MS) setStatus((s) => (s === 'signed-in' ? 'locked' : s));
      }
    });
    return () => subscription.remove();
  }, [appLock]);

  const value = useMemo<SessionValue>(() => ({
    status,
    api,
    organizationId,
    appLock,
    selectOrganization(id) {
      setOrganizationId(id);
      void (id ? SecureStore.setItemAsync(ORG_KEY, id) : SecureStore.deleteItemAsync(ORG_KEY)).catch(() => {});
    },
    completeSignIn() {
      queries.clear();
      setStatus('signed-in');
    },
    async signOut() {
      // Sunucuya ulaşılamasa da cihazdaki oturum silinir.
      await api.auth.signOut().catch(() => {});
      clear();
    },
    async setAppLock(enabled, prompt) {
      const available = await LocalAuthentication.hasHardwareAsync() && await LocalAuthentication.isEnrolledAsync();
      if (!available) return false;
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: prompt });
      if (!result.success) return false;
      setAppLockState(enabled);
      await SecureStore.setItemAsync(LOCK_KEY, enabled ? '1' : '0');
      return true;
    },
    async unlock(prompt) {
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: prompt });
      if (result.success) setStatus('signed-in');
    },
  }), [status, api, organizationId, appLock, queries, clear]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession outside SessionProvider');
  return value;
}
