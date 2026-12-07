// Fatura / tedarikçi faturası / alacak dekontu: ayrıntı, onay akışı, tahsilat-ödeme, iptal, PDF ve ekler.
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import type { Invoice } from '../../../../../../packages/api-client/src/contract.ts';
import { useOrganization, useOrgQuery, type CurrentOrganization } from '../../../api/hooks.ts';
import { useSession } from '../../../api/session.tsx';
import {
  hasOpenBalance, invoiceActions, isIssued, paymentActions, settlementAccounts, statusTone, type WorkflowAction,
} from '../../../features/commerce/logic.ts';
import { accountOptions, Attachments, Section, Select, useAction, useIdempotency } from '../../../features/commerce/ui.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { isPositiveAmount, normalizeAmount } from '../../../lib/amounts.ts';
import { isDate } from '../../../lib/dates.ts';
import { shareDownload } from '../../../lib/files.ts';
import { date, money } from '../../../lib/format.ts';
import { Banner, Button, Card, Field, Pill, Row, Screen, Text, TextField, space } from '../../../ui/index.tsx';
import { AmountField, DateField } from '../../../ui/form.tsx';
import { QueryView, useConfirm } from '../../../ui/query.tsx';

export default function InvoiceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const organization = useOrganization();
  const { t } = useI18n();
  const query = useOrgQuery(['invoice', id], (c, o) => c.getInvoice(o, id));
  return (
    <Screen refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
      {query.data ? <Stack.Screen options={{ title: t(`inv.kind.${query.data.kind}`) }} /> : null}
      <QueryView query={query}>{(inv) => (organization ? <Detail key={inv.id} inv={inv} organization={organization} /> : null)}</QueryView>
    </Screen>
  );
}

function Detail({ inv, organization }: { inv: Invoice; organization: CurrentOrganization }) {
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const confirm = useConfirm();
  const action = useAction();
  const { api } = useSession();
  const [panel, setPanel] = useState<'void' | 'payment' | null>(null);
  const [voidDate, setVoidDate] = useState(organization.today);
  const [reason, setReason] = useState('');
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const actions = invoiceActions(inv, organization);
  const open = hasOpenBalance(inv);
  const title = inv.number ?? inv.supplierReference ?? t('inv.numberAtIssue');
  const cash = (value: string) => money(value, inv.currency, lang);
  const postLabel = t(inv.kind === 'bill' ? 'inv.record' : 'inv.issue');

  async function step(name: 'post' | 'submit' | 'approve' | 'reject') {
    const label = name === 'post' ? postLabel : t(`ledger.entry.${name}`);
    if (name !== 'submit' && !(await confirm(label, t(`m.commerce.confirm.${name}`, { amount: cash(inv.total) }), label, name === 'reject'))) return;
    await action.run((c, o) => c.invoiceAction(o, inv.id, name));
  }

  async function voidInvoice(label: string) {
    if (!isDate(voidDate)) { action.setError(t('m.common.invalidDate')); return; }
    if (!(await confirm(label, t('m.commerce.confirm.void', { amount: cash(inv.total), date: date(voidDate, lang) }), label, true))) return;
    if (await action.run((c, o) => c.voidInvoice(o, inv.id, voidDate, reason.trim() || undefined))) setPanel(null);
  }

  async function pdf() {
    setShareError(null);
    setSharing(true);
    try {
      await shareDownload(api, api.client.invoicePdfUrl(organization.id, inv.id), `${inv.number}.pdf`, 'application/pdf');
    } catch (e) {
      setShareError(errorText(e));
    } finally {
      setSharing(false);
    }
  }

  const button = (name: WorkflowAction) => {
    if (name === 'edit') return <Button key={name} kind="secondary" icon="create-outline" label={t('inv.edit')} onPress={() => router.push(`/invoice/new?id=${inv.id}`)} />;
    if (name === 'void' || name === 'voidResubmit') {
      return panel === 'void' ? null : <Button key={name} kind="danger" label={t(name === 'void' ? 'inv.void' : 'inv.voidResubmit')} onPress={() => { action.setError(null); setPanel('void'); }} />;
    }
    return <Button key={name} haptic kind={name === 'post' || name === 'approve' ? 'primary' : 'secondary'} label={name === 'post' ? postLabel : t(`ledger.entry.${name}`)} loading={action.busy} onPress={() => void step(name)} />;
  };

  const voidLabel = t(actions.includes('voidResubmit') ? 'inv.voidResubmit' : 'inv.void');
  return (
    <>
      <Card>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Pill label={t(`inv.status.${inv.status}`)} tone={statusTone(inv.status)} />
          {inv.overdue ? <Pill label={t('inv.overdue')} tone="negative" /> : null}
        </View>
        <Text variant="overline" tone="faint">{title}</Text>
        <Text variant="heading">{inv.contact.name}</Text>
        <Text variant="display" tabular>{cash(inv.total)}</Text>
        <Field label={t('inv.issueDate')} value={date(inv.issueDate, lang)} />
        {inv.dueDate ? <Field label={t('inv.dueDate')} value={date(inv.dueDate, lang)} /> : null}
        {inv.terms ? <Field label={t('inv.terms')} value={inv.terms} /> : null}
        {inv.kind !== 'credit_note' ? <Field label={t('inv.paid')} value={cash(inv.paid)} /> : null}
        {inv.kind === 'sales' ? <Field label={t('inv.credited')} value={cash(inv.credited)} /> : null}
        {inv.kind !== 'credit_note' ? <Field label={t('inv.open')} value={cash(inv.open)} {...(inv.overdue ? { tone: 'negative' as const } : {})} /> : null}
        {inv.notes ? <Text variant="label" tone="muted">{inv.notes}</Text> : null}
      </Card>

      {inv.possibleDuplicates.length > 0 ? (
        <>
          <Banner message={t('inv.duplicates')} />
          <Card padded={false}>
            {inv.possibleDuplicates.map((d) => (
              <Row key={d.id} title={d.supplierReference ?? t(`inv.kind.${d.kind}`)} subtitle={date(d.issueDate, lang)} value={money(d.total, d.currency, lang)} valueNote={t(`inv.status.${d.status}`)} onPress={() => router.push(`/invoice/${d.id}`)} />
            ))}
          </Card>
        </>
      ) : null}

      <Section title={t('inv.lines')}>
        {inv.lines.map((l) => (
          <Row
            key={l.lineNo}
            title={l.description || `${l.accountCode} ${l.accountName}`}
            subtitle={`${l.isTax ? t('inv.line.tax') : `${l.quantity} × ${cash(l.unitPrice)}`} · ${l.accountCode} ${l.accountName}`}
            value={cash(l.amount)}
          />
        ))}
      </Section>

      <Card padded={false}>
        {inv.originalInvoice ? <Row icon="document-outline" title={`${t('inv.original')}: ${inv.originalInvoice.number ?? ''}`} onPress={() => router.push(`/invoice/${inv.originalInvoice!.id}`)} /> : null}
        <Row icon="book-outline" title={t('inv.journal')} divider={false} onPress={() => router.push(`/journal/${inv.journalEntryId}`)} />
      </Card>

      {inv.kind !== 'bill' && inv.number ? <Button kind="secondary" icon="share-outline" label={t('m.commerce.sharePdf')} loading={sharing} onPress={() => void pdf()} /> : null}
      {shareError ? <Banner message={shareError} tone="negative" /> : null}

      {action.error ? <Banner message={action.error} tone="negative" /> : null}
      {open && organization.canWrite && panel !== 'payment' ? (
        <Button haptic icon="cash-outline" label={t(inv.kind === 'bill' ? 'inv.payment.payment' : 'inv.payment.receipt')} onPress={() => { action.setError(null); setPanel('payment'); }} />
      ) : null}
      {panel === 'payment' && open ? <PaymentForm inv={inv} organization={organization} action={action} onClose={() => setPanel(null)} /> : null}
      {actions.length > 0 ? <View style={{ gap: space.sm }}>{actions.map(button)}</View> : null}

      {panel === 'void' && (actions.includes('void') || actions.includes('voidResubmit')) ? (
        <Section title={voidLabel}>
          <View style={{ padding: space.lg, paddingTop: 0, gap: space.sm }}>
            <DateField label={t('inv.voidDate')} value={voidDate} onChange={setVoidDate} today={organization.today} />
            <TextField label={`${t('inv.reason')} (${t('m.common.optional')})`} value={reason} onChangeText={setReason} maxLength={500} />
            <Button kind="danger" haptic label={voidLabel} loading={action.busy} onPress={() => void voidInvoice(voidLabel)} />
            <Button kind="ghost" label={t('m.common.cancel')} onPress={() => setPanel(null)} />
          </View>
        </Section>
      ) : null}

      {inv.kind !== 'credit_note' && isIssued(inv.status) ? <Payments inv={inv} organization={organization} action={action} /> : null}

      {inv.kind === 'sales' && isIssued(inv.status) ? (
        <Section title={t('inv.creditNotes')}>
          {inv.creditNotes.map((c) => (
            <Row key={c.id} title={c.number ?? t('inv.numberAtIssue')} subtitle={date(c.issueDate, lang)} value={money(c.total, c.currency, lang)} valueNote={t(`inv.status.${c.status}`)} onPress={() => router.push(`/invoice/${c.id}`)} />
          ))}
          {open && organization.canWrite
            ? <View style={{ padding: space.lg }}><Button kind="secondary" label={t('inv.creditNote.create')} onPress={() => router.push(`/invoice/new?creditOf=${inv.id}`)} /></View>
            : inv.creditNotes.length === 0 ? <Text tone="muted" style={{ padding: space.lg, paddingTop: 0 }}>—</Text> : null}
        </Section>
      ) : null}

      {inv.kind === 'bill' ? (
        <Attachments title={t('inv.attachments')} items={inv.attachments} canUpload={organization.canWrite} upload={(c, o, file, name) => c.uploadInvoiceAttachment(o, inv.id, file, name)} />
      ) : null}
    </>
  );
}

type Action = ReturnType<typeof useAction>;

function PaymentForm({ inv, organization, action, onClose }: { inv: Invoice; organization: CurrentOrganization; action: Action; onClose: () => void }) {
  const { t, lang } = useI18n();
  const confirm = useConfirm();
  const keys = useIdempotency();
  const accounts = useOrgQuery(['accounts'], (c, o) => c.listAccounts(o));
  const [day, setDay] = useState(organization.today);
  // Açık bakiye sunucudan gelir; kullanıcı kısmi tutar girebilir.
  const [amount, setAmount] = useState(inv.open);
  const [account, setAccount] = useState('');
  const [reference, setReference] = useState('');
  const [tried, setTried] = useState(false);
  const normalized = normalizeAmount(amount, inv.currency);
  const label = t(inv.kind === 'bill' ? 'inv.payment.payment' : 'inv.payment.receipt');
  const errors = {
    amount: normalized && isPositiveAmount(normalized) ? null : t('m.common.invalidAmount'),
    date: isDate(day) ? null : t('m.common.invalidDate'),
    account: account ? null : t('m.common.required'),
  };

  async function save() {
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    if (!(await confirm(label, t('m.commerce.confirm.payment', { amount: money(normalized!, inv.currency, lang), date: date(day, lang) }), label))) return;
    const body = { date: day, amount: normalized!, cashAccountId: account, ...(reference.trim() ? { reference: reference.trim() } : {}) };
    const result = await action.run((c, o) => c.recordPayment(o, inv.id, { ...body, idempotencyKey: keys.keyFor(body) }));
    if (!result) return;
    keys.done();
    onClose();
  }

  return (
    <Section title={label}>
      <View style={{ padding: space.lg, paddingTop: 0, gap: space.sm }}>
        <AmountField label={t('inv.payment.amount')} value={amount} onChange={setAmount} currency={inv.currency} error={tried ? errors.amount : null} />
        <DateField label={t('inv.payment.date')} value={day} onChange={setDay} today={organization.today} error={tried ? errors.date : null} />
        <Select label={t('inv.payment.account')} value={account || null} options={accountOptions(settlementAccounts(accounts.data ?? [], inv.kind))} onChange={setAccount} error={tried ? errors.account : null} />
        <TextField label={`${t('inv.payment.reference')} (${t('m.common.optional')})`} value={reference} onChangeText={setReference} maxLength={100} />
        <Text variant="caption" tone="faint">{t('inv.payment.note')}</Text>
        {action.error ? <Banner message={action.error} tone="negative" /> : null}
        <Button haptic label={label} loading={action.busy} onPress={() => void save()} />
        <Button kind="ghost" label={t('m.common.cancel')} onPress={onClose} />
      </View>
    </Section>
  );
}

function Payments({ inv, organization, action }: { inv: Invoice; organization: CurrentOrganization; action: Action }) {
  const { t, lang } = useI18n();
  const confirm = useConfirm();

  async function run(paymentId: string, amount: string, name: 'void' | 'approve' | 'post') {
    const label = t(name === 'void' ? 'inv.void' : `ledger.entry.${name}`);
    const message = name === 'void'
      ? t('m.commerce.confirm.void', { amount, date: date(organization.today, lang) })
      : t(`m.commerce.confirm.${name}`, { amount });
    if (!(await confirm(label, message, label, name === 'void'))) return;
    await action.run((c, o) => (name === 'void' ? c.voidPayment(o, paymentId, organization.today) : c.paymentAction(o, paymentId, name)));
  }

  return (
    <Section title={t('inv.payments')}>
      {inv.payments.length === 0 ? <Text tone="muted" style={{ padding: space.lg, paddingTop: 0 }}>{t('inv.payments.empty')}</Text> : null}
      {inv.payments.map((p) => {
        const amount = money(p.amount, p.currency, lang);
        return (
          <View key={p.id}>
            <Row title={date(p.date, lang)} {...(p.reference ? { subtitle: p.reference } : {})} value={amount} valueNote={t(`inv.status.${p.status}`)} divider={false} />
            {paymentActions(p.status, organization).map((name) => (
              <View key={name} style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}>
                <Button kind={name === 'void' ? 'ghost' : 'secondary'} label={t(name === 'void' ? 'inv.void' : `ledger.entry.${name}`)} disabled={action.busy} onPress={() => void run(p.id, amount, name)} />
              </View>
            ))}
          </View>
        );
      })}
    </Section>
  );
}
