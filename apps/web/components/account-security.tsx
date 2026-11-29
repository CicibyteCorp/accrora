'use client';
// Hesap güvenliği (K75): iki adımlı doğrulama (TOTP, QR, yedek kodlar), oturum listesi ve iptali, parola değiştirme.
// 2FA ve parola uçları Better Auth'undur (/api/auth/*); oturum listesi belirteçsiz /v1/me/sessions'tan gelir.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import type { SessionInfo } from '@accrora/api-client/contract';
import { t, type Locale } from '@accrora/i18n';
import { api, authPost } from '../lib/api.ts';

function formatDate(locale: Locale, iso: string): string {
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

/** Tarayıcı adını kabaca okunur yapar; tam kullanıcı ajanı başlıkta (title) durur. */
function deviceLabel(locale: Locale, ua: string | null): string {
  if (!ua) return t(locale, 'security.sessions.unknownDevice');
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  return [browser, os].filter(Boolean).join(' · ') || ua.slice(0, 60);
}

function TwoFactor({ locale, enabled, onChange }: { locale: Locale; enabled: boolean; onChange: () => Promise<void> }) {
  const [setup, setSetup] = useState<{ uri: string; secret: string; svg: string; backupCodes: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = String(new FormData(form).get('password'));
    setBusy(true);
    setError(null);
    const r = await authPost('/two-factor/enable', { password });
    setBusy(false);
    if (!r.ok) return setError(t(locale, r.status === 429 ? 'auth.error.rateLimited' : r.status === 400 || r.status === 401 ? 'security.badPassword' : 'error.generic'));
    form.reset();
    const uri = String(r.data?.totpURI ?? '');
    const secret = new URL(uri).searchParams.get('secret') ?? '';
    const svg = await QRCode.toString(uri, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });
    setSetup({ uri, secret, svg, backupCodes: (r.data?.backupCodes as string[] | undefined) ?? [] });
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code')).trim();
    setBusy(true);
    setError(null);
    const r = await authPost('/two-factor/verify-totp', { code });
    setBusy(false);
    if (!r.ok) return setError(t(locale, r.status === 429 ? 'auth.error.rateLimited' : 'security.tfa.badCode'));
    await onChange();
  }

  async function disable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError(null);
    const r = await authPost('/two-factor/disable', { password: String(new FormData(form).get('password')) });
    setBusy(false);
    if (!r.ok) return setError(t(locale, r.status === 429 ? 'auth.error.rateLimited' : r.status === 400 || r.status === 401 ? 'security.badPassword' : 'error.generic'));
    form.reset();
    setSetup(null);
    await onChange();
  }

  const showSetup = setup && !enabled;
  return (
    <section className="card stack" aria-labelledby="tfa-title">
      <h2 id="tfa-title">{t(locale, 'security.tfa.title')}</h2>
      <p role="status">{t(locale, enabled ? 'security.tfa.on' : 'security.tfa.off')}</p>
      {!enabled && !showSetup && (
        <form className="stack" onSubmit={(e) => void start(e)}>
          <label>
            {t(locale, 'security.currentPassword')}
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button className="button primary" type="submit" disabled={busy}>{t(locale, 'security.tfa.enable')}</button>
        </form>
      )}
      {showSetup && (
        <div className="stack">
          <p>{t(locale, 'security.tfa.scan')}</p>
          <img className="qr" alt={t(locale, 'security.tfa.qrAlt')} width={192} height={192}
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.svg)}`} />
          <p>{t(locale, 'security.tfa.secret')}: <code data-testid="totp-secret">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code></p>
          <p>{t(locale, 'security.tfa.backupCodes')}</p>
          <ul className="codes" data-testid="backup-codes">
            {setup.backupCodes.map((c) => <li key={c}><code>{c}</code></li>)}
          </ul>
          <form className="stack" onSubmit={(e) => void confirm(e)}>
            <label>
              {t(locale, 'security.tfa.code')}
              <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required />
            </label>
            <button className="button primary" type="submit" disabled={busy}>{t(locale, 'security.tfa.confirm')}</button>
          </form>
        </div>
      )}
      {enabled && (
        <form className="stack" onSubmit={(e) => void disable(e)}>
          <label>
            {t(locale, 'security.currentPassword')}
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button className="button" type="submit" disabled={busy}>{t(locale, 'security.tfa.disable')}</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function Sessions({ locale, sessions, reload }: { locale: Locale; sessions: SessionInfo[]; reload: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await reload();
    } catch {
      setError(t(locale, 'error.generic'));
    }
  }
  return (
    <section className="card stack" aria-labelledby="sessions-title">
      <h2 id="sessions-title">{t(locale, 'security.sessions.title')}</h2>
      <ul className="stack sessions">
        {sessions.map((s) => (
          <li key={s.id} className="session">
            <strong title={s.userAgent ?? ''}>{deviceLabel(locale, s.userAgent)}</strong>
            {s.current && <span className="za-badge za-badge-g">{t(locale, 'security.sessions.current')}</span>}
            <span className="muted">{s.ipAddress ?? ''}</span>
            <span className="muted">{t(locale, 'security.sessions.started', { date: formatDate(locale, s.createdAt) })}</span>
            <span className="muted">{t(locale, 'security.sessions.lastActive', { date: formatDate(locale, s.lastActiveAt) })}</span>
            {!s.current && (
              <button className="button" type="button" onClick={() => void act(() => api.revokeSession(s.id))}>
                {t(locale, 'security.sessions.revoke')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {sessions.some((s) => !s.current) && (
        <button className="button" type="button" onClick={() => void act(() => api.revokeOtherSessions())}>
          {t(locale, 'security.sessions.revokeOthers')}
        </button>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function ChangePassword({ locale, onDone }: { locale: Locale; onDone: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const next = String(data.get('newPassword'));
    setDone(false);
    setError(null);
    if (next.length < 12) return setError(t(locale, 'auth.reset.tooShort'));
    if (next !== String(data.get('confirmPassword'))) return setError(t(locale, 'auth.reset.mismatch'));
    setBusy(true);
    const r = await authPost('/change-password', { currentPassword: String(data.get('currentPassword')), newPassword: next, revokeOtherSessions: true });
    setBusy(false);
    if (!r.ok) return setError(t(locale, r.status === 429 ? 'auth.error.rateLimited' : r.status === 400 || r.status === 401 ? 'security.badPassword' : 'error.generic'));
    form.reset();
    setDone(true);
    await onDone();
  }
  return (
    <section className="card stack" aria-labelledby="password-title">
      <h2 id="password-title">{t(locale, 'security.password.title')}</h2>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <label>
          {t(locale, 'security.currentPassword')}
          <input name="currentPassword" type="password" autoComplete="current-password" required />
        </label>
        <label>
          {t(locale, 'auth.reset.newPassword')}
          <input name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={256} />
        </label>
        <label>
          {t(locale, 'auth.reset.confirmPassword')}
          <input name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={256} />
        </label>
        <button className="button primary" type="submit" disabled={busy}>{t(locale, 'security.password.submit')}</button>
      </form>
      {done && <p role="status">{t(locale, 'security.password.done')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

export function AccountSecurity({ locale }: { locale: Locale }) {
  const [state, setState] = useState<'loading' | 'signedOut' | 'ready'>('loading');
  const [enabled, setEnabled] = useState(false);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);

  const load = useCallback(async () => {
    try {
      const [me, list] = await Promise.all([api.me(), api.listSessions()]);
      setEnabled(me.user.twoFactorEnabled);
      setSessions(list.sessions);
      setState('ready');
    } catch {
      setState('signedOut');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (state === 'loading') return <p>{t(locale, 'common.loading')}</p>;
  if (state === 'signedOut') return <p role="alert">{t(locale, 'security.signInFirst')}</p>;
  return (
    <div className="stack za-security">
      <TwoFactor locale={locale} enabled={enabled} onChange={load} />
      <Sessions locale={locale} sessions={sessions} reload={load} />
      <ChangePassword locale={locale} onDone={load} />
    </div>
  );
}
