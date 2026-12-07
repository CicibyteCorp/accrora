import { useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
// Ağırlıklar tek tek alınır: paket kökünden almak 18 yazı tipinin hepsini uygulamaya koyar.
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { useFonts } from 'expo-font';
import { QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createQueryClient } from '../api/query.ts';
import { SessionProvider, useSession } from '../api/session.tsx';
import { I18nProvider } from '../i18n/index.tsx';
import { ThemeProvider, useColors } from '../ui/index.tsx';
import { font } from '../theme/tokens.ts';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [client] = useState(createQueryClient);
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  if (!fontsLoaded && !fontError) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={client}>
          <ThemeProvider>
            <I18nProvider>
              <SessionProvider>
                <Navigator />
              </SessionProvider>
            </I18nProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Navigator() {
  const { status } = useSession();
  const colors = useColors();
  // "auto" açık temalı giriş ekranında beyaz saat/pil çizdi; renk açıkça verilir.
  const bar = useColorScheme() === 'dark' ? 'light' : 'dark';
  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync();
  }, [status]);
  if (status === 'loading') return null;
  return (
    <>
      <StatusBar style={bar} />
      <Stack screenOptions={{
        statusBarStyle: bar, headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false, headerTintColor: colors.text,
        headerTitleStyle: { fontFamily: font.semibold, fontSize: 17 }, contentStyle: { backgroundColor: colors.bg },
      }}>
        <Stack.Protected guard={status === 'signed-out'}>
          <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={status === 'locked'}>
          <Stack.Screen name="lock" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={status === 'signed-in'}>
          <Stack.Screen name="(app)" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
    </>
  );
}
