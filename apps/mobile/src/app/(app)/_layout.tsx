import { Stack } from 'expo-router';
import { useI18n } from '../../i18n/index.tsx';
import { useColors } from '../../ui/index.tsx';
import { font } from '../../theme/tokens.ts';

/** Başlıklar çeviri anahtarından gelir; yeni bir ekran eklerken buraya da eklenir. */
const titles: Record<string, string> = {
  organizations: 'm.title.organizations',
  'organization-new': 'm.title.organizationNew',
  'account/[id]': 'm.title.account',
  'account/new': 'm.title.accountNew',
  'journal/[id]': 'm.title.entry',
  'journal/new': 'm.title.entryNew',
  'document/[id]': 'm.title.document',
  'document/new': 'm.title.documentNew',
  'invoice/[id]': 'm.title.invoice',
  'invoice/new': 'm.title.invoiceNew',
  contacts: 'm.title.contacts',
  'contact/[id]': 'm.title.contact',
  'report/[name]': 'm.title.report',
  team: 'm.title.team',
  company: 'm.title.company',
  security: 'm.title.security',
  settings: 'm.title.settings',
  'support/index': 'm.title.support',
  'support/new': 'm.title.supportNew',
  'support/[id]': 'm.title.supportTicket',
};

export default function AppLayout() {
  const { t } = useI18n();
  const colors = useColors();
  return (
    <Stack screenOptions={{
      headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false, headerTintColor: colors.text,
      headerTitleStyle: { fontFamily: font.semibold, fontSize: 17 }, contentStyle: { backgroundColor: colors.bg },
    }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Accrora' }} />
      {Object.entries(titles).map(([name, key]) => <Stack.Screen key={name} name={name} options={{ title: t(key) }} />)}
    </Stack>
  );
}
