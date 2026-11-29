// Doğrulama sayfasının (K114) kendi metni: sıfırlama sayfasının panel metni ve sıfırlama ifadeleri yok; gösterilen
// geçerlilik süresi belirtecin gerçek ömrüyle aynı sabitten (EMAIL_VERIFICATION_TTL_SECONDS) gelir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalogs } from '@accrora/i18n';
import * as core from '@accrora/core';

const content = () => import('../lib/site/content.ts');
const pageSource = () => readFile(new URL('../app/[locale]/(site)/verify-email/page.tsx', import.meta.url), 'utf8');
const formSource = () => readFile(new URL('../components/verify-email-form.tsx', import.meta.url), 'utf8');

function pageStrings(site: Record<string, any>, locale: 'tr' | 'en'): string[] {
  const panel = site[locale].auth.verify as { title: string; ticks: string[] } | undefined;
  assert.ok(panel, `${locale}: verify panel content exists`);
  const keys = Object.entries(catalogs[locale] as Record<string, string>).filter(([k]) => k.startsWith('auth.verify.')).map(([, v]) => v);
  return [panel.title, ...panel.ticks, ...keys];
}

test('the verify page has its own panel and no reset-page text or reset wording', async () => {
  const { siteContent } = await content();
  const page = await pageSource();
  assert.match(page, /auth\.verify\b/, 'the page uses the verify panel');
  assert.doesNotMatch(page, /auth\.password\b/, 'the page does not reuse the reset panel');
  for (const locale of ['tr', 'en'] as const) {
    const reset = siteContent[locale].auth.password as { title: string; ticks: string[] };
    const strings = pageStrings(siteContent, locale);
    for (const s of strings) {
      for (const r of [reset.title, ...reset.ticks]) assert.ok(!s.includes(r), `${locale}: "${s}" reuses "${r}"`);
      assert.doesNotMatch(s, /sıfırla|reset|30 dakika|30 minutes/i, `${locale}: "${s}"`);
    }
  }
  assert.doesNotMatch(await formSource(), /auth\.reset\./, 'the form uses no reset strings');
});

test('the shown validity equals the token TTL constant', async () => {
  const ttl = (core as Record<string, unknown>).EMAIL_VERIFICATION_TTL_SECONDS;
  assert.equal(ttl, 3600);
  const hours = (ttl as number) / 3600;
  const { siteContent } = await content();
  const tr = pageStrings(siteContent, 'tr').join(' | ');
  const en = pageStrings(siteContent, 'en').join(' | ');
  assert.ok(tr.includes(`${hours} saat`), tr);
  assert.ok(en.includes(`${hours} hour`), en);
  assert.doesNotMatch(tr + en, /\b(?!1\b)\d+ (saat|hours?|dakika|minutes?)\b/, 'no other duration');
});
