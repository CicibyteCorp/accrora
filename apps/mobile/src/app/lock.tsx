import { useEffect } from 'react';
import { View } from 'react-native';
import { useSession } from '../api/session.tsx';
import { useI18n } from '../i18n/index.tsx';
import { Button, EmptyState, Screen, space } from '../ui/index.tsx';

export default function Lock() {
  const { unlock, signOut } = useSession();
  const { t } = useI18n();
  useEffect(() => {
    void unlock(t('m.auth.unlockPrompt'));
    // Yalnız ekran açılırken bir kez sorulur; sonrası düğmeyle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Screen scroll={false} edges={['top', 'bottom']} contentStyle={{ justifyContent: 'center' }}>
      <EmptyState icon="lock-closed-outline" title={t('m.auth.locked')} body={t('m.auth.lockedBody')} />
      <View style={{ gap: space.sm }}>
        <Button label={t('m.auth.unlock')} icon="finger-print" onPress={() => void unlock(t('m.auth.unlockPrompt'))} />
        <Button kind="ghost" label={t('m.auth.signOut')} onPress={() => void signOut()} />
      </View>
    </Screen>
  );
}
