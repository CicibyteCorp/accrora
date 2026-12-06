import { useEffect, useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { userReplyStatus } from '../../../../../../packages/core/src/support.ts';
import { useOrganization } from '../../../api/hooks.ts';
import { useSession } from '../../../api/session.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { shareDownload } from '../../../lib/files.ts';
import { instant } from '../../../lib/format.ts';
import { Banner, Button, Card, Pill, Row, Screen, SectionHeader, Text, TextField } from '../../../ui/index.tsx';
import { QueryView } from '../../../ui/query.tsx';

export default function SupportTicketScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang, errorText } = useI18n();
  const queries = useQueryClient();
  const organization = useOrganization();
  const { api } = useSession();
  const ticket = useQuery({ queryKey: ['support', id], queryFn: () => api.client.getSupportTicket(id) });
  const [reply, setReply] = useState('');
  const [shareError, setShareError] = useState<unknown>(null);
  const refresh = () => queries.invalidateQueries({ queryKey: ['support'] });

  const unread = ticket.data?.unread;
  useEffect(() => {
    if (!unread) return;
    void api.client.markSupportRead(id).then(() => queries.invalidateQueries({ queryKey: ['support'] })).catch(() => {});
  }, [unread, id, api, queries]);

  const send = useMutation({
    mutationFn: () => api.client.replySupportTicket(id, reply.trim()),
    onSuccess: () => setReply(''),
    onSettled: refresh,
  });
  const upload = useMutation({
    mutationFn: (file: { uri: string; name: string }) => api.client.uploadSupportAttachment(id, new File(file.uri) as unknown as Blob, file.name),
    onSettled: refresh,
  });

  const addImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset) upload.mutate({ uri: asset.uri, name: asset.fileName ?? 'image.jpg' });
  };
  const zone = organization?.timezone ?? 'UTC';

  return (
    <Screen refreshing={ticket.isRefetching} onRefresh={() => void ticket.refetch()}>
      <QueryView query={ticket}>
        {(data) => {
          const closed = userReplyStatus(data.status) === null;
          return (
            <>
              <Stack.Screen options={{ title: `#${data.number}` }} />
              <Text variant="title">{data.title}</Text>
              <Pill tone="info" label={`${t(`support.type.${data.type}`)} · ${t(`support.status.${data.status}`)}`} />
              {data.messages.map((message) => (
                <Card key={message.id}>
                  <Text variant="label" tone={message.author === 'support' ? 'accent' : 'muted'}>
                    {t(message.author === 'support' ? 'm.sup.team' : 'm.sup.you')} · {instant(message.createdAt, lang, zone)}
                  </Text>
                  <Text selectable>{message.body}</Text>
                </Card>
              ))}

              <SectionHeader title={t('m.sup.attachments')} />
              {data.attachments.length ? (
                <Card padded={false}>
                  {data.attachments.map((a) => (
                    <Row
                      key={a.id}
                      icon="attach-outline"
                      title={a.name}
                      onPress={() => {
                        setShareError(null);
                        void shareDownload(api, api.client.supportAttachmentUrl(id, a.id), a.name, a.contentType).catch(setShareError);
                      }}
                    />
                  ))}
                </Card>
              ) : null}
              {shareError ? <Banner tone="negative" message={errorText(shareError)} /> : null}
              {upload.error ? <Banner tone="negative" message={errorText(upload.error)} /> : null}

              {closed ? <Banner tone="info" message={t('m.sup.closed')} /> : (
                <>
                  <Button kind="secondary" icon="image-outline" label={t('m.sup.addImage')} loading={upload.isPending} onPress={() => void addImage()} />
                  <TextField label={t('m.sup.reply')} value={reply} onChangeText={setReply} multiline maxLength={10_000} />
                  {send.error ? <Banner tone="negative" message={errorText(send.error)} /> : null}
                  <Button label={t('m.sup.send')} icon="send" loading={send.isPending} disabled={!reply.trim()} onPress={() => send.mutate()} />
                </>
              )}
            </>
          );
        }}
      </QueryView>
    </Screen>
  );
}
