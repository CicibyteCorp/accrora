// Gelir/gider belgesi: ayrıntı, onay akışı, iptal (ters kayıt) ve fişler.
import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { LedgerDocument } from '../../../../../../packages/api-client/src/contract.ts';
import { useOrganization, useOrgQuery, type CurrentOrganization } from '../../../api/hooks.ts';
import { documentActions, documentStatusKey, statusTone, type WorkflowAction } from '../../../features/commerce/logic.ts';
import { Attachments, Section, useAction } from '../../../features/commerce/ui.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { isDate } from '../../../lib/dates.ts';
import { date, money } from '../../../lib/format.ts';
import { Banner, Button, Card, Field, Pill, Row, Screen, Text, space } from '../../../ui/index.tsx';
import { DateField } from '../../../ui/form.tsx';
import { QueryView, useConfirm } from '../../../ui/query.tsx';

export default function DocumentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const organization = useOrganization();
  const query = useOrgQuery(['document', id], (c, o) => c.getDocument(o, id));
  return (
    <Screen refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
      <QueryView query={query}>{(doc) => (organization ? <Detail doc={doc} organization={organization} /> : null)}</QueryView>
    </Screen>
  );
}

function Detail({ doc, organization }: { doc: LedgerDocument; organization: CurrentOrganization }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const confirm = useConfirm();
  const action = useAction();
  const accounts = useOrgQuery(['accounts'], (c, o) => c.listAccounts(o));
  const [voiding, setVoiding] = useState(false);
  const [voidDate, setVoidDate] = useState(organization.today);
  const actions = documentActions(doc.status, organization);
  const amount = money(doc.amount, doc.currency, lang);
  const accountName = (id: string) => {
    const a = accounts.data?.find((x) => x.id === id);
    return a ? `${a.code} ${a.name}` : '—';
  };

  async function step(name: 'post' | 'submit' | 'approve' | 'reject') {
    if (name !== 'submit' && !(await confirm(t(`ledger.entry.${name}`), t(`m.commerce.confirm.${name}`, { amount }), t(`ledger.entry.${name}`), name === 'reject'))) return;
    await action.run((c, o) => c.documentAction(o, doc.id, name));
  }

  async function voidDocument() {
    if (!isDate(voidDate)) { action.setError(t('m.common.invalidDate')); return; }
    if (!(await confirm(t('doc.void'), t('m.commerce.confirm.void', { amount, date: date(voidDate, lang) }), t('doc.void'), true))) return;
    if (await action.run((c, o) => c.voidDocument(o, doc.id, voidDate))) setVoiding(false);
  }

  const button = (name: WorkflowAction) => {
    if (name === 'edit') return <Button key={name} kind="secondary" icon="create-outline" label={t('doc.edit')} onPress={() => router.push(`/document/new?id=${doc.id}`)} />;
    if (name === 'void') return voiding ? null : <Button key={name} kind="danger" label={t('doc.void')} onPress={() => setVoiding(true)} />;
    if (name === 'voidResubmit') return null;
    return <Button key={name} haptic kind={name === 'post' || name === 'approve' ? 'primary' : 'secondary'} label={t(`ledger.entry.${name}`)} loading={action.busy} onPress={() => void step(name)} />;
  };

  return (
    <>
      <Card>
        <Pill label={t(documentStatusKey(doc.status))} tone={statusTone(doc.status)} />
        <Text variant="overline" tone="faint">{t(`doc.kind.${doc.kind}`)}</Text>
        <Text variant="display" tabular>{amount}</Text>
        {doc.description ? <Text>{doc.description}</Text> : null}
        <Field label={t('doc.date')} value={date(doc.date, lang)} />
        <Field label={t(`doc.category.${doc.kind}`)} value={accountName(doc.categoryAccountId)} />
        <Field label={t(`doc.payment.${doc.kind}`)} value={accountName(doc.paymentAccountId)} />
        {doc.contact ? <Field label={t('doc.contact')} value={doc.contact.name} /> : null}
        {doc.reference ? <Field label={t('doc.reference')} value={doc.reference} /> : null}
      </Card>

      {doc.possibleDuplicates.length > 0 ? (
        <>
          <Banner message={t('doc.duplicates')} />
          <Card padded={false}>
            {doc.possibleDuplicates.map((d) => (
              <Row key={d.id} title={d.reference ?? (d.description || t(`doc.kind.${d.kind}`))} subtitle={date(d.date, lang)} value={money(d.amount, d.currency, lang)} valueNote={t(documentStatusKey(d.status))} onPress={() => router.push(`/document/${d.id}`)} />
            ))}
          </Card>
        </>
      ) : null}

      <Card padded={false}>
        <Row icon="book-outline" title={t('doc.journal')} divider={false} onPress={() => router.push(`/journal/${doc.journalEntryId}`)} />
      </Card>

      {action.error ? <Banner message={action.error} tone="negative" /> : null}
      {actions.length > 0 ? <View style={{ gap: space.sm }}>{actions.map(button)}</View> : null}

      {voiding && actions.includes('void') ? (
        <Section title={t('doc.void')}>
          <View style={{ padding: space.lg, paddingTop: 0, gap: space.sm }}>
            <DateField label={t('doc.voidDate')} value={voidDate} onChange={setVoidDate} today={organization.today} />
            <Button kind="danger" haptic label={t('doc.void')} loading={action.busy} onPress={() => void voidDocument()} />
            <Button kind="ghost" label={t('m.common.cancel')} onPress={() => setVoiding(false)} />
          </View>
        </Section>
      ) : null}

      <Attachments title={t('doc.attachments')} items={doc.attachments} canUpload={organization.canWrite} upload={(c, o, file, name) => c.uploadAttachment(o, doc.id, file, name)} />
    </>
  );
}
