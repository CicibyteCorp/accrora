'use client';
import { useRouter } from 'next/navigation';
import { t, type Locale } from '@accrora/i18n';
import { authPost } from '../lib/api.ts';

export function SignOutButton({ locale }: { locale: Locale }) {
  const router = useRouter();
  return (
    <button
      className="linklike"
      type="button"
      onClick={async () => {
        await authPost('/sign-out', {});
        router.push(`/${locale}/sign-in`);
        router.refresh();
      }}
    >
      {t(locale, 'nav.signOut')}
    </button>
  );
}
