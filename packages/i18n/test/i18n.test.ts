import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogs, locales, negotiateLocale, t } from '../src/index.ts';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('every locale has exactly the same keys', () => {
  const reference = Object.keys(catalogs.tr).sort();
  for (const locale of locales) {
    assert.deepEqual(Object.keys(catalogs[locale]).sort(), reference, locale);
  }
});

test('no message is empty', () => {
  for (const locale of locales) {
    for (const [key, value] of Object.entries(catalogs[locale])) {
      assert.ok(value.trim().length > 0, `${locale}:${key}`);
    }
  }
});

test('placeholders match across locales', () => {
  for (const [key, value] of Object.entries(catalogs.tr)) {
    for (const locale of locales) {
      const other = catalogs[locale][key as keyof typeof catalogs.tr];
      assert.deepEqual(placeholders(other), placeholders(value), `${locale}:${key}`);
    }
  }
});

test('fills placeholders and refuses a missing one', () => {
  assert.equal(t('en', 'org.invite.sent', { email: 'a@example.com' }), 'a@example.com was invited.');
  assert.equal(t('tr', 'org.invite.sent', { email: 'a@example.com' }), 'a@example.com davet edildi.');
  assert.throws(() => t('en', 'org.invite.sent'), /missing variable "email"/);
});

test('negotiates the locale from Accept-Language', () => {
  assert.equal(negotiateLocale(undefined), 'tr');
  assert.equal(negotiateLocale(''), 'tr');
  assert.equal(negotiateLocale('en-US,en;q=0.9'), 'en');
  assert.equal(negotiateLocale('de-DE,tr;q=0.5,en;q=0.8'), 'en');
  assert.equal(negotiateLocale('fr, de'), 'tr');
  assert.equal(negotiateLocale('en;q=0, tr;q=0.1'), 'tr');
});

test('every account subtype of the core has a label in every locale', async () => {
  const { accountSubtypes } = await import('@accrora/core');
  for (const subtype of Object.values(accountSubtypes).flat()) {
    for (const locale of locales) {
      assert.ok(`subtype.${subtype}` in catalogs[locale], `${locale}: subtype.${subtype}`);
    }
  }
});
