import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';

// Her sayfa dil öneki altında olmalı; kök düzeyde sayfa olursa dil yönlendirmesi atlanır.
test('pages live under the [locale] segment', async () => {
  const entries = await readdir(new URL('../app', import.meta.url), { withFileTypes: true });
  const pages = entries.filter((e) => e.isFile() && /^page\.(t|j)sx?$/.test(e.name));
  assert.deepEqual(pages, []);
  assert.ok(entries.some((e) => e.isDirectory() && e.name === '[locale]'));
});
