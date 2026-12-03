// Gizlilik metni içe aktarmanın saklama kuralını (K137) kurucu onaylı cümleyle anlatmalı (2026-12-03).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const APPROVED = {
  tr: 'İçe aktarma sırasında yüklediğiniz dosya saklanmaz; yalnızca işlem sırasında bellekte okunur. Önizleme için ayrıştırılan satırlar en çok 24 saat tutulur, onayladığınızda ya da süre dolduğunda silinir. Kalıcı olarak yalnızca dosya adı, dosyanın SHA-256 özeti, satır sayıları ve işlemi kimin ne zaman yaptığı kaydedilir; bu kayıt tekrarlı yüklemeyi engellemek ve geri almak için gereklidir.',
  en: "The file you upload for import is not stored; it is only read in memory while it is processed. The rows parsed for the preview are kept for at most 24 hours and are deleted when you apply the import or when the time runs out. Only the file name, the file's SHA-256 hash, row counts, and who ran the import and when are kept permanently; this record is needed to prevent duplicate uploads and to undo an import.",
} as const;

test('the privacy policy states the approved import retention sentence, in both languages', async () => {
  for (const locale of ['tr', 'en'] as const) {
    const source = await readFile(new URL(`../lib/site/content-${locale}.ts`, import.meta.url), 'utf8');
    assert.ok(source.includes(APPROVED[locale]), `${locale}: approved import wording missing`);
  }
});
