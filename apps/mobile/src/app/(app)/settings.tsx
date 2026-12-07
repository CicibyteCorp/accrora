import { useI18n } from '../../i18n/index.tsx';
import { Card, Screen, SectionHeader, Segmented } from '../../ui/index.tsx';
import { AppLockCard } from './security.tsx';

export default function Settings() {
  const { t, lang, setLang } = useI18n();
  return (
    <Screen>
      <SectionHeader title={t('m.settings.language')} />
      <Card>
        <Segmented value={lang} onChange={setLang} options={[{ value: 'tr', label: t('m.company.language.tr') }, { value: 'en', label: t('m.company.language.en') }]} />
      </Card>
      <AppLockCard />
    </Screen>
  );
}
