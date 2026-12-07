// Sorgu durumları: yükleniyor / hata (yeniden dene) / veri. Eski veri varken hata olursa veri kalır, uyarı gösterilir.
import type { ReactNode } from 'react';
import { Alert } from 'react-native';
import type { UseQueryResult } from '@tanstack/react-query';
import { useI18n } from '../i18n/index.tsx';
import { Banner, EmptyState, Skeleton } from './index.tsx';

export function QueryView<T>({ query, children, lines }: { query: UseQueryResult<T>; children: (data: T) => ReactNode; lines?: number }) {
  const { t, errorText } = useI18n();
  if (query.data !== undefined) {
    return (
      <>
        {query.isError ? <Banner message={errorText(query.error)} /> : null}
        {children(query.data)}
      </>
    );
  }
  if (query.isError) {
    return <EmptyState icon="cloud-offline-outline" title={errorText(query.error)} action={t('m.common.retry')} onAction={() => void query.refetch()} />;
  }
  return <Skeleton label={t('m.common.loading')} {...(lines ? { lines } : {})} />;
}

/** Geri alınamayan veya yıkıcı işlemler için onay. */
export function useConfirm() {
  const { t } = useI18n();
  return (title: string, message: string, confirmLabel = t('m.common.confirm'), destructive = false) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(title, message, [
        { text: t('m.common.cancel'), style: 'cancel', onPress: () => resolve(false) },
        { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ], { cancelable: true, onDismiss: () => resolve(false) });
    });
}
