import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { areas, lookup } from '../src/i18n/catalog.ts';

test('every mobile message exists in Turkish and English with the same placeholders', () => {
  const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  const seen = new Set<string>();
  for (const [area, { tr, en }] of Object.entries(areas)) {
    assert.deepEqual(Object.keys(en).sort(), Object.keys(tr).sort(), area);
    for (const [key, value] of Object.entries(tr)) {
      assert.ok(!seen.has(key), `duplicate key ${key}`);
      seen.add(key);
      assert.equal(placeholders((en as Record<string, string>)[key]!), placeholders(value as string), key);
    }
  }
});

test('every literal translation key used in the app resolves in both languages', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
  const missing: string[] = [];
  for (const file of files(join(import.meta.dirname, '..', 'src'))) {
    const source = readFileSync(file, 'utf8');
    for (const [, key] of source.matchAll(/\bt\(\s*'([\w.-]+)'/g)) {
      for (const lang of ['tr', 'en'] as const) {
        // Yer tutuculu metinler değişkensiz de çözülmeli: yalnız varlığı denetlenir.
        const vars = new Proxy({}, { get: () => 'x' }) as Record<string, string>;
        if (!lookup(lang, key!, vars)) missing.push(`${lang} ${key} (${file})`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
