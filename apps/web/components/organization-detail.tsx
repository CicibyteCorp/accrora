'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, type AgingReport, type AuditEntry, type Invitation, type Member, type Organization } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../lib/api.ts';
import { auditActionLabel } from '../lib/app/audit.ts';
import { overviewCards } from '../lib/app/cards.ts';
import { PageHead, SummaryCards, TableScroll } from './app/ui.tsx';
import { today } from './ledger/common.tsx';
import { SpamNote } from './spam-note.tsx';

const invitable = ['admin', 'accountant', 'member', 'viewer'] as const;

export function OrganizationDetail({ locale, id }: { locale: Locale; id: string }) {
  const router = useRouter();
  const [org, setOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  /** Özet kartları için mevcut yaşlandırma ucunun bugünkü açık kalemleri (K102); alınamazsa kart yok. */
  const [receivable, setReceivable] = useState<AgingReport | null>(null);
  const [payable, setPayable] = useState<AgingReport | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** Kalıcı olmayan uyarı (ör. gönderim sınırı): sayfayı hata durumuna düşürmez. */
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const o = await api.getOrganization(id);
      setOrg(o);
      setMembers(await api.listMembers(id));
      if (o.role === 'owner' || o.role === 'admin') {
        setInvitations((await api.listInvitations(id)).filter((i) => i.status === 'pending'));
        setAudit(await api.listAudit(id));
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) router.replace(`/${locale}/sign-in?next=/${locale}/organizations/${id}`);
      else setError(t(locale, e instanceof ApiError && e.status === 404 ? 'error.notFound' : 'error.generic'));
    }
  }, [id, locale, router]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    api.aging(id, 'receivable', today()).then(setReceivable, () => setReceivable(null));
    api.aging(id, 'payable', today()).then(setPayable, () => setPayable(null));
  }, [id]);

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

  if (error) return <p className="error" role="alert">{error}</p>;
  if (!org) return <p>{t(locale, 'common.loading')}</p>;
  const manager = org.role === 'owner' || org.role === 'admin';
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <div className="stack wide">
      <PageHead
        title={org.displayName}
        meta={(
          <p className="za-meta">
            <span className="za-badge za-badge-s">{t(locale, `role.${org.role}`)}</span>
            <span>{org.legalName ?? ''} {org.baseCurrency} · {org.timezone}</span>
          </p>
        )}
      />
      <SummaryCards locale={locale} cards={overviewCards({ members, invitations, manager, receivable, payable })} />
      {message && <p role="status">{message}</p>}
      {message && <SpamNote locale={locale} kind="invitee" />}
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
              </tr>
            ))}
          </tbody>
        </table>
        </TableScroll>
      </section>

      {manager && (
        <>
          <form className="stack card" onSubmit={onInvite}>
            <h2>{t(locale, 'org.invite.title')}</h2>
            <label>
              {t(locale, 'org.invite.email')}
              <input name="email" type="email" required />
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
                      <td>{dateFormat.format(new Date(a.createdAt))}</td>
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
