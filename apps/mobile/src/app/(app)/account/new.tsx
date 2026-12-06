import { useState } from 'react';
import { useRouter } from 'expo-router';
import { accountSubtypes, accountTypes, type AccountType } from '../../../../../../packages/core/src/chart.ts';
import { useOrganization, useOrgMutation } from '../../../api/hooks.ts';
import { useI18n } from '../../../i18n/index.tsx';
import { Banner, Button, Screen, SelectField, TextField } from '../../../ui/index.tsx';

const CODE = /^[0-9A-Za-z.-]{1,20}$/;

export default function NewAccount() {
  const { t, errorText } = useI18n();
  const router = useRouter();
  const organization = useOrganization();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('expense');
  const [subtype, setSubtype] = useState<string>(accountSubtypes.expense[0]!);
  const [description, setDescription] = useState('');
  const [attempted, setAttempted] = useState(false);
  const create = useOrgMutation((client, id, _: null) => client.createAccount(id, {
    code: code.trim(), name: name.trim(), type, subtype, ...(description.trim() ? { description: description.trim() } : {}),
  }));

  if (!organization) return null;
  if (!organization.canWrite) return <Screen><Banner message={t('m.error.forbidden')} /></Screen>;

  function save() {
    setAttempted(true);
    if (!CODE.test(code.trim()) || !name.trim() || create.isPending) return;
    create.mutate(null, { onSuccess: (account) => router.replace(`/account/${account.id}`) });
  }

  const select = { placeholder: t('m.common.choose'), searchLabel: t('m.common.search'), closeLabel: t('m.common.close'), emptyLabel: t('m.common.noResults') };
  return (
    <Screen footer={<Button label={t('ledger.account.create')} loading={create.isPending} onPress={save} />}>
      {create.isError ? <Banner tone="negative" message={errorText(create.error)} /> : null}
      <TextField label={t('ledger.account.code')} value={code} onChangeText={setCode} maxLength={20} autoCapitalize="characters" autoCorrect={false} hint={t('m.ledger.codeHint')} error={attempted && !CODE.test(code.trim()) ? t('m.ledger.invalidCode') : null} />
      <TextField label={t('ledger.account.name')} value={name} onChangeText={setName} maxLength={200} error={attempted && !name.trim() ? t('m.common.required') : null} />
      <SelectField
        {...select}
        label={t('ledger.account.type')}
        value={type}
        options={accountTypes.map((value) => ({ value, label: t(`ledger.type.${value}`) }))}
        onChange={(value) => { setType(value as AccountType); setSubtype(accountSubtypes[value as AccountType][0]!); }}
      />
      <SelectField
        {...select}
        label={t('ledger.account.subtype')}
        value={subtype}
        options={accountSubtypes[type].map((value) => ({ value, label: t(`subtype.${value}`) }))}
        onChange={setSubtype}
      />
      <TextField label={`${t('m.common.description')} (${t('m.common.optional')})`} value={description} onChangeText={setDescription} maxLength={500} multiline />
    </Screen>
  );
}
