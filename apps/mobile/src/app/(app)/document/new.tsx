// Yeni gelir/gider ya da taslağı düzenleme (?id=). Yevmiye satırlarını sunucu üretir.
import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import type { Account, Contact, LedgerDocument } from '../../../../../../packages/api-client/src/contract.ts';
import { useOrganization, useOrgQuery, type CurrentOrganization } from '../../../api/hooks.ts';
import { categoryAccounts, contactsFor, documentPaymentAccounts, type DocKind } from '../../../features/commerce/logic.ts';
import { accountOptions, Select, useAction, useIdempotency } from '../../../features/commerce/ui.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { isPositiveAmount, normalizeAmount } from '../../../lib/amounts.ts';
import { isDate } from '../../../lib/dates.ts';
import { money } from '../../../lib/format.ts';
import { Banner, Button, Screen, TextField } from '../../../ui/index.tsx';
import { AmountField, DateField } from '../../../ui/form.tsx';
import { QueryView, useConfirm } from '../../../ui/query.tsx';

export default function DocumentFormScreen() {
  const params = useLocalSearchParams<{ kind?: string; id?: string }>();
  const organization = useOrganization();
  const { t } = useI18n();
  const accounts = useOrgQuery(['accounts'], (c, o) => c.listAccounts(o));
  const contacts = useOrgQuery(['contacts'], (c, o) => c.listContacts(o));
  const settings = useOrgQuery(['ledger-settings'], (c, o) => c.ledgerSettings(o));
  const existing = useOrgQuery(['document', params.id], (c, o) => c.getDocument(o, params.id!), { enabled: !!params.id });
  const kind: DocKind = existing.data?.kind ?? (params.kind === 'income' ? 'income' : 'expense');
  const title = t(params.id ? 'doc.edit' : kind === 'expense' ? 'doc.newExpense' : 'doc.newIncome');

  const form = (doc: LedgerDocument | null) => (
    <QueryView query={accounts}>
      {(list) => (organization ? (
        <Form organization={organization} kind={kind} existing={doc} accounts={list} contacts={contacts.data ?? []} canPost={settings.data?.requireApproval === false} />
      ) : null)}
    </QueryView>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      {organization && !organization.canWrite ? <Banner message={t('m.error.forbidden')} /> : params.id
        ? <QueryView query={existing}>{(doc) => form(doc)}</QueryView>
        : form(null)}
    </Screen>
  );
}

function Form({ organization, kind, existing, accounts, contacts, canPost }: {
  organization: CurrentOrganization; kind: DocKind; existing: LedgerDocument | null; accounts: Account[]; contacts: Contact[]; canPost: boolean;
}) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const confirm = useConfirm();
  const action = useAction();
  const keys = useIdempotency();
  const [amount, setAmount] = useState(existing?.amount ?? '');
  const [day, setDay] = useState(existing?.date ?? organization.today);
  const [category, setCategory] = useState(existing?.categoryAccountId ?? '');
  const [payment, setPayment] = useState(existing?.paymentAccountId ?? '');
  const [contact, setContact] = useState(existing?.contact?.id ?? '');
  const [reference, setReference] = useState(existing?.reference ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [tried, setTried] = useState(false);

  const currency = existing?.currency ?? organization.baseCurrency;
  const normalized = normalizeAmount(amount, currency);
  const errors = {
    amount: normalized && isPositiveAmount(normalized) ? null : t('m.common.invalidAmount'),
    date: isDate(day) ? null : t('m.common.invalidDate'),
    category: category ? null : t('m.common.required'),
    payment: payment ? null : t('m.common.required'),
  };

  async function save(post: boolean) {
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    if (post && !(await confirm(t('doc.savePost'), t('m.commerce.confirm.post', { amount: money(normalized!, currency, lang) }), t('doc.savePost')))) return;
    const body = { date: day, amount: normalized!, description, categoryAccountId: category, paymentAccountId: payment };
    const ref = reference.trim();
    const result = await action.run((c, o) => {
      if (existing) return c.updateDocument(o, existing.id, { ...body, reference: ref || null, contactId: contact || null });
      const create = { kind, ...body, ...(ref ? { reference: ref } : {}), ...(contact ? { contactId: contact } : {}), post };
      return c.createDocument(o, { ...create, idempotencyKey: keys.keyFor(create) });
    });
    if (!result) return;
    keys.done();
    if (existing) router.back();
    else router.replace(`/document/${result.value.id}`);
  }

  const people = contactsFor(contacts, kind === 'expense' ? 'vendor' : 'customer', existing?.contact?.id);
  return (
    <>
      <AmountField label={t('doc.amount')} value={amount} onChange={setAmount} currency={currency} error={tried ? errors.amount : null} />
      <DateField label={t('doc.date')} value={day} onChange={setDay} today={organization.today} error={tried ? errors.date : null} />
      <Select label={t(`doc.category.${kind}`)} value={category || null} options={accountOptions(categoryAccounts(accounts, kind))} onChange={setCategory} error={tried ? errors.category : null} />
      <Select label={t(`doc.payment.${kind}`)} value={payment || null} options={accountOptions(documentPaymentAccounts(accounts, kind))} onChange={setPayment} error={tried ? errors.payment : null} />
      <Select label={`${t('doc.contact')} (${t('m.common.optional')})`} value={contact} options={[{ value: '', label: '—' }, ...people.map((c) => ({ value: c.id, label: c.name }))]} onChange={setContact} />
      <Button kind="ghost" icon="person-add-outline" label={t('m.commerce.newContact')} onPress={() => router.push(`/contact/new?kind=${kind === 'expense' ? 'vendor' : 'customer'}`)} />
      <TextField label={`${t('doc.reference')} (${t('m.common.optional')})`} value={reference} onChangeText={setReference} maxLength={100} />
      <TextField label={`${t('doc.description')} (${t('m.common.optional')})`} value={description} onChangeText={setDescription} maxLength={500} />
      {action.error ? <Banner message={action.error} tone="negative" /> : null}
      {existing ? <Button haptic label={t('ledger.entry.saveChanges')} loading={action.busy} onPress={() => void save(false)} /> : (
        <>
          {canPost ? <Button haptic label={t('doc.savePost')} loading={action.busy} onPress={() => void save(true)} /> : null}
          <Button kind={canPost ? 'secondary' : 'primary'} label={t('doc.save')} loading={action.busy} onPress={() => void save(false)} />
        </>
      )}
    </>
  );
}
