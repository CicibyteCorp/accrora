// Güvenlik: uygulama kilidi, iki adımlı doğrulama durumu, parola, oturumlar ve hesap silme talebi.
import { useState } from 'react';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WEB_URL } from '../../api/config.ts';
import { useMe } from '../../api/hooks.ts';
import { useSession } from '../../api/session.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { instant } from '../../lib/format.ts';
import { Banner, Button, Card, Pill, Screen, SectionHeader, Text, TextField } from '../../ui/index.tsx';
import { QueryView, useConfirm } from '../../ui/query.tsx';

export function AppLockCard() {
  const { t } = useI18n();
  const { appLock, setAppLock } = useSession();
  const [failed, setFailed] = useState(false);
  const toggle = async () => {
    setFailed(false);
    const ok = await setAppLock(!appLock, t('m.lock.prompt')).catch(() => false);
    setFailed(!ok);
  };
  return (
    <>
      <SectionHeader title={t('m.lock.title')} />
      <Card>
        <Pill tone={appLock ? 'positive' : 'neutral'} label={t(appLock ? 'm.sec.twoFactorOn' : 'm.sec.twoFactorOff')} />
        <Text tone="muted">{t('m.lock.body')}</Text>
        {failed ? <Banner message={t('m.lock.unavailable')} /> : null}
        <Button kind="secondary" icon="finger-print" label={t(appLock ? 'm.lock.off' : 'm.lock.on')} onPress={() => void toggle()} />
      </Card>
    </>
  );
}

export default function Security() {
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const confirm = useConfirm();
  const queries = useQueryClient();
  const me = useMe();
  const { api, organizationId, signOut } = useSession();
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api.client.listSessions() });
  const refresh = () => queries.invalidateQueries({ queryKey: ['sessions'] });

  const revoke = useMutation({ mutationFn: (id: string) => api.client.revokeSession(id), onSettled: refresh });
  const revokeOthers = useMutation({ mutationFn: () => api.client.revokeOtherSessions(), onSettled: refresh });

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [nextError, setNextError] = useState<string | null>(null);
  const password = useMutation({
    mutationFn: () => api.auth.changePassword(current, next),
    onSuccess: () => { setCurrent(''); setNext(''); void refresh(); },
  });

  const deletion = useMutation({
    mutationFn: () => api.client.createSupportTicket({
      type: 'request',
      title: t('m.sec.deletionTitle'),
      description: t('m.sec.deletionText'),
      locale: lang,
      ...(organizationId ? { organizationId } : {}),
    }),
    onSuccess: (ticket) => {
      void queries.invalidateQueries({ queryKey: ['support'] });
      router.push({ pathname: '/support/[id]', params: { id: ticket.id } });
    },
  });

  const changePassword = () => {
    if (next.length < 12) return setNextError(t('m.sec.passwordShort'));
    setNextError(null);
    password.mutate();
  };

  const endSession = async (id: string, isCurrent: boolean) => {
    if (!(await confirm(t('security.sessions.revoke'), t(isCurrent ? 'm.sec.revokeBody' : 'm.sec.revokeOtherBody'), t('security.sessions.revoke'), true))) return;
    if (isCurrent) return void signOut();
    revoke.mutate(id);
  };

  return (
    <Screen refreshing={sessions.isRefetching} onRefresh={() => { void sessions.refetch(); void me.refetch(); }}>
      <AppLockCard />

      <SectionHeader title={t('m.sec.twoFactor')} />
      <Card>
        {me.data ? <Pill tone={me.data.user.twoFactorEnabled ? 'positive' : 'warning'} label={t(me.data.user.twoFactorEnabled ? 'm.sec.twoFactorOn' : 'm.sec.twoFactorOff')} /> : null}
        <Button kind="secondary" icon="open-outline" label={t('m.sec.twoFactorWeb')} onPress={() => void Linking.openURL(`${WEB_URL}/${lang}/account/security`)} />
      </Card>

      <SectionHeader title={t('m.sec.password')} />
      <Card>
        <TextField label={t('m.sec.currentPassword')} value={current} onChangeText={setCurrent} secure revealLabel={t('m.common.showPassword')} autoCapitalize="none" autoComplete="current-password" />
        <TextField label={t('m.sec.newPassword')} value={next} onChangeText={setNext} secure revealLabel={t('m.common.showPassword')} autoCapitalize="none" autoComplete="new-password" hint={t('m.sec.passwordHint')} error={nextError} />
        {password.error ? <Banner tone="negative" message={errorText(password.error)} /> : null}
        {password.isSuccess ? <Banner tone="positive" icon="checkmark-circle-outline" message={t('m.sec.passwordChanged')} /> : null}
        <Button label={t('m.sec.password')} loading={password.isPending} disabled={!current || !next} onPress={changePassword} />
      </Card>

      <SectionHeader title={t('security.sessions.title')} />
      {revoke.error || revokeOthers.error ? <Banner tone="negative" message={errorText(revoke.error ?? revokeOthers.error)} /> : null}
      <QueryView query={sessions} lines={2}>
        {(data) => (
          <>
            {data.sessions.map((s) => (
              <Card key={s.id}>
                {s.current ? <Pill tone="positive" label={t('security.sessions.current')} /> : null}
                <Text variant="bodyStrong" numberOfLines={3}>{s.userAgent ?? t('security.sessions.unknownDevice')}</Text>
                <Text variant="caption" tone="muted">{t('security.sessions.lastActive', { date: instant(s.lastActiveAt, lang, me.data?.organizations.find((o) => o.id === organizationId)?.timezone ?? 'UTC') })}</Text>
                {s.ipAddress ? <Text variant="caption" tone="faint">{s.ipAddress}</Text> : null}
                <Button kind="ghost" label={t('security.sessions.revoke')} onPress={() => void endSession(s.id, s.current)} />
              </Card>
            ))}
            {data.sessions.length > 1 ? (
              <Button
                kind="secondary"
                label={t('security.sessions.revokeOthers')}
                loading={revokeOthers.isPending}
                onPress={() => void confirm(t('security.sessions.revokeOthers'), t('m.sec.revokeAllBody'), t('security.sessions.revokeOthers'), true).then((ok) => { if (ok) revokeOthers.mutate(); })}
              />
            ) : null}
          </>
        )}
      </QueryView>

      <SectionHeader title={t('m.sec.deletion')} />
      <Card>
        <Text tone="muted">{t('m.sec.deletionBody')}</Text>
        {deletion.error ? <Banner tone="negative" message={errorText(deletion.error)} /> : null}
        <Button
          kind="danger"
          label={t('m.sec.deletionAction')}
          loading={deletion.isPending}
          onPress={() => void confirm(t('m.sec.deletionTitle'), t('m.sec.deletionBody'), t('m.sec.deletionAction'), true).then((ok) => { if (ok) deletion.mutate(); })}
        />
      </Card>
    </Screen>
  );
}
