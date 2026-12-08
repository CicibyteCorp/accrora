// Gizlilik metni organizasyon verileri listesinde şirket logosunu kurucu onaylı ifadeyle anmalı (K150, 2026-12-06).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const APPROVED = {
  tr: 'organizasyon adı ve yasal adı, şirket logosu (yüklenirse), para birimi',
  en: 'legal name, company logo (if uploaded), currency',
} as const;

test('the privacy policy lists the company logo among organization data, in both languages', async () => {
  for (const locale of ['tr', 'en'] as const) {
    const source = await readFile(new URL(`../lib/site/content-${locale}.ts`, import.meta.url), 'utf8');
    assert.ok(source.includes(APPROVED[locale]), `${locale}: approved logo wording missing`);
    const privacy = source.slice(source.indexOf('privacy: {'));
    // Rehber bölümü eklendiğinde tarih 2026-12-07 oldu (K170, kurucu onayı). Banka ekstresi cümlesiyle 2026-12-08 oldu (kurucu onayı).
    assert.match(privacy.slice(0, 600), /updated: '2026-12-08'/, `${locale}: privacy last-updated date`);
  }
});
