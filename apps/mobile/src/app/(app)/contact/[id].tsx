// Cari kart: yeni ('new') veya düzenleme; arşivleme.
import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import type { Contact } from '../../../../../../packages/api-client/src/contract.ts';
import { useOrganization, useOrgQuery } from '../../../api/hooks.ts';
import { Select, useAction } from '../../../features/commerce/ui.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { Banner, Button, Card, EmptyState, Field, Screen, TextField } from '../../../ui/index.tsx';
import { QueryView, useConfirm } from '../../../ui/query.tsx';

export default function ContactScreen() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind?: string }>();
  const isNew = id === 'new';
  const { t } = useI18n();
  const organization = useOrganization();
  const query = useOrgQuery(['contacts'], (c, o) => c.listContacts(o), { enabled: !isNew });
  const canWrite = organization?.canWrite ?? false;

  return (
    <Screen>
      <Stack.Screen options={{ title: t(isNew ? 'm.commerce.newContact' : 'm.title.contact') }} />
      {isNew ? (
        canWrite ? <Form contact={null} initialKind={kind === 'customer' ? 'customer' : 'vendor'} /> : <Banner message={t('m.error.forbidden')} />
      ) : (
        <QueryView query={query}>
          {(list) => {
            const contact = list.find((c) => c.id === id);
            if (!contact) return <EmptyState icon="person-outline" title={t('m.error.not_found')} />;
            return canWrite ? <Form key={contact.id} contact={contact} initialKind={contact.kind} /> : <ReadOnly contact={contact} />;
          }}
        </QueryView>
      )}
    </Screen>
  );
}

function ReadOnly({ contact }: { contact: Contact }) {
  const { t } = useI18n();
  return (
    <Card>
      <Field label={t('contact.name')} value={contact.name} />
      <Field label={t('contact.kind')} value={t(`contact.kind.${contact.kind}`)} />
      {contact.email ? <Field label={t('contact.email')} value={contact.email} /> : null}
      {contact.taxId ? <Field label={t('m.commerce.taxId')} value={contact.taxId} /> : null}
      {contact.notes ? <Field label={t('m.commerce.notes')} value={contact.notes} /> : null}
    </Card>
  );
}

function Form({ contact, initialKind }: { contact: Contact | null; initialKind: Contact['kind'] }) {
  const { t } = useI18n();
  const router = useRouter();
  const confirm = useConfirm();
  const action = useAction();
  const [name, setName] = useState(contact?.name ?? '');
  const [kind, setKind] = useState<Contact['kind']>(initialKind);
  const [email, setEmail] = useState(contact?.email ?? '');
  const [taxId, setTaxId] = useState(contact?.taxId ?? '');
  const [notes, setNotes] = useState(contact?.notes ?? '');
  const [tried, setTried] = useState(false);
  const errors = {
    name: name.trim() ? null : t('m.common.required'),
    email: !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? null : t('m.commerce.invalidEmail'),
  };

  async function save() {
    setTried(true);
    if (errors.name || errors.email) return;
    const result = await action.run((c, o): Promise<Contact> => (contact
      ? c.updateContact(o, contact.id, { name: name.trim(), kind, email: email.trim() || null, taxId: taxId.trim() || null, notes: notes || null })
      : c.createContact(o, {
        name: name.trim(), kind,
        ...(email.trim() ? { email: email.trim() } : {}), ...(taxId.trim() ? { taxId: taxId.trim() } : {}), ...(notes ? { notes } : {}),
      })));
    if (result) router.back();
  }

  async function archive() {
    const archived = contact!.status === 'active';
    const label = t(archived ? 'ledger.account.archive' : 'ledger.account.unarchive');
    if (!(await confirm(label, contact!.name, label, archived))) return;
    if (await action.run((c, o) => c.archiveContact(o, contact!.id, archived))) router.back();
  }

  return (
    <>
      <TextField label={t('contact.name')} value={name} onChangeText={setName} maxLength={200} error={tried ? errors.name : null} />
      <Select label={t('contact.kind')} value={kind} options={(['vendor', 'customer', 'both'] as const).map((k) => ({ value: k, label: t(`contact.kind.${k}`) }))} onChange={(v) => setKind(v as Contact['kind'])} />
      <TextField label={`${t('contact.email')} (${t('m.common.optional')})`} value={email} onChangeText={setEmail} maxLength={320} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} error={tried ? errors.email : null} />
      <TextField label={`${t('m.commerce.taxId')} (${t('m.common.optional')})`} value={taxId} onChangeText={setTaxId} maxLength={50} />
      <TextField label={`${t('m.commerce.notes')} (${t('m.common.optional')})`} value={notes} onChangeText={setNotes} maxLength={1000} multiline />
      {action.error ? <Banner message={action.error} tone="negative" /> : null}
      <Button haptic label={t(contact ? 'm.common.save' : 'contact.create')} loading={action.busy} onPress={() => void save()} />
      {contact ? <Button kind={contact.status === 'active' ? 'danger' : 'secondary'} label={t(contact.status === 'active' ? 'ledger.account.archive' : 'ledger.account.unarchive')} disabled={action.busy} onPress={() => void archive()} /> : null}
    </>
  );
}
