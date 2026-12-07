// Gelir/gider, fatura ve cari ekranlarının ortak parçaları.
import { useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import * as Crypto from 'expo-crypto';
import type { Account, AttachmentInfo } from '../../../../../packages/api-client/src/contract.ts';
import type { AccroraClient } from '../../../../../packages/api-client/src/index.ts';
import { useOrgMutation } from '../../api/hooks.ts';
import { useSession } from '../../api/session.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { asBlob, MAX_ATTACHMENT_BYTES, pickFile, shareDownload, takePhoto, type PickedFile } from '../../lib/files.ts';
import { Banner, Button, Card, Row, SelectField, Text, space, type Option } from '../../ui/index.tsx';
import { createIdempotency } from './logic.ts';

type Task = (client: AccroraClient, organizationId: string) => Promise<unknown>;

/** Sunucu işlemi: aynı anda yalnız biri (çift dokunuş ikinci kaydı oluşturmaz); hata ekranda gösterilir. */
export function useAction() {
  const { errorText } = useI18n();
  const mutation = useOrgMutation((client, organizationId, task: Task) => task(client, organizationId));
  const locked = useRef(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy: mutation.isPending,
    error,
    setError,
    async run<T>(task: (client: AccroraClient, organizationId: string) => Promise<T>): Promise<{ value: T } | null> {
      if (locked.current) return null;
      locked.current = true;
      setError(null);
      try {
        return { value: await mutation.mutateAsync(task) as T };
      } catch (e) {
        setError(errorText(e));
        return null;
      } finally {
        locked.current = false;
      }
    },
  };
}

export function useIdempotency() {
  const [keys] = useState(() => createIdempotency(() => Crypto.randomUUID()));
  return keys;
}

export function Select({ label, value, options, onChange, error }: { label: string; value: string | null; options: Option[]; onChange: (v: string) => void; error?: string | null }) {
  const { t } = useI18n();
  return (
    <SelectField
      label={label} value={value} options={options} onChange={onChange} error={error ?? null}
      placeholder={t('m.common.choose')} searchLabel={t('m.common.search')} closeLabel={t('m.common.close')} emptyLabel={t('m.common.noResults')}
    />
  );
}

export const accountOptions = (accounts: Account[]): Option[] => accounts.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }));

/** Ek listesi: indirip paylaşma; yazma yetkisi varsa kamera veya dosyadan yükleme. */
export function Attachments({ title, items, canUpload, upload }: {
  title: string; items: AttachmentInfo[]; canUpload: boolean;
  upload: (client: AccroraClient, organizationId: string, file: Blob, name: string) => Promise<unknown>;
}) {
  const { t, errorText } = useI18n();
  const { api, organizationId } = useSession();
  const action = useAction();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function add(source: () => Promise<PickedFile | 'denied' | null>) {
    setProblem(null);
    try {
      const picked = await source();
      if (picked === null) return;
      if (picked === 'denied') { setProblem(t('m.commerce.cameraDenied')); return; }
      if (picked.size !== null && picked.size > MAX_ATTACHMENT_BYTES) { setProblem(t('m.commerce.fileTooLarge')); return; }
      await action.run((client, org) => upload(client, org, asBlob(picked), picked.name));
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  async function open(a: AttachmentInfo) {
    setProblem(null);
    setDownloading(a.id);
    try {
      await shareDownload(api, api.client.attachmentUrl(organizationId!, a.id), a.name, a.contentType);
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <Card padded={false}>
      <Text variant="heading" accessibilityRole="header" style={{ padding: space.lg, paddingBottom: space.sm }}>{title}</Text>
      {items.length === 0 ? <Text tone="muted" style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>{t('doc.attachments.empty')}</Text> : null}
      {items.map((a) => (
        <Row
          key={a.id} icon={a.contentType === 'application/pdf' ? 'document-outline' : 'image-outline'}
          title={a.name} subtitle={`${Math.ceil(a.size / 1024)} KB${downloading === a.id ? ` · ${t('m.common.loading')}` : ''}`}
          accessibilityLabel={`${t('m.commerce.share')}: ${a.name}`}
          onPress={() => { if (!downloading) void open(a); }}
        />
      ))}
      {problem || action.error ? <View style={{ padding: space.lg, paddingBottom: 0 }}><Banner message={problem ?? action.error!} tone="negative" /></View> : null}
      {canUpload ? (
        <View style={{ padding: space.lg, gap: space.sm }}>
          <Button kind="secondary" icon="camera-outline" label={t('m.commerce.takePhoto')} loading={action.busy} onPress={() => void add(takePhoto)} />
          <Button kind="ghost" icon="attach-outline" label={t('m.commerce.chooseFile')} disabled={action.busy} onPress={() => void add(pickFile)} />
          <Text variant="caption" tone="faint">{t('m.commerce.fileHint')}</Text>
        </View>
      ) : null}
    </Card>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card padded={false}>
      <Text variant="heading" accessibilityRole="header" style={{ padding: space.lg, paddingBottom: space.sm }}>{title}</Text>
      {children}
    </Card>
  );
}
