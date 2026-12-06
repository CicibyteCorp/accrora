import type { ExpoConfig } from 'expo/config';

// Ortam değişkenleri eas.json profillerinden veya derleme komutundan gelir; kaynakta adres ve sır yoktur.
const env = process.env.APP_ENV ?? 'development';
const apiUrl = process.env.EXPO_PUBLIC_API_URL;
if (env === 'production' && !apiUrl?.startsWith('https://')) {
  throw new Error('production build needs an https EXPO_PUBLIC_API_URL');
}

const config: ExpoConfig = {
  name: env === 'production' ? 'Accrora' : 'Accrora Dev',
  slug: 'accrora',
  scheme: 'accrora',
  version: '1.0.0',
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  icon: './assets/icon.png',
  android: {
    package: env === 'production' ? 'com.cicibyte.accrora' : 'com.cicibyte.accrora.dev',
    versionCode: Number(process.env.ANDROID_VERSION_CODE ?? 1),
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-foreground.png',
      monochromeImage: './assets/adaptive-monochrome.png',
      backgroundColor: '#0DB69F',
    },
    // Oturum ve mali veri telefon yedeklerine girmez.
    allowBackup: false,
    // Yalnız fiş fotoğrafı için kamera; kütüphanelerin eklediği diğer izinler çıkarılır.
    permissions: ['android.permission.CAMERA'],
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
    ],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    'expo-localization',
    ['expo-splash-screen', { image: './assets/splash.png', imageWidth: 160, backgroundColor: '#0B1220' }],
    ['expo-image-picker', { cameraPermission: 'Accrora, fiş ve fatura fotoğrafı eklemek için kamerayı kullanır.', photosPermission: false, microphonePermission: false }],
    ['expo-local-authentication', { faceIDPermission: 'Accrora kilidini açmak için Face ID kullanır.' }],
    ['expo-build-properties', { android: { compileSdkVersion: 36, targetSdkVersion: 36, usesCleartextTraffic: env === 'development' } }],
  ],
  experiments: { typedRoutes: false },
  extra: { env, apiUrl: apiUrl ?? 'http://10.0.2.2:8061' },
};

export default config;
