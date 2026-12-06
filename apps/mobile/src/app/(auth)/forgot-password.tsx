import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useSession } from '../../api/session.tsx';
import { ApiError } from '../../api/http.ts';
import { AuthScreen, looksLikeEmail } from '../../features/auth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { Banner, Button, TextField } from '../../ui/index.tsx';

export default function ForgotPassword() {
  const { api } = useSession();
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!looksLikeEmail(email)) return setError(t('m.auth.emailInvalid'));
    setBusy(true);
    try {
      await api.auth.requestPasswordReset(email.trim(), lang);
      setSentTo(email.trim());
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? t('auth.error.rateLimited') : errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthScreen title={t('auth.forgot.title')} {...(sentTo ? { body: t('auth.forgot.sent', { email: sentTo }) } : {})}>
      {sentTo ? <Banner tone="info" message={t('m.auth.linkWeb')} /> : (
        <>
          <TextField label={t('auth.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" onSubmitEditing={() => void submit()} />
          {error ? <Banner tone="negative" message={error} /> : null}
          <Button label={t('auth.forgot.submit')} onPress={() => void submit()} loading={busy} />
        </>
      )}
      <Button kind="ghost" label={t('m.auth.back')} onPress={() => router.replace('/sign-in')} />
    </AuthScreen>
  );
}
