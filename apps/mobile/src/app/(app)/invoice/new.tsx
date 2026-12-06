// Satış faturası / tedarikçi faturası (?kind=), taslak düzenleme (?id=) veya alacak dekontu (?creditOf=).
// Taslak olarak kaydedilir; toplamı, numarayı ve yevmiye satırlarını sunucu üretir.
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as Crypto from 'expo-crypto';
import type { Account, Contact, Invoice } from '../../../../../../packages/api-client/src/contract.ts';
import { useOrganization, useOrgQuery, type CurrentOrganization } from '../../../api/hooks.ts';
import {
  contactsFor, controlAccounts, lineAccounts, lineError, linesPayload, taxAccounts, type InvoiceFormKind, type LineDraft,
} from '../../../features/commerce/logic.ts';
import { accountOptions, Select, useAction, useIdempotency } from '../../../features/commerce/ui.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { isDate } from '../../../lib/dates.ts';
import { Banner, Button, Card, IconButton, Screen, SectionHeader, Text, TextField } from '../../../ui/index.tsx';
import { AmountField, DateField } from '../../../ui/form.tsx';
import { QueryView } from '../../../ui/query.tsx';

const MAX_LINES = 200;
const emptyLine = (isTax = false): LineDraft => ({ key: Crypto.randomUUID(), description: '', accountId: '', quantity: '1', unitPrice: '', isTax });

export default function InvoiceFormScreen() {
  const params = useLocalSearchParams<{ kind?: string; id?: string; creditOf?: string }>();
  const organization = useOrganization();
  const { t } = useI18n();
  const accounts = useOrgQuery(['accounts'], (c, o) => c.listAccounts(o));
  const contacts = useOrgQuery(['contacts'], (c, o) => c.listContacts(o));
  const sourceId = params.id ?? params.creditOf;
  const source = useOrgQuery(['invoice', sourceId], (c, o) => c.getInvoice(o, sourceId!), { enabled: !!sourceId });
  const kind: InvoiceFormKind = params.creditOf ? 'credit_note' : source.data?.kind ?? (params.kind === 'bill' ? 'bill' : 'sales');
  const title = t(params.id ? 'inv.edit' : `inv.new.${kind}`);

  const form = (invoice: Invoice | null) => (
    <QueryView query={accounts}>
      {(list) => (organization ? (
        <Form
          organization={organization} kind={kind} accounts={list} contacts={contacts.data ?? []}
          existing={params.id ? invoice : null} original={params.creditOf ? invoice : null}
        />
      ) : null)}
    </QueryView>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      {organization && !organization.canWrite ? <Banner message={t('m.error.forbidden')} /> : sourceId
        ? <QueryView query={source}>{(inv) => form(inv)}</QueryView>
        : form(null)}
    </Screen>
  );
}

function Form({ organization, kind, existing, original, accounts, contacts }: {
  organization: CurrentOrganization; kind: InvoiceFormKind; existing: Invoice | null; original: Invoice | null; accounts: Account[]; contacts: Contact[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const action = useAction();
  const keys = useIdempotency();
  const credit = kind === 'credit_note';
  const currency = existing?.currency ?? original?.currency ?? organization.baseCurrency;
  const [contact, setContact] = useState(existing?.contact.id ?? '');
  const [supplierReference, setSupplierReference] = useState(existing?.supplierReference ?? '');
  const [issueDate, setIssueDate] = useState(existing?.issueDate ?? organization.today);
  const [dueDate, setDueDate] = useState(existing?.dueDate ?? organization.today);
  const [terms, setTerms] = useState(existing?.terms ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [control, setControl] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => (existing
    ? existing.lines.map((l) => ({ key: Crypto.randomUUID(), description: l.description, accountId: l.accountId, quantity: String(l.quantity), unitPrice: l.unitPrice, isTax: l.isTax }))
    : [emptyLine()]));
  const [tried, setTried] = useState(false);

  const people = contactsFor(contacts, kind === 'bill' ? 'vendor' : 'customer', existing?.contact.id);
  const controls = controlAccounts(accounts, kind);
  const update = (key: string, patch: Partial<LineDraft>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const errors = {
    contact: credit || contact ? null : t('m.common.required'),
    supplierReference: kind !== 'bill' || supplierReference.trim() ? null : t('m.common.required'),
    issueDate: isDate(issueDate) ? null : t('m.common.invalidDate'),
    dueDate: credit ? null : !isDate(dueDate) ? t('m.common.invalidDate') : dueDate < issueDate ? t('m.commerce.dueBeforeIssue') : null,
  };

  async function save() {
    setTried(true);
    const payload = linesPayload(lines, currency);
    if (!payload || Object.values(errors).some(Boolean)) { action.setError(t('m.commerce.fixFields')); return; }
    const result = await action.run((c, o) => {
      if (existing) {
        return c.updateInvoice(o, existing.id, {
          issueDate, notes, lines: payload,
          ...(credit ? {} : { dueDate, contactId: contact, terms: terms.trim() || null }),
          ...(kind === 'bill' ? { supplierReference: supplierReference.trim() } : {}),
        });
      }
      if (original) {
        const body = { issueDate, notes, lines: payload };
        return c.createCreditNote(o, original.id, { ...body, idempotencyKey: keys.keyFor(body) });
      }
      const body = {
        contactId: contact, issueDate, dueDate, notes, lines: payload,
        ...(terms.trim() ? { terms: terms.trim() } : {}), ...(control ? { controlAccountId: control } : {}),
      };
      const reference = supplierReference.trim();
      return c.createInvoice(o, kind === 'bill'
        ? { kind: 'bill', supplierReference: reference, ...body, idempotencyKey: keys.keyFor({ ...body, reference }) }
        : { kind: 'sales', ...body, idempotencyKey: keys.keyFor(body) });
    });
    if (!result) return;
    keys.done();
    if (existing) router.back();
    else router.replace(`/invoice/${result.value.id}`);
  }

  return (
    <>
      {original ? <Banner tone="info" icon="information-circle-outline" message={`${t('inv.original')}: ${original.number ?? ''} · ${original.contact.name}`} /> : null}
      {!credit ? (
        <>
          <Select label={t(kind === 'bill' ? 'inv.vendor' : 'inv.customer')} value={contact || null} options={people.map((c) => ({ value: c.id, label: c.name }))} onChange={setContact} error={tried ? errors.contact : null} />
          <Button kind="ghost" icon="person-add-outline" label={t('m.commerce.newContact')} onPress={() => router.push(`/contact/new?kind=${kind === 'bill' ? 'vendor' : 'customer'}`)} />
        </>
      ) : null}
      {kind === 'bill' ? <TextField label={t('inv.supplierReference')} value={supplierReference} onChangeText={setSupplierReference} maxLength={100} error={tried ? errors.supplierReference : null} autoCapitalize="characters" /> : null}
      <DateField label={t('inv.issueDate')} value={issueDate} onChange={setIssueDate} today={organization.today} error={tried ? errors.issueDate : null} />
      {!credit ? (
        <>
          <DateField label={t('inv.dueDate')} value={dueDate} onChange={setDueDate} today={organization.today} error={tried ? errors.dueDate : null} />
          <TextField label={`${t('inv.terms')} (${t('m.common.optional')})`} value={terms} onChangeText={setTerms} maxLength={200} />
        </>
      ) : null}
      {!existing && !credit && controls.length > 1 ? (
        <Select label={t('inv.control')} value={control || controls[0]!.id} options={accountOptions(controls)} onChange={setControl} />
      ) : null}

      <SectionHeader title={t('inv.lines')} />
      {lines.map((l, index) => {
        const problem = tried ? lineError(l, currency) : null;
        return (
          <Card key={l.key}>
            <Text variant="label" tone="muted">{`${index + 1}. ${t(l.isTax ? 'inv.line.tax' : 'inv.line.description')}`}</Text>
            <TextField label={`${t('inv.line.description')} (${t('m.common.optional')})`} value={l.description} onChangeText={(v) => update(l.key, { description: v })} maxLength={500} />
            <Select label={t('inv.line.account')} value={l.accountId || null} options={accountOptions(l.isTax ? taxAccounts(accounts) : lineAccounts(accounts, kind))} onChange={(v) => update(l.key, { accountId: v })} error={problem === 'account' ? t('m.common.required') : null} />
            {!l.isTax ? <TextField label={t('inv.line.quantity')} value={l.quantity} onChangeText={(v) => update(l.key, { quantity: v })} keyboardType="number-pad" maxLength={7} error={problem === 'quantity' ? t('m.commerce.invalidQuantity') : null} /> : null}
            <AmountField label={t(l.isTax ? 'inv.line.amount' : 'inv.line.unitPrice')} value={l.unitPrice} onChange={(v) => update(l.key, { unitPrice: v })} currency={currency} error={problem === 'amount' ? t('m.common.invalidAmount') : null} />
            {lines.length > 1 ? <IconButton name="trash-outline" tone="negative" label={`${t('inv.line.remove')} ${index + 1}`} onPress={() => setLines((all) => all.filter((x) => x.key !== l.key))} /> : null}
          </Card>
        );
      })}
      {lines.length < MAX_LINES ? (
        <>
          <Button kind="secondary" icon="add" label={t('inv.line.add')} onPress={() => setLines((all) => [...all, emptyLine()])} />
          <Button kind="ghost" icon="add" label={t('inv.line.addTax')} onPress={() => setLines((all) => [...all, emptyLine(true)])} />
        </>
      ) : null}
      <Text variant="caption" tone="faint">{t('inv.taxNote')}</Text>
      <TextField label={`${t('inv.notes')} (${t('m.common.optional')})`} value={notes} onChangeText={setNotes} maxLength={2000} multiline />
      {action.error ? <Banner message={action.error} tone="negative" /> : null}
      <Text variant="caption" tone="faint">{t('m.commerce.draftNote')}</Text>
      <Button haptic label={t(credit && !existing ? 'inv.creditNote.create' : 'inv.save')} loading={action.busy} onPress={() => void save()} />
    </>
  );
}
