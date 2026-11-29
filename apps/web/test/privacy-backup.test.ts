// Gizlilik metni yedeklerin gerçek durumunu anlatmalı: Google Drive'a kopya alınmıyor.
// Kurucu onayıyla Drive cümleleri kaldırıldı (2026-11-29).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const APPROVED = {
  tr: 'Barındırma: Uygulama, veritabanı ve yüklenen dosyalar kendi işlettiğimiz sunucuda tutulur.',
  en: 'Hosting: The application, database and uploaded files are kept on a server we operate.',
} as const;

test('the privacy policy makes no claim about backup copies kept elsewhere, in both languages', async () => {
  for (const locale of ['tr', 'en'] as const) {
    const source = await readFile(new URL(`../lib/site/content-${locale}.ts`, import.meta.url), 'utf8');
    assert.ok(source.includes(`'${APPROVED[locale]}'`), `${locale}: approved wording missing`);
    assert.doesNotMatch(source, /Google Drive/, locale);
    assert.doesNotMatch(source, /bulut barındırma sağlayıcısı kullanmıyoruz|do not use a cloud hosting provider/, locale);
  }
});
