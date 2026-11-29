// Gizlilik metni yedeklerin gerçek durumunu anlatmalı: şifreli kopya Google Drive'da, anahtar Google'a verilmez.
// Kurucu onaylı cümleler (2026-11-29); "bulut sağlayıcısı kullanmıyoruz" iddiası artık yanlış.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const APPROVED = {
  tr: 'Barındırma: Uygulama, veritabanı ve yüklenen dosyalar kendi işlettiğimiz sunucuda tutulur. Yedeklerin şifrelenmiş bir kopyası ayrıca Google Drive\'da (Google LLC) saklanır; kopyalar yüklenmeden önce tarafımızca şifrelenir ve anahtar Google\'a verilmez. Bu kopyalar yurt dışındaki sunucularda tutulabilir.',
  en: 'Hosting: The application, database and uploaded files are kept on a server we operate. An encrypted copy of the backups is also stored in Google Drive (Google LLC); we encrypt the copies before upload and do not give Google the key. These copies may be held on servers outside your country.',
} as const;

test('the privacy policy says where backup copies are kept, in both languages', async () => {
  for (const locale of ['tr', 'en'] as const) {
    const source = (await readFile(new URL(`../lib/site/content-${locale}.ts`, import.meta.url), 'utf8')).replaceAll(String.fromCharCode(92, 39), "'");
    assert.ok(source.includes(APPROVED[locale]), `${locale}: approved wording missing`);
    assert.doesNotMatch(source, /bulut barındırma sağlayıcısı kullanmıyoruz|do not use a cloud hosting provider/, locale);
  }
});
