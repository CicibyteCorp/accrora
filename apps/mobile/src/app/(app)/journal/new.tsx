import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { balanceSheetTypes } from '../../../../../../packages/core/src/chart.ts';
import type { CreateJournalEntryBody, UpdateJournalEntryBody } from '../../../../../../packages/api-client/src/contract.ts';
import { useOrganization, useOrgMutation, useOrgQuery } from '../../../api/hooks.ts';
import { draftFromLines, emptyLine, idempotencyFor, linesPayload, problems, totals, type DraftLine, type IdempotencyState, type Side } from '../../../features/ledger/entry.ts';
import { useI18n } from '../../../i18n/index.tsx';
import { date as formatDate, isNegative, money } from '../../../lib/format.ts';
import { AmountField, DateField } from '../../../ui/form.tsx';
import { Banner, Button, Card, EmptyState, Field, IconButton, Screen, Segmented, SelectField, space, Text, TextField } from '../../../ui/index.tsx';
import { QueryView, useConfirm } from '../../../ui/query.tsx';

type EntryType = 'standard' | 'opening';

export default function JournalForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const confirm = useConfirm();
  const organization = useOrganization();
  const accounts = useOrgQuery(['accounts'], (client, org) => client.listAccounts(org));
  const settings = useOrgQuery(['ledger-settings'], (client, org) => client.ledgerSettings(org));
  const existing = useOrgQuery(['journal-entry', id], (client, org) => client.getJournalEntry(org, id!), { enabled: !!id });

  const [date, setDate] = useState(organization?.today ?? '');
  const [description, setDescription] = useState('');
  const [entryType, setEntryType] = useState<EntryType>('standard');
  const [lines, setLines] = useState<DraftLine[]>(() => [emptyLine('n1'), emptyLine('n2', 'credit')]);
  const [attempted, setAttempted] = useState<'draft' | 'post' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nextKey = useRef(3);
  const loaded = useRef(false);
  const idempotency = useRef<IdempotencyState | null>(null);

  // Taslak bir kez forma yüklenir; sonraki yenilemeler yazılanı ezmez.
  useEffect(() => {
    const entry = existing.data;
    if (!entry || loaded.current) return;
    loaded.current = true;
    setDate(entry.date);
    setDescription(entry.description);
    setEntryType(entry.entryType === 'opening' ? 'opening' : 'standard');
    setLines(draftFromLines(entry.lines));
  }, [existing.data]);

  const create = useOrgMutation((client, org, body: CreateJournalEntryBody) => client.createJournalEntry(org, body));
  // Güncelleme başarılı olup kesinleştirme reddedilirse hata ayrı döner: taslak kaydedilmiştir.
  const update = useOrgMutation(async (client, org, input: { body: UpdateJournalEntryBody; post: boolean }) => {
    await client.updateJournalEntry(org, id!, input.body);
    if (!input.post) return { postError: null as unknown };
    try {
      await client.entryAction(org, id!, 'post');
      return { postError: null as unknown };
    } catch (error) {
      return { postError: error as unknown };
    }
  });

  if (!organization) return null;
  if (!organization.canWrite) return <Screen><Banner message={t('m.error.forbidden')} /></Screen>;
  if (!accounts.data) return <Screen><QueryView query={accounts}>{() => null}</QueryView></Screen>;
  if (!settings.data) return <Screen><QueryView query={settings}>{() => null}</QueryView></Screen>;
  if (id && !existing.data) return <Screen><QueryView query={existing}>{() => null}</QueryView></Screen>;
  if (id && existing.data && (existing.data.status !== 'draft' || existing.data.source)) {
    return <Screen><Banner message={t(existing.data.status !== 'draft' ? 'm.ledger.notDraft' : 'm.ledger.linkedDraft')} /></Screen>;
  }
  if (accounts.data.length === 0) return <Screen><EmptyState icon="book-outline" title={t('m.ledger.noAccounts')} /></Screen>;

  const currency = settings.data.baseCurrency;
  const options = accounts.data
    .filter((a) => a.status === 'active' && a.subtype !== 'current_earnings' && (entryType === 'standard' || balanceSheetTypes.includes(a.type)))
    .map((a) => ({ value: a.id, label: `${a.code} ${a.name}`, detail: t(`ledger.type.${a.type}`) }));

  const check = problems(date, lines, currency);
  const sum = totals(lines, currency);
  const locked = settings.data.lockedThrough;
  const canPost = !settings.data.requireApproval;

  const patch = (key: string, change: Partial<DraftLine>) => setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l)));

  async function save(post: boolean) {
    setAttempted(post ? 'post' : 'draft');
    setFailure(null);
    if (busy || !(post ? check.postOk : check.draftOk)) return;
    if (post && !(await confirm(t('m.ledger.postTitle'), t('m.ledger.postBody', { date: formatDate(date, lang), amount: money(sum.debit, currency, lang) }), t('ledger.entry.post')))) return;
    setBusy(true);
    try {
      const payload = linesPayload(lines, currency);
      if (id) {
        const { postError } = await update.mutateAsync({ body: { date, description: description.trim(), lines: payload }, post });
        if (postError) setFailure(t('m.ledger.savedNotPosted', { reason: errorText(postError) }));
        else router.back();
      } else {
        const body = { date, description: description.trim(), entryType, lines: payload, post };
        idempotency.current = idempotencyFor(idempotency.current, body, () => Crypto.randomUUID());
        const entry = await create.mutateAsync({ ...body, idempotencyKey: idempotency.current.key });
        router.replace(`/journal/${entry.id}`);
      }
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  const blocker = !attempted ? null
    : !check.draftOk ? t('m.ledger.fixLines')
    : attempted === 'post' && check.tooFewLines ? t('m.ledger.needTwoLines')
    : attempted === 'post' && check.unbalanced ? t('m.ledger.mustBalance')
    : null;
  const gap = isNegative(sum.difference) ? sum.difference.slice(1) : sum.difference;

  return (
    <Screen
      footer={(
        <>
          <Text variant="label" tone={sum.balanced ? 'positive' : 'warning'} align="center" accessibilityLiveRegion="polite" tabular>
            {sum.balanced ? `${t('ledger.entry.balanced')} · ${money(sum.debit, currency, lang)}`
              : check.unbalanced ? t('ledger.entry.difference', { amount: money(gap, currency, lang) })
              : t('m.ledger.fixLines')}
          </Text>
          {blocker ? <Banner message={blocker} /> : null}
          {failure ? <Banner tone="negative" message={failure} /> : null}
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Button kind={canPost ? 'secondary' : 'primary'} disabled={busy} label={t(id ? 'ledger.entry.saveChanges' : 'ledger.entry.saveDraft')} onPress={() => void save(false)} />
            </View>
            {canPost ? <View style={{ flex: 1 }}><Button haptic loading={busy} label={t('ledger.entry.post')} onPress={() => void save(true)} /></View> : null}
          </View>
        </>
      )}
    >
      {locked && date <= locked ? <Banner message={t('m.ledger.lockedThrough', { date: formatDate(locked, lang) })} /> : null}
      <DateField label={t('ledger.journal.date')} value={date} onChange={setDate} today={organization.today} error={check.date ? t('m.common.invalidDate') : null} />
      <TextField label={t('ledger.journal.description')} value={description} onChangeText={setDescription} maxLength={500} />
      {!id ? (
        <Segmented<EntryType>
          value={entryType}
          // Açılış kaydı yalnız bilanço hesaplarını kullanır: tür değişince hesap seçimleri sıfırlanır.
          onChange={(next) => { setEntryType(next); setLines((all) => all.map((l) => ({ ...l, accountId: null }))); }}
          options={[{ value: 'standard', label: t('ledger.entry.standard') }, { value: 'opening', label: t('ledger.entry.opening') }]}
        />
      ) : null}

      {lines.map((line, index) => (
        <Card key={line.key}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text variant="overline" tone="faint">{t('m.ledger.line', { n: index + 1 })}</Text>
            {lines.length > 2 ? <IconButton name="trash-outline" tone="negative" label={`${t('ledger.entry.removeLine')} ${index + 1}`} onPress={() => setLines((all) => all.filter((l) => l.key !== line.key))} /> : null}
          </View>
          <SelectField
            label={t('ledger.entry.account')}
            value={line.accountId}
            options={options}
            onChange={(accountId) => patch(line.key, { accountId })}
            placeholder={t('m.common.choose')}
            searchLabel={t('m.common.search')}
            closeLabel={t('m.common.close')}
            emptyLabel={t('m.common.noResults')}
            error={attempted && check.missingAccount.includes(index) ? t('m.ledger.needAccount') : null}
          />
          <Segmented<Side>
            value={line.side}
            onChange={(side) => patch(line.key, { side })}
            options={[{ value: 'debit', label: t('ledger.entry.debit') }, { value: 'credit', label: t('ledger.entry.credit') }]}
          />
          <AmountField
            label={t('m.common.amount')}
            value={line.amount}
            onChange={(amount) => patch(line.key, { amount })}
            currency={currency}
            error={(attempted || line.amount !== '') && check.badAmount.includes(index) ? t('m.ledger.needAmount') : null}
          />
          <TextField label={t('m.ledger.lineNote')} value={line.description} onChangeText={(value) => patch(line.key, { description: value })} maxLength={300} />
        </Card>
      ))}
      <Button
        kind="secondary"
        icon="add"
        label={t('ledger.entry.addLine')}
        onPress={() => { const key = `n${nextKey.current++}`; setLines((all) => [...all, emptyLine(key, isNegative(sum.difference) ? 'debit' : 'credit')]); }}
      />
      <Card>
        <Field label={t('m.ledger.totalDebit')} value={money(sum.debit, currency, lang)} />
        <Field label={t('m.ledger.totalCredit')} value={money(sum.credit, currency, lang)} />
      </Card>
    </Screen>
  );
}
