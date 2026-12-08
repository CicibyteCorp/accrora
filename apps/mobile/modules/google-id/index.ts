// Android Credential Manager ile Google id_token (K157). Modül yalnız Android derlemesinde vardır; yoksa (Expo Go,
// web, iOS) `googleIdAvailable` false olur ve düğme gösterilmez.
import { requireOptionalNativeModule } from 'expo';

interface GoogleIdNative {
  signIn(serverClientId: string, nonce: string): Promise<string>;
}

const native = requireOptionalNativeModule<GoogleIdNative>('AccroraGoogleId');

export const googleIdAvailable = native !== null;

/** Kullanıcının pencerede kapatması/iptal etmesi bir hata sayılmaz. */
export type GoogleIdFailure = 'canceled' | 'no-account' | 'failed';

export function googleIdFailure(error: unknown): GoogleIdFailure {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'ERR_CANCELED') return 'canceled';
  if (code === 'ERR_NO_ACCOUNT') return 'no-account';
  return 'failed';
}

export async function googleIdToken(serverClientId: string, nonce: string): Promise<string> {
  if (!native) throw Object.assign(new Error('Google sign-in is not available in this build'), { code: 'ERR_UNAVAILABLE' });
  return native.signIn(serverClientId, nonce);
}
