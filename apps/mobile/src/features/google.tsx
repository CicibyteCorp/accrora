// "Google ile devam et" (K209): Android'in kendi hesap seçme penceresi (Credential Manager). Sunucu tek kullanımlık
// nonce verir, telefon Google'dan id_token alır, sunucu doğrulayıp oturum açar. Belirteçler yalnız bellekte geçer.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, View } from 'react-native';
import { googleIdAvailable, googleIdFailure, googleIdToken } from '../../modules/google-id/index.ts';
import { useSession } from '../api/session.tsx';
import type { SignInResult } from '../api/http.ts';
import { googleErrorKey } from '../lib/google.ts';
import { useI18n } from '../i18n/index.tsx';
import { radius, space, Text, useColors } from '../ui/index.tsx';

/** Sunucu ve bu derleme Google girişine açıksa true (yanıt gelene kadar false: düğme sonradan belirir). */
export function useGoogleAvailable(): boolean {
  const { api } = useSession();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!googleIdAvailable) return;
    let live = true;
    void api.auth.googleAvailable().then((v) => { if (live) setAvailable(v); });
    return () => { live = false; };
  }, [api]);
  return available;
}

/**
 * Google'ın marka kurallarına uygun düğme: resmî çok renkli "G", onaylı metin ("Google ile devam et"), açık zemin ve
 * ince kenarlık (koyu temada da). Sonuç `onResult`'a gider; hata metni `onError`'a (iptal sessizdir).
 */
export function GoogleButton({ onResult, onError, disabled }: {
  onResult: (result: SignInResult) => void; onError: (message: string | null) => void; disabled?: boolean;
}) {
  const { api } = useSession();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    onError(null);
    try {
      const { nonce, clientId } = await api.auth.googleNonce();
      let idToken: string;
      try {
        idToken = await googleIdToken(clientId, nonce);
      } catch (e) {
        const key = googleErrorKey(e, googleIdFailure(e));
        onError(key ? t(key) : null);
        return;
      }
      onResult(await api.auth.signInWithGoogle(idToken, nonce));
    } catch (e) {
      const key = googleErrorKey(e);
      onError(key ? t(key) : null);
    } finally {
      setBusy(false);
    }
  }

  const label = t('auth.google.continue');
  const off = disabled || busy;
  return (
    <Pressable
      onPress={() => void start()}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy }}
      style={({ pressed }) => ({
        minHeight: 48, borderRadius: radius.md, paddingHorizontal: space.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
        gap: space.md, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#747775', opacity: off ? 0.6 : pressed ? 0.85 : 1,
      })}
    >
      <Image source={require('../../assets/google-g.png')} style={{ width: 20, height: 20 }} accessibilityIgnoresInvertColors />
      <Text variant="bodyStrong" style={{ color: '#1F1F1F' }}>{label}</Text>
      {busy ? <ActivityIndicator color="#1F1F1F" style={{ position: 'absolute', right: space.lg }} /> : null}
    </Pressable>
  );
}

/** "veya" ayırıcısı. */
export function OrDivider() {
  const { t } = useI18n();
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }} accessibilityRole="none">
      <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
      <Text variant="caption" tone="faint">{t('auth.google.or')}</Text>
      <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
    </View>
  );
}
