// E-posta gönderen her ekranda (kayıt, doğrulama yeniden gönderme, parola sıfırlama, davet) TR/EN
// "spam klasörünü kontrol edin" notu bulunur. Görünürlüğü Playwright da denetler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogs } from '@accrora/i18n';

test('the spam folder note exists in both languages', () => {
  for (const locale of ['tr', 'en'] as const) {
    const text = (catalogs[locale] as Record<string, string>)['auth.checkSpam'];
    assert.ok(text && text.length > 10, locale);
  }
  assert.match((catalogs.tr as Record<string, string>)['auth.checkSpam'] ?? '', /spam|istenmeyen/i);
  assert.match((catalogs.en as Record<string, string>)['auth.checkSpam'] ?? '', /spam/i);
});

test('every screen that sends an email shows the note', async () => {
  for (const file of ['sign-up-form.tsx', 'resend-verification.tsx', 'forgot-password-form.tsx', 'organization-detail.tsx']) {
    const src = await readFile(new URL(`../components/${file}`, import.meta.url), 'utf8');
    assert.match(src, /<SpamNote\b|'auth\.checkSpam'/, file);
  }
});
