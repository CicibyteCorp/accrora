import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SUPPORT_TYPES, type SupportType } from '../../../../../../packages/core/src/support.ts';
import { useSession } from '../../../api/session.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { Banner, Button, Screen, SelectField, Text, TextField } from '../../../ui/index.tsx';

export default function SupportNew() {
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const queries = useQueryClient();
  const { api, organizationId } = useSession();
  const [type, setType] = useState<SupportType>('question');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [touched, setTouched] = useState(false);
  const create = useMutation({
    mutationFn: () => api.client.createSupportTicket({
      type, title: title.trim(), description: description.trim(), locale: lang,
      ...(organizationId ? { organizationId } : {}),
    }),
    onSuccess: (ticket) => {
      void queries.invalidateQueries({ queryKey: ['support'] });
      router.replace({ pathname: '/support/[id]', params: { id: ticket.id } });
    },
  });
  const submit = () => {
    setTouched(true);
    if (title.trim() && description.trim()) create.mutate();
  };
  return (
    <Screen footer={<Button label={t('support.new.submit')} loading={create.isPending} disabled={create.isSuccess} onPress={submit} />}>
      <Text tone="muted">{t('support.new.lead')}</Text>
      <SelectField
        label={t('support.field.type')}
        value={type}
        onChange={(v) => setType(v as SupportType)}
        options={SUPPORT_TYPES.map((v) => ({ value: v, label: t(`support.type.${v}`) }))}
        placeholder={t('m.common.choose')}
        searchLabel={t('m.common.search')}
        closeLabel={t('m.common.close')}
        emptyLabel={t('m.common.noResults')}
      />
      <TextField label={t('support.field.title')} value={title} onChangeText={setTitle} maxLength={200} error={touched && !title.trim() ? t('m.common.required') : null} />
      <TextField label={t('support.field.description')} value={description} onChangeText={setDescription} multiline maxLength={10_000} error={touched && !description.trim() ? t('m.common.required') : null} />
      <Banner tone="info" icon="information-circle-outline" message={t('m.sup.context')} />
      {create.error ? <Banner tone="negative" message={errorText(create.error)} /> : null}
    </Screen>
  );
}
