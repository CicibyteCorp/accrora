'use client';
// Ekip sayfası (K149): üyeler ve rolleri (her üye görür), davet formu, bekleyen davetler ve denetim kaydı (sahip/yönetici).
// Sahip, kabul edilmiş üyeye sahipliği onay + yeniden kimlik doğrulamalı pencereyle devreder (K171).
// Davetler yalnız burada gönderilir; genel bakışta davet formu yok. Yetki sunucuda da denetlenir (invitations.manage).
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, type AuditEntry, type Invitation, type Member, type Organization } from '@accrora/api-client';
import { formatInstant } from '@accrora/core';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { auditActionLabel } from '../lib/app/audit.ts';
import { Dialog } from './app/dialog.tsx';
import { PageHead, TableScroll } from './app/ui.tsx';
import { SpamNote } from './spam-note.tsx';

const invitable = ['admin', 'accountant', 'member', 'viewer'] as const;

export function OrganizationTeam({ locale, id }: { locale: Locale; id: string }) {
  const router = useRouter();
  const [org, setOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  /** Kalıcı olmayan uyarı (ör. gönderim sınırı): sayfayı hata durumuna düşürmez. */
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [twoFactor, setTwoFactor] = useState(false);
  /** Sahiplik devri penceresi: hedef üye, onay, pencere içi hata. */
  const [transfer, setTransfer] = useState<Member | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const transferButton = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    try {
      const o = await api.getOrganization(id);
      setOrg(o);
      if (o.role === 'owner') setTwoFactor((await api.me()).user.twoFactorEnabled);
      setMembers(await api.listMembers(id));
      if (o.role === 'owner' || o.role === 'admin') {
        setInvitations((await api.listInvitations(id)).filter((i) => i.status === 'pending'));
        setAudit(await api.listAudit(id));
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/organizations/${id}/team`);
      else setError(t(locale, e instanceof ApiError && e.status === 404 ? 'error.notFound' : 'error.generic'));
    }
  }, [id, locale, router]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const email = String(form.get('email'));
    const role = String(form.get('role')) as (typeof invitable)[number];
    setNotice(null);
    try {
      const created = await api.createInvitation(id, { email, role });
      setMessage(t(locale, created.emailSent ? 'org.invite.sent' : 'org.invite.mailFailed', { email }));
      formElement.reset();
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) setNotice(t(locale, 'org.invite.limited'));
      // Plan sınırı (K213; yalnız zorlama açıkken): sayfa yerinde kalır, ileti planı değiştirmeyi söyler.
      else if (e instanceof ApiError && e.status === 402) setNotice(t(locale, 'ledger.error.plan_limit_reached'));
      else setError(t(locale, 'error.generic'));
    }
  }

  async function onResend(invitation: Invitation) {
    setNotice(null);
    try {
      const resent = await api.resendInvitation(id, invitation.id);
      setMessage(t(locale, resent.emailSent ? 'org.invitations.resent' : 'org.invite.mailFailed', { email: invitation.email }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) setNotice(t(locale, 'org.invite.limited'));
      else setError(t(locale, 'error.generic'));
    }
    await load();
  }

  async function onRevoke(invitationId: string) {
    await api.revokeInvitation(id, invitationId).catch(() => setError(t(locale, 'error.generic')));
    await load();
  }

  function openTransfer(m: Member, button: HTMLButtonElement) {
    transferButton.current = button;
    setConfirmed(false);
    setTransferError(null);
    setTransfer(m);
  }

  async function onTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transfer || !confirmed) return;
    const form = new FormData(event.currentTarget);
    const code = String(form.get('code') ?? '').trim();
    setBusy(true);
    setTransferError(null);
    try {
      await api.transferOwnership(id, {
        targetUserId: transfer.userId, password: String(form.get('password')), confirm: true, ...(code ? { code } : {}),
      });
      setTransfer(null);
      setNotice(null);
      setMessage(t(locale, 'org.transfer.done'));
      await load();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      const key = code === 'INVALID_PASSWORD' ? 'org.transfer.wrongPassword'
        : code === 'INVALID_CODE' || code === 'two_factor_required' ? 'org.transfer.wrongCode'
        : code === 'password_required' ? 'org.transfer.passwordRequired'
        : code === 'target_not_verified' ? 'org.transfer.notVerified'
        : code === 'rate_limited' ? 'org.transfer.limited'
        : code === 'concurrent_change' || code === 'invalid_target' || code === 'forbidden' ? 'org.transfer.conflict'
        : 'error.generic';
      if (code === 'two_factor_required') setTwoFactor(true);
      setTransferError(t(locale, key));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!org) return <p>{t(locale, 'common.loading')}</p>;
  const manager = org.role === 'owner' || org.role === 'admin';

  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'org.members.title')} meta={<p className="za-meta">{t(locale, 'org.team.lead')}</p>} />
      {message && <p role="status">{message}</p>}
      {message && message !== t(locale, 'org.transfer.done') && <SpamNote locale={locale} kind="invitee" />}
      {notice && <p className="error" role="alert">{notice}</p>}

      <section className="card">
        <h2>{t(locale, 'org.members.title')}</h2>
        <TableScroll label={t(locale, 'org.members.title')}>
        <table>
          <tbody>
            {members.map((m) => (
              <tr key={m.userId}>
                <td>{m.name}</td>
                <td>{m.email}</td>
                <td><span className="za-badge za-badge-s">{t(locale, `role.${m.role}`)}</span></td>
                {org.role === 'owner' && (
                  <td>
                    {m.role !== 'owner' && (
                      <button className="button" type="button" aria-haspopup="dialog" onClick={(e) => openTransfer(m, e.currentTarget)}>
                        {t(locale, 'org.transfer.button')}
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        </TableScroll>
      </section>

      {transfer && (
        <Dialog titleId="transfer-title" title={t(locale, 'org.transfer.title')} closeLabel={t(locale, 'org.transfer.close')}
          onClose={() => setTransfer(null)} returnFocus={transferButton} describedBy="transfer-lead">
          <form className="stack" onSubmit={(e) => void onTransfer(e)}>
            <p id="transfer-lead">{t(locale, 'org.transfer.lead')} <strong className="za-break">{transfer.name} ({transfer.email})</strong></p>
            <p className="muted">{t(locale, 'org.transfer.effects')}</p>
            <label className="check">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.currentTarget.checked)} data-autofocus />
              <span>{t(locale, 'org.transfer.confirm')}</span>
            </label>
            <label>
              {t(locale, 'org.transfer.password')}
              <input name="password" type="password" required autoComplete="current-password" maxLength={256} />
            </label>
            {twoFactor && (
              <label>
                {t(locale, 'org.transfer.code')}
                <input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" required />
              </label>
            )}
            {transferError && <p className="error" role="alert">{transferError}</p>}
            <div className="actions za-dialog-actions">
              <button className="button" type="button" onClick={() => setTransfer(null)}>{t(locale, 'org.transfer.cancel')}</button>
              <button className="button primary" type="submit" disabled={!confirmed || busy}>{t(locale, 'org.transfer.submit')}</button>
            </div>
          </form>
        </Dialog>
      )}

      {!manager && <p className="muted">{t(locale, 'org.team.readOnly')}</p>}
      {manager && (
        <>
          <form className="stack card" onSubmit={onInvite}>
            <h2>{t(locale, 'org.invite.title')}</h2>
            <label>
              {t(locale, 'org.invite.email')}
              <input name="email" type="email" required autoComplete="off" />
            </label>
            <label>
              {t(locale, 'org.invite.role')}
              <select name="role" defaultValue="member">
                {invitable.map((r) => <option key={r} value={r}>{t(locale, `role.${r}`)}</option>)}
              </select>
            </label>
            <button className="button primary" type="submit">{t(locale, 'org.invite.submit')}</button>
          </form>

          <section className="card">
            <h2>{t(locale, 'org.invitations.title')}</h2>
            {invitations.length === 0 ? <p className="muted">{t(locale, 'org.invitations.empty')}</p> : (
              <TableScroll label={t(locale, 'org.invitations.title')}>
              <table>
                <tbody>
                  {invitations.map((i) => (
                    <tr key={i.id}>
                      <td>{i.email}</td>
                      <td>{t(locale, `role.${i.role}`)}</td>
                      <td><button className="button" type="button" onClick={() => void onResend(i)}>{t(locale, 'org.invitations.resend')}</button></td>
                      <td><button className="button" type="button" onClick={() => void onRevoke(i.id)}>{t(locale, 'org.invitations.revoke')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </TableScroll>
            )}
          </section>

          <section className="card">
            <h2>{t(locale, 'audit.title')}</h2>
            {audit.length === 0 ? <p className="muted">{t(locale, 'audit.empty')}</p> : (
              <TableScroll label={t(locale, 'audit.title')}>
              <table>
                <thead><tr><th>{t(locale, 'audit.when')}</th><th>{t(locale, 'audit.action')}</th></tr></thead>
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id}>
                      <td>{formatInstant(a.createdAt, locale, org.timezone)}</td>
                      <td data-action={a.action}>{auditActionLabel(locale, a.action)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </TableScroll>
            )}
          </section>
        </>
      )}
    </div>
  );
}
