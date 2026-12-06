// Giriş öncesi ekranların ortak parçaları.
import type { ReactNode } from 'react';
import { Image, View } from 'react-native';
import { useI18n } from '../i18n/index.tsx';
import { Screen, Segmented, space, Text } from '../ui/index.tsx';

export function AuthScreen({ title, body, children }: { title: string; body?: string; children: ReactNode }) {
  const { lang, setLang } = useI18n();
  return (
    <Screen edges={['top', 'bottom']} contentStyle={{ flexGrow: 1, justifyContent: 'center', padding: space.xl, gap: space.lg }}>
      <View style={{ gap: space.md }}>
        <Image source={require('../../assets/splash.png')} style={{ width: 56, height: 56 }} accessibilityIgnoresInvertColors alt="Accrora" />
        <Text variant="display" accessibilityRole="header">{title}</Text>
        {body ? <Text tone="muted">{body}</Text> : null}
      </View>
      {children}
      <View style={{ width: 200, alignSelf: 'center' }}>
        <Segmented value={lang} onChange={setLang} options={[{ value: 'tr', label: 'Türkçe' }, { value: 'en', label: 'English' }]} />
      </View>
    </Screen>
  );
}

export const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
