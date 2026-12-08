import { useState } from 'react';
import { Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { useSession } from '../../api/session.tsx';
import { WEB_URL } from '../../api/config.ts';
import { ApiError } from '../../api/http.ts';
import { AuthScreen, looksLikeEmail } from '../../features/auth.tsx';
import { GoogleButton, OrDivider, useGoogleAvailable } from '../../features/google.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { Banner, Button, Text, TextField } from '../../ui/index.tsx';

export default function SignUp() {
  const { api, completeSignIn } = useSession();
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const google = useGoogleAvailable();

  async function submit() {
    setError(null);
    if (!name.trim()) return setError(t('m.auth.required'));
    if (!looksLikeEmail(email)) return setError(t('m.auth.emailInvalid'));
    if (password.length < 12) return setError(t('auth.reset.tooShort'));
    setBusy(true);
    try {
      await api.auth.signUp(name.trim(), email.trim(), password, lang);
      setPassword('');
      setSentTo(email.trim());
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? t('auth.error.rateLimited') : errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <AuthScreen title={t('auth.verify.title')} body={t('auth.checkEmail', { email: sentTo })}>
        <Banner tone="info" message={t('m.auth.linkWeb')} />
        <Button label={t('m.auth.back')} onPress={() => router.replace('/sign-in')} />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title={t('m.auth.createTitle')} body={t('m.auth.createBody')}>
      {google ? (
        <>
          <GoogleButton
            disabled={busy}
            onError={setError}
            onResult={(result) => {
              // Adres zaten 2FA'lı bir hesaba aitse ikinci adım giriş ekranında sorulur.
              if (result.kind === 'two-factor') router.replace({ pathname: '/sign-in', params: { challenge: result.challenge, google: '1' } });
              else completeSignIn();
            }}
          />
          <OrDivider />
        </>
      ) : null}
      <TextField label={t('auth.name')} value={name} onChangeText={setName} autoComplete="name" maxLength={200} />
      <TextField label={t('auth.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" />
      <TextField label={t('auth.password')} value={password} onChangeText={setPassword} secure revealLabel={t('m.auth.show')} autoCapitalize="none" autoComplete="new-password" hint={t('auth.reset.tooShort')} />
      {error ? <Banner tone="negative" message={error} /> : null}
      <Button label={t('auth.submitSignUp')} onPress={() => void submit()} loading={busy} />
      <Text variant="caption" tone="faint" align="center">{t('m.auth.legal')}</Text>
      <Button kind="ghost" label={t('m.auth.terms')} onPress={() => void Linking.openURL(`${WEB_URL}/${lang}/terms`)} />
      <Button kind="ghost" label={t('m.auth.privacy')} onPress={() => void Linking.openURL(`${WEB_URL}/${lang}/privacy`)} />
      <Button kind="secondary" label={t('auth.haveAccount')} onPress={() => router.replace('/sign-in')} />
    </AuthScreen>
  );
}
