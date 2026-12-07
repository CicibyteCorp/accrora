import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMe } from '../../api/hooks.ts';
import { useSession } from '../../api/session.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { countryName } from '../../lib/countries.ts';
import { Button, Card, EmptyState, Pill, Row, Screen, Text } from '../../ui/index.tsx';
import { QueryView } from '../../ui/query.tsx';

export default function Organizations() {
  const me = useMe();
  const { organizationId, selectOrganization, signOut } = useSession();
  const { t, lang } = useI18n();
  const router = useRouter();

  const open = (id: string) => {
    selectOrganization(id);
    router.replace('/');
  };

  return (
    <Screen refreshing={me.isRefetching} onRefresh={() => void me.refetch()}>
      <Text tone="muted">{t('m.org.lead')}</Text>
      <QueryView query={me}>
        {(data) => (data.organizations.length === 0 ? (
          <EmptyState icon="business-outline" title={t('org.list.empty')} body={t('m.org.emptyBody')} />
        ) : (
          <Card padded={false}>
            {data.organizations.map((o, i) => (
              <Row
                key={o.id}
                icon="business-outline"
                title={o.displayName}
                subtitle={[o.country ? countryName(o.country, lang) : null, o.baseCurrency, t(`role.${o.role}`)].filter(Boolean).join(' · ')}
                onPress={() => open(o.id)}
                divider={i < data.organizations.length - 1}
                {...(o.id === organizationId ? { right: <Pill tone="positive" label={t('m.org.current')} /> } : {})}
              />
            ))}
          </Card>
        ))}
      </QueryView>
      <View>
        <Button icon="add" label={t('m.org.new')} onPress={() => router.push('/organization-new')} />
      </View>
      <Button kind="ghost" label={t('m.auth.signOut')} onPress={() => void signOut()} />
    </Screen>
  );
}
