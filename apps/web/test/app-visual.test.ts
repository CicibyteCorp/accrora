// Uygulama ekranlarında görsel düzeltmeler (DECISIONS K106–K108):
//  - tutarlar dile göre gösterilir (TR 1.500,00, EN 1,500.00); biçimlendirici metin tabanlıdır (kayan nokta yok),
//    2^53'ü aşan değerler de birebir kalır; girişler, CSV ve API ham ondalık metni kullanır
//  - denetim kaydında işlem adları TR/EN çevrilir; bilinmeyen kod ham haliyle gösterilir; API'nin yazdığı her işlem
//    kodunun iki dilde çevirisi vardır (kodlar @accrora/core'daki tek listeden, API tipi bu listeye bağlı)
//  - tablo başlıkları zorla büyük harfe çevrilmez (Türkçe "İşlem" bozuluyordu) ve sütunlarıyla aynı hizada; rapor
//    bölüm başlıkları sola, tutarlar sağa
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { catalogs, locales, type MessageKey } from '@accrora/i18n';

const T = { timeout: 15_000 };
const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');
const api = new URL('../../api/src/', import.meta.url);
const readApi = (p: string) => readFile(new URL(p, api), 'utf8');

// ---------- Tutar biçimi ----------

test('amounts are formatted per locale from the decimal string, exactly (no floating point)', T, async () => {
  const { formatAmount } = await import('../lib/app/format.ts');
  const cases: [string, string, string][] = [
    ['1500.00', '1.500,00', '1,500.00'],
    ['-1250.50', '-1.250,50', '-1,250.50'],
    ['0.00', '0,00', '0.00'],
    ['999.99', '999,99', '999.99'],
    ['1000', '1.000', '1,000'],
    ['100000.5', '100.000,5', '100,000.5'],
    ['1234567.8912', '1.234.567,8912', '1,234,567.8912'],
    // 2^53 = 9007199254740992: bunun üstü kayan noktada yuvarlanırdı.
    ['9007199254740993.01', '9.007.199.254.740.993,01', '9,007,199,254,740,993.01'],
    ['-12345678901234567890.1234', '-12.345.678.901.234.567.890,1234', '-12,345,678,901,234,567,890.1234'],
    ['92233720368547758.07', '92.233.720.368.547.758,07', '92,233,720,368,547,758.07'],
  ];
  for (const [raw, tr, en] of cases) {
    assert.equal(formatAmount('tr', raw), tr, `tr ${raw}`);
    assert.equal(formatAmount('en', raw), en, `en ${raw}`);
  }
  // Boş (borç/alacak sütununun boş tarafı) ve sayı olmayan metin değişmeden döner.
  assert.equal(formatAmount('tr', ''), '');
  assert.equal(formatAmount('en', 'abc'), 'abc');
  assert.equal(formatAmount('tr', '1e21'), '1e21');
  const src = await read('lib/app/format.ts');
  assert.doesNotMatch(src, /\bNumber\(|parseFloat|parseInt|toLocaleString|Intl\.NumberFormat|BigInt|\* 1\b|\+value/, 'string-based, no numeric conversion');
});

test('every displayed amount goes through the locale formatter; inputs and CSV keep the raw string', T, async () => {
  const common = await read('components/ledger/common.tsx');
  assert.match(common, /export function Amount\(\{ locale, value \}/);
  assert.match(common, /formatAmount\(locale, value\)/);
  const files = (await readdir(new URL('components/', web), { recursive: true })).filter((f) => f.endsWith('.tsx')).map((f) => `components/${f}`);
  for (const f of files) {
    const src = await read(f);
    for (const m of src.matchAll(/<Amount\b[^>]*>/g)) assert.match(m[0], /locale=\{locale\}/, `${f}: ${m[0]}`);
  }
  assert.match(await read('components/app/ui.tsx'), /formatAmount\(locale, card\.value\)/, 'amount cards formatted');
  assert.match(await read('components/ledger/invoicing.tsx'), /formatAmount\(locale, d\.total\)/, 'duplicate list');
  assert.match(await read('components/ledger/document-detail.tsx'), /formatAmount\(locale, d\.amount\)/, 'duplicate list');
  assert.match(await read('components/ledger/reports.tsx'), /amount: formatAmount\(locale, data\.difference\)/, 'unbalanced message');
  assert.match(await read('components/ledger/journal-form.tsx'), /formatAmount\(locale, diff\)/, 'difference message');
  // Girişin varsayılan değeri ham metin (sunucuya giden değer değişmez).
  assert.match(await read('components/ledger/invoicing.tsx'), /defaultValue=\{inv\.open\}/);
});

// ---------- Denetim kaydı işlem adları ----------

/** API kaynaklarında denetime yazılan sabit işlem kodları (izin adları hariç). */
async function emittedLiterals(): Promise<Set<string>> {
  const perms = await readApi('permissions.ts');
  const permissionNames = new Set([...perms.matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]!));
  const files = ['audit.ts', 'auth.ts', ...(await readdir(new URL('routes/', api))).filter((f) => f.endsWith('.ts')).map((f) => `routes/${f}`)];
  const out = new Set<string>();
  for (const f of files) {
    const src = await readApi(f);
    for (const m of src.matchAll(/['`]((?:auth|organization|membership|invitation|account|accounts|ledger|journal|contact|document|attachment|invoice|invoice_profile|bill|credit_note|payment)\.[a-z_]+)['`]/g)) {
      if (!permissionNames.has(m[1]!)) out.add(m[1]!);
    }
  }
  return out;
}

test('every audit action the API emits is in the shared list and translated in both languages', T, async () => {
  const { auditActions } = await import('@accrora/core');
  assert.ok(auditActions.length >= 45, `audit action list (${auditActions.length})`);
  assert.equal(new Set(auditActions).size, auditActions.length, 'no duplicates');
  for (const code of await emittedLiterals()) assert.ok((auditActions as readonly string[]).includes(code), `emitted but not listed: ${code}`);
  // Şablonla üretilen kodlar (arşivle/arşivden çıkar) da listede.
  for (const code of ['account.archived', 'account.unarchived', 'contact.archived', 'contact.unarchived']) {
    assert.ok((auditActions as readonly string[]).includes(code), code);
  }
  for (const code of auditActions) {
    const key = `audit.action.${code}` as MessageKey;
    for (const locale of locales) {
      assert.ok(key in catalogs[locale], `${locale}: ${key}`);
      assert.doesNotMatch(catalogs[locale][key], /^[a-z_]+\.[a-z_]+$/, `${locale}: ${key} is a real label`);
    }
    assert.notEqual(catalogs.tr[key], catalogs.en[key], `${key} translated`);
  }
  assert.equal(catalogs.tr['audit.action.journal.created' as MessageKey], 'Yevmiye kaydı oluşturuldu');
  // API'nin denetim tipi listeye bağlı: listede olmayan kod tip denetiminde durur.
  const audit = await readApi('audit.ts');
  assert.match(audit, /import type \{ AuditAction \} from '@accrora\/core'/);
  assert.match(audit, /action: AuditAction;/);
  for (const f of ['routes/ledger.ts', 'routes/bookkeeping.ts', 'routes/invoicing.ts']) assert.match(await readApi(f), /action: AuditAction/, f);
});

test('audit log screen shows translated action names, raw code only as a fallback', T, async () => {
  const { auditActionLabel } = await import('../lib/app/audit.ts');
  assert.equal(auditActionLabel('tr', 'journal.created'), 'Yevmiye kaydı oluşturuldu');
  assert.equal(auditActionLabel('en', 'journal.created'), catalogs.en['audit.action.journal.created' as MessageKey]);
  assert.equal(auditActionLabel('tr', 'organization.created'), catalogs.tr['audit.action.organization.created' as MessageKey]);
  assert.equal(auditActionLabel('en', 'future.thing_happened'), 'future.thing_happened', 'unknown code falls back to raw');
  assert.equal(auditActionLabel('tr', 'constructor'), 'constructor', 'no prototype lookup');
  const detail = await read('components/organization-detail.tsx');
  assert.match(detail, /auditActionLabel\(locale, a\.action\)/);
  assert.match(detail, /data-action=\{a\.action\}/);
});

// ---------- Tablo başlıkları ve hizalama ----------

test('table headers are not force-uppercased and align with their columns; report section headings left', T, async () => {
  const css = (await read('app/app.css')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /text-transform:\s*uppercase/, 'no forced uppercase (Turkish İ/ı casing broke "İşlem")');
  assert.doesNotMatch(css, /small-caps|font-variant-caps/);
  assert.doesNotMatch(css, /th:last-child/, 'alignment is not decided by column position');
  assert.match(css, /\.za th:has\(> \.num\)/, 'amount headers/cells right-aligned by content');
  assert.match(css, /\.za th\.za-num/);
  // Tutar sütunlarının başlıkları işaretli (hücreleri .num ile sağa yaslı).
  for (const [f, min] of [['components/ledger/journal-list.tsx', 1], ['components/ledger/invoicing.tsx', 5], ['components/ledger/reports.tsx', 2],
    ['components/ledger/account-ledger.tsx', 3], ['components/ledger/documents.tsx', 1], ['components/ledger/journal-detail.tsx', 2]] as const) {
    const n = ((await read(f)).match(/className="za-num"/g) ?? []).length;
    assert.ok(n >= min, `${f}: ${n} numeric headers`);
  }
});

test('new labels exist in both languages', T, () => {
  for (const locale of locales) assert.ok(Object.keys(catalogs[locale]).filter((k) => k.startsWith('audit.action.')).length >= 45, locale);
});

// ---------- Tedarikçi faturası menüde (K109) ----------

test('a supplier bill under /invoices marks "Supplier bills" in the side menu (route unchanged)', T, async () => {
  const { appNav } = await import('../lib/app/nav.ts');
  const ORG = '11111111-2222-4333-8444-555555555555';
  const base = `/tr/organizations/${ORG}`;
  const current = (nav: ReturnType<typeof appNav>) => (nav.org ?? []).filter((i) => i.current).map((i) => [i.key, i.current]);
  assert.deepEqual(current(appNav('tr', `${base}/invoices/${ORG}`, 'bills')), [['bills', 'true']]);
  assert.deepEqual(current(appNav('tr', `${base}/invoices/new`, 'bills')), [['bills', 'true']]);
  assert.deepEqual(current(appNav('tr', `${base}/invoices/${ORG}`)), [['invoices', 'true']], 'no hint: sales invoices');
  assert.deepEqual(current(appNav('tr', `${base}/invoices`, 'bills')), [['invoices', 'page']], 'the sales list itself is never re-marked');
  assert.deepEqual(current(appNav('tr', `${base}/journal`, 'bills')), [['journal', 'page']], 'hint only applies under /invoices/');
  const invoicing = await read('components/ledger/invoicing.tsx');
  assert.match(invoicing, /useNavSection\(/, 'bill screens report their section');
  const side = await read('components/app/side-nav.tsx');
  assert.match(side, /export function NavSectionProvider\b/);
  assert.match(side, /appNav\(locale, pathname, section\)/);
  assert.match(await read('app/[locale]/(app)/layout.tsx'), /<NavSectionProvider>/);
});

// ---------- Türkçe harfler tek yazı tipiyle (K108 eki) ----------

test('the app font stack tries common Latin fonts with Turkish glyphs before system-ui', T, async () => {
  const css = (await read('app/app.css')).replace(/\/\*[\s\S]*?\*\//g, '');
  const stacks = [...css.matchAll(/font-family:\s*([^;]+);/g)].map((m) => m[1]!);
  assert.ok(stacks.length >= 2);
  for (const stack of stacks) {
    const fams = stack.split(',').map((f) => f.trim().replace(/"/g, ''));
    const sys = fams.indexOf('system-ui');
    const arial = fams.indexOf('Arial');
    assert.ok(arial >= 0, `${stack}: Arial (metric alias on Linux: Liberation Sans)`);
    assert.ok(sys === -1 || sys > arial, `${stack}: system-ui after Arial`);
    assert.equal(fams.at(-1), 'sans-serif');
  }
});
