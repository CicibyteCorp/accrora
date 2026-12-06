import { useRouter, type Href } from 'expo-router';
import * as Linking from 'expo-linking';
import { useQuery } from '@tanstack/react-query';
import { APP_VERSION, WEB_URL } from '../../../api/config.ts';
import { useMe, useOrganization } from '../../../api/hooks.ts';
import { useSession } from '../../../api/session.tsx';
import { useI18n } from '../../../i18n/index.tsx';
import { Button, Card, Pill, Row, Screen, SectionHeader, Text, type IconName } from '../../../ui/index.tsx';
import { useConfirm } from '../../../ui/query.tsx';

export default function More() {
  const { t, lang } = useI18n();
  const router = useRouter();
  const confirm = useConfirm();
  const me = useMe();
  const organization = useOrganization();
  const { api, signOut } = useSession();
  const tickets = useQuery({ queryKey: ['support'], queryFn: () => api.client.listSupportTickets() });
  const unread = tickets.data?.items.filter((x) => x.unread).length ?? 0;
  if (!organization) return null;

  const link = (title: string, icon: IconName, href: Href, extra: { subtitle?: string; divider?: boolean; unread?: number } = {}) => (
    <Row
      title={title}
      icon={icon}
      onPress={() => router.push(href)}
      divider={extra.divider ?? true}
      {...(extra.subtitle ? { subtitle: extra.subtitle } : {})}
      {...(extra.unread ? { right: <Pill tone="info" label={t('support.link.unread', { count: extra.unread })} /> } : {})}
    />
  );
  const web = (title: string, path: string, divider = true) => (
    <Row title={title} icon="open-outline" divider={divider} onPress={() => void Linking.openURL(`${WEB_URL}/${lang}/${path}`)} />
  );

  return (
    <Screen refreshing={me.isRefetching} onRefresh={() => { void me.refetch(); void tickets.refetch(); }}>
      {me.data ? (
        <Card>
          <Text variant="heading">{me.data.user.name}</Text>
          <Text tone="muted">{me.data.user.email}</Text>
          <Pill label={t(`role.${organization.role}`)} />
        </Card>
      ) : null}

      <SectionHeader title={t('m.more.company')} />
      <Card padded={false}>
        {link(t('m.title.contacts'), 'people-outline', '/contacts')}
        {link(t('m.title.team'), 'person-add-outline', '/team')}
        {link(t('m.title.company'), 'business-outline', '/company', { subtitle: organization.displayName })}
        {link(t('m.more.switch'), 'swap-horizontal-outline', '/organizations', { divider: false })}
      </Card>

      <SectionHeader title={t('m.more.app')} />
      <Card padded={false}>
        {link(t('m.title.security'), 'shield-checkmark-outline', '/security')}
        {link(t('m.title.settings'), 'settings-outline', '/settings')}
        {link(t('m.title.support'), 'help-buoy-outline', '/support', { divider: false, unread })}
      </Card>

      <SectionHeader title={t('m.more.legal')} />
      <Card padded={false}>
        {web(t('m.more.privacy'), 'privacy')}
        {web(t('m.more.terms'), 'terms', false)}
      </Card>

      <Button
        kind="danger"
        icon="log-out-outline"
        label={t('m.more.signOut')}
        onPress={() => void confirm(t('m.more.signOut'), t('m.more.signOutBody'), t('m.more.signOut'), true).then((ok) => { if (ok) void signOut(); })}
      />
      <Text variant="caption" tone="faint" align="center">{t('m.more.version', { version: APP_VERSION })}</Text>
    </Screen>
  );
}
