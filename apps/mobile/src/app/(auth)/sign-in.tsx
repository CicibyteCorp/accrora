import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useSession } from '../../api/session.tsx';
import { ApiError } from '../../api/http.ts';
import { AuthScreen, looksLikeEmail } from '../../features/auth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { Banner, Button, Text, TextField } from '../../ui/index.tsx';

export default function SignIn() {
  const { api, completeSignIn } = useSession();
  const { t, lang, errorText } = useI18n();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [resent, setResent] = useState(false);

  // Durum kodları web'deki giriş formuyla aynı okunur.
  function explain(e: unknown, secondFactor: boolean) {
    if (!(e instanceof ApiError)) return t('m.error.generic');
    if (e.status === 429) return t('auth.error.rateLimited');
    if (e.status === 400 || e.status === 401) return t(secondFactor ? 'm.auth.codeInvalid' : 'auth.error.invalid');
    if (e.status === 403 && !secondFactor) return t('auth.error.unverified');
    return errorText(e);
  }

  async function run(action: () => Promise<void>, secondFactor: boolean) {
    setBusy(true);
    setError(null);
    setUnverified(false);
    setResent(false);
    try {
      await action();
    } catch (e) {
      setUnverified(!secondFactor && e instanceof ApiError && e.status === 403);
      setError(explain(e, secondFactor));
    } finally {
      setBusy(false);
    }
  }

  const submit = () => {
    if (!looksLikeEmail(email)) return setError(t('m.auth.emailInvalid'));
    if (!password) return setError(t('m.auth.required'));
    void run(async () => {
      const result = await api.auth.signIn(email.trim(), password);
      if (result.kind === 'two-factor') {
        setPassword('');
        setChallenge(result.challenge);
      } else completeSignIn();
    }, false);
  };

  if (challenge) {
    const verify = () => {
      if (!code.trim()) return setError(t('m.auth.required'));
      void run(async () => {
        await api.auth.verifySecondFactor(challenge, code.trim(), backup);
        completeSignIn();
      }, true);
    };
    return (
      <AuthScreen title={t('auth.mfa.title')}>
        <TextField
          key={backup ? 'backup' : 'totp'}
          label={t(backup ? 'm.auth.backupCode' : 'auth.mfa.code')}
          value={code}
          onChangeText={setCode}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={backup ? 'default' : 'number-pad'}
          {...(backup ? {} : { maxLength: 6, autoComplete: 'one-time-code' as const })}
          onSubmitEditing={verify}
        />
        {error ? <Banner tone="negative" message={error} /> : null}
        <Button label={t('auth.mfa.submit')} onPress={verify} loading={busy} />
        <Button kind="ghost" label={t(backup ? 'm.auth.useApp' : 'm.auth.useBackup')} onPress={() => { setBackup((v) => !v); setCode(''); setError(null); }} />
        <Button kind="ghost" label={t('m.auth.back')} onPress={() => { setChallenge(null); setCode(''); setError(null); }} />
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title={t('m.auth.welcome')} body={t('m.auth.welcomeBody')}>
      <TextField label={t('auth.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" />
      <TextField label={t('auth.password')} value={password} onChangeText={setPassword} secure revealLabel={t('m.auth.show')} autoCapitalize="none" autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />
      {error ? <Banner tone="negative" message={error} /> : null}
      {unverified ? (
        <Button kind="secondary" label={t('auth.resend.submit')} disabled={resent} onPress={() => void api.auth.resendVerification(email.trim(), lang).then(() => setResent(true), (e) => setError(errorText(e)))} />
      ) : null}
      {resent ? <Banner tone="info" message={t('auth.resend.sent')} /> : null}
      <Button label={t('auth.submitSignIn')} onPress={submit} loading={busy} />
      <Button kind="ghost" label={t('auth.forgot.link')} onPress={() => router.push('/forgot-password')} />
      <Button kind="secondary" label={t('auth.noAccount')} onPress={() => router.push('/sign-up')} />
      <Text variant="caption" tone="faint" align="center">{t('m.auth.googleNote')}</Text>
    </AuthScreen>
  );
}
