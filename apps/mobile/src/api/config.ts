import Constants from 'expo-constants';

const extra = (Constants.expoConfig?.extra ?? {}) as { env?: string; apiUrl?: string };

export const APP_ENV = extra.env ?? 'development';
export const API_URL = (extra.apiUrl ?? '').replace(/\/+$/, '');
export const APP_VERSION = Constants.expoConfig?.version ?? '0.0.0';
/** Web sitesinin kökü (API adresi `<kök>/api` biçimindeyse): yasal metinler ve web'de yapılan işlemler için. */
export const WEB_URL = API_URL.replace(/\/api$/, '');
