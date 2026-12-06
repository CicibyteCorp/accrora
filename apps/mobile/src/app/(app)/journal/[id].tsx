import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { difference, splitAmount } from '../../../../../../packages/core/src/amount.ts';
import type { JournalEntry } from '../../../../../../packages/api-client/src/contract.ts';
import { useOrganization, useOrgMutation, useOrgQuery } from '../../../api/hooks.ts';
import { entryTone } from '../../../features/ledger/ui.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { isDate } from '../../../lib/dates.ts';
import { date as formatDate, instant, money } from '../../../lib/format.ts';
import { DateField } from '../../../ui/form.tsx';
import { Banner, Button, Card, Field, Pill, Row, Screen, SectionHeader, Sheet, space, Text } from '../../../ui/index.tsx';
import { QueryView, useConfirm } from '../../../ui/query.tsx';

type Action = 'submit' | 'approve' | 'reject' | 'post';

function sides(entry: JournalEntry) {
  const amounts = entry.lines.map((l) => l.amount);
  return {
    debit: difference(amounts.filter((a) => !a.startsWith('-')), entry.currency) ?? '0',
    credit: difference(amounts.filter((a) => a.startsWith('-')).map((a) => a.slice(1)), entry.currency) ?? '0',
  };
}

export default function JournalDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const confirm = useConfirm();
  const organization = useOrganization();
  const query = useOrgQuery(['journal-entry', id], (client, org) => client.getJournalEntry(org, id));
  const settings = useOrgQuery(['ledger-settings'], (client, org) => client.ledgerSettings(org));
  const act = useOrgMutation((client, org, action: Action) => client.entryAction(org, id, action));
  const remove = useOrgMutation((client, org, _: null) => client.deleteJournalEntry(org, id));
  const reverse = useOrgMutation((client, org, date: string) => client.reverseJournalEntry(org, id, date));
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reverseDate, setReverseDate] = useState('');
  const busy = act.isPending || remove.isPending || reverse.isPending;
  const failure = act.error ?? remove.error ?? reverse.error;

  if (!organization) return null;

  function start() {
    act.reset();
    remove.reset();
    reverse.reset();
  }

  async function run(entry: JournalEntry, action: Action) {
    if (action === 'post') {
      const body = t('m.ledger.postBody', { date: formatDate(entry.date, lang), amount: money(sides(entry).debit, entry.currency, lang) });
      if (!(await confirm(t('m.ledger.postTitle'), body, t('ledger.entry.post')))) return;
    }
    if (action === 'approve' && !(await confirm(t('m.ledger.approveTitle'), entry.description, t('ledger.entry.approve')))) return;
    if (action === 'reject' && !(await confirm(t('m.ledger.rejectTitle'), entry.description, t('ledger.entry.reject')))) return;
    start();
    act.mutate(action);
  }

  async function onDelete() {
    if (!(await confirm(t('m.ledger.deleteTitle'), t('m.ledger.deleteBody'), t('ledger.entry.delete'), true))) return;
    start();
    remove.mutate(null, { onSuccess: () => router.back() });
  }

  async function onReverse() {
    const date = reverseDate;
    setReverseOpen(false);
    if (!(await confirm(t('m.ledger.reverseTitle'), t('m.ledger.reverseBody', { date: formatDate(date, lang) }), t('ledger.entry.reverse'), true))) return;
    start();
    reverse.mutate(date, { onSuccess: (created) => router.replace(`/journal/${created.id}`) });
  }

  return (
    <Screen refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
      <QueryView query={query}>
        {(entry) => {
          const { debit, credit } = sides(entry);
          const { canWrite, canApprove, timezone } = organization;
          return (
            <>
              <Card>
                <Pill label={t(`ledger.status.${entry.status}`)} tone={entryTone[entry.status] ?? 'neutral'} />
                <Text variant="title">{entry.description || (entry.entryType === 'opening' ? t('ledger.entry.opening') : t('m.title.entry'))}</Text>
                {entry.number ? <Field label={t('ledger.journal.number')} value={entry.number} /> : null}
                <Field label={t('ledger.journal.date')} value={formatDate(entry.date, lang)} />
                {entry.entryType === 'opening' ? <Field label={t('ledger.entry.kind')} value={t('ledger.entry.opening')} /> : null}
                {entry.postedAt ? <Field label={t('ledger.status.posted')} value={instant(entry.postedAt, lang, timezone)} /> : null}
              </Card>
              {entry.reversalOf ? <Button kind="secondary" label={t('m.ledger.openOriginal')} onPress={() => router.push(`/journal/${entry.reversalOf}`)} /> : null}
              {entry.reversedBy ? <Button kind="secondary" label={t('m.ledger.openReversal')} onPress={() => router.push(`/journal/${entry.reversedBy}`)} /> : null}

              <SectionHeader title={t('ledger.entry.account')} />
              <Card padded={false}>
                {entry.lines.map((line) => {
                  const side = splitAmount(line.amount);
                  return (
                    <Row
                      key={line.id}
                      title={`${line.accountCode} ${line.accountName}`}
                      {...(line.description ? { subtitle: line.description } : {})}
                      value={money(side.debit || side.credit, entry.currency, lang)}
                      valueNote={t(side.debit ? 'ledger.entry.debit' : 'ledger.entry.credit')}
                      onPress={() => router.push(`/account/${line.accountId}`)}
                    />
                  );
                })}
              </Card>
              <Card>
                <Field label={t('m.ledger.totalDebit')} value={money(debit, entry.currency, lang)} />
                <Field label={t('m.ledger.totalCredit')} value={money(credit, entry.currency, lang)} />
              </Card>

              {entry.status === 'posted' ? <Banner tone="info" icon="lock-closed-outline" message={t('ledger.entry.immutable')} /> : null}
              {failure ? <Banner tone="negative" message={errorText(failure)} /> : null}

              <View style={{ gap: space.sm }}>
                {canWrite && entry.status === 'draft' ? (
                  <>
                    {settings.data && !settings.data.requireApproval ? <Button haptic disabled={busy} loading={act.isPending && act.variables === 'post'} label={t('ledger.entry.post')} onPress={() => void run(entry, 'post')} /> : null}
                    <Button kind={settings.data?.requireApproval ? 'primary' : 'secondary'} disabled={busy} label={t('ledger.entry.submit')} onPress={() => void run(entry, 'submit')} />
                    <Button kind="secondary" disabled={busy} label={t('ledger.entry.edit')} onPress={() => router.push(`/journal/new?id=${entry.id}`)} />
                    <Button kind="danger" disabled={busy} loading={remove.isPending} label={t('ledger.entry.delete')} onPress={() => void onDelete()} />
                  </>
                ) : null}
                {canApprove && entry.status === 'pending_approval' ? (
                  <>
                    <Button haptic disabled={busy} label={t('ledger.entry.approve')} onPress={() => void run(entry, 'approve')} />
                    <Button kind="secondary" disabled={busy} label={t('ledger.entry.reject')} onPress={() => void run(entry, 'reject')} />
                  </>
                ) : null}
                {canWrite && entry.status === 'approved' ? (
                  <Button haptic disabled={busy} loading={act.isPending} label={t('ledger.entry.post')} onPress={() => void run(entry, 'post')} />
                ) : null}
                {canWrite && entry.status === 'posted' && !entry.reversedBy ? (
                  <Button kind="danger" disabled={busy} loading={reverse.isPending} label={t('ledger.entry.reverse')} onPress={() => { setReverseDate(organization.today); setReverseOpen(true); }} />
                ) : null}
              </View>
            </>
          );
        }}
      </QueryView>
      <Sheet visible={reverseOpen} onClose={() => setReverseOpen(false)} title={t('ledger.entry.reverse')} closeLabel={t('m.common.close')}>
        <View style={{ padding: space.lg, gap: space.md }}>
          <DateField label={t('ledger.entry.reverseDate')} value={reverseDate} onChange={setReverseDate} today={organization.today} error={isDate(reverseDate) ? null : t('m.common.invalidDate')} />
          <Button disabled={!isDate(reverseDate)} label={t('ledger.entry.reverse')} onPress={() => void onReverse()} />
        </View>
      </Sheet>
    </Screen>
  );
}
