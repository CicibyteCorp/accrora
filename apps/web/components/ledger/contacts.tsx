'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Contact } from '@accrora/api-client';
import { t, type Locale } from '@accrora/i18n';
import { api } from '../../lib/api.ts';
import { EmptyState, PageHead, TableScroll } from '../app/ui.tsx';
import { errorText } from './common.tsx';

export function ContactsScreen({ locale, id }: { locale: Locale; id: string }) {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setContacts(await api.listContacts(id)); } catch (e) { setError(errorText(locale, e)); }
  }, [id, locale]);
  useEffect(() => { void load(); }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try { await fn(); await load(); } catch (e) { setError(errorText(locale, e)); }
  }

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get('email') ?? '').trim();
    await run(async () => {
      await api.createContact(id, { kind: String(data.get('kind')) as Contact['kind'], name: String(data.get('name')), ...(email ? { email } : {}) });
      form.reset();
    });
  }

  return (
    <div className="stack wide">
      <PageHead title={t(locale, 'contact.title')} />
      {error && <p className="error" role="alert">{error}</p>}
      {contacts && contacts.length === 0 && <EmptyState icon="contacts" text={t(locale, 'contact.empty')} />}
      {contacts && contacts.length > 0 && (
        <TableScroll label={t(locale, 'contact.title')}>
          <table>
            <tbody>
              {contacts.map((c) => (
                <tr key={c.id} className={c.status === 'archived' ? 'muted' : ''}>
                  <td>{c.name}</td><td>{t(locale, `contact.kind.${c.kind}`)}</td><td>{c.email ?? ''}</td>
                  <td>
                    <button className="linklike" type="button" onClick={() => void run(() => api.archiveContact(id, c.id, c.status === 'active'))}>
                      {t(locale, c.status === 'active' ? 'ledger.account.archive' : 'ledger.account.unarchive')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <form className="stack card" onSubmit={onCreate}>
        <label>{t(locale, 'contact.name')}<input name="name" required maxLength={200} data-testid="contact-name" /></label>
        <label>{t(locale, 'contact.email')}<input name="email" type="email" maxLength={320} /></label>
        <label>
          {t(locale, 'contact.kind')}
          <select name="kind" defaultValue="vendor" data-testid="contact-kind">
            {(['vendor', 'customer', 'both'] as const).map((k) => <option key={k} value={k}>{t(locale, `contact.kind.${k}`)}</option>)}
          </select>
        </label>
        <button className="button primary" type="submit" data-testid="contact-create">{t(locale, 'contact.create')}</button>
      </form>
    </div>
  );
}
