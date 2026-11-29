// Destek ve geri bildirim web tarafı (DECISIONS K116–K120): her oturumlu sayfada yan menüde "Destek ve geri bildirim"
// bölümü ve üst çubukta görünür bağlantı (okunmamış rozetiyle); yeni talep formu ön doldurma (tür, kural referansı,
// geldiği sayfa) sıkı doğrulanır; okunmamış yoklaması yalnız çerez ve tarayıcı adını iletir; durum etiketleri; platform
// panelinde kuyruk; gizlilik metni destek verisini anlatır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { catalogs, locales, type MessageKey } from '@accrora/i18n';

const web = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, web), 'utf8');
const T = { timeout: 15_000 };
const TYPES = ['bug', 'warning', 'correction', 'request', 'suggestion', 'question'];
const STATUSES = ['new', 'in_review', 'waiting_for_user', 'planned', 'resolved', 'closed'];

test('side menu: a support section on every signed-in page, active on support pages', T, async () => {
  const { appNav, platformNav } = await import('../lib/app/nav.ts');
  for (const path of ['/en/organizations', '/en/account/security', '/en/organizations/0f8fad5b-d9cb-469f-a165-70867728950e/journal']) {
    assert.deepEqual(appNav('en', path).support.map((i) => i.href), ['/en/support'], path);
  }
  assert.deepEqual(appNav('tr', '/tr/support').support.map((i) => [i.key, i.current]), [['support', 'page']]);
  assert.deepEqual(appNav('en', '/en/support/new').support.map((i) => i.current), ['true']);
  assert.deepEqual(platformNav('en', '/en/platform/support', true)?.map((i) => i.href),
    ['/en/platform/organizations', '/en/platform/users', '/en/platform/health', '/en/platform/support']);
  for (const locale of locales) {
    for (const item of [...appNav(locale, `/${locale}/support`).support, ...(platformNav(locale, `/${locale}/platform`, true) ?? [])]) {
      assert.ok(item.label in catalogs[locale], `${locale}: ${item.label}`);
    }
  }
  const side = await read('components/app/side-nav.tsx');
  assert.match(side, /za-side-support/);
  assert.match(side, /unread/);
});

test('the layout shows a visible support link with the unread badge in the top bar', T, async () => {
  const layout = await read('app/[locale]/(app)/layout.tsx');
  assert.match(layout, /<SupportLink\b/);
  assert.match(layout, /support\.unread\(/);
  const link = await read('components/app/support-link.tsx');
  assert.match(link, /supportNewTicketHref|\/support/);
  // Okunmamış sayısı ekran okuyucuya metinle söylenir; ad görünür metinden (aria-label yok, ad/metin ayrışmaz).
  assert.match(link, /support\.link\.unread/);
  assert.match(link, /za-vh/);
  assert.doesNotMatch(link, /aria-label/);
});

test('new ticket pre-fill: type and rule reference only from the strict lists; the origin page only when safe', T, async () => {
  const { newTicketPrefill } = await import('../lib/support.ts');
  assert.deepEqual(newTicketPrefill({ type: 'correction', ref: 'rule:tr.vat-18' }), { type: 'correction', ref: 'rule:tr.vat-18', from: null });
  assert.deepEqual(newTicketPrefill({ type: 'praise', ref: 'rule:../x', from: 'https://evil.test' }), { type: 'bug', ref: null, from: null });
  assert.deepEqual(newTicketPrefill({ type: 'bug', ref: 'rule:ok' }), { type: 'correction', ref: 'rule:ok', from: null }, 'a rule reference forces type correction');
  assert.deepEqual(newTicketPrefill({ from: '/en/organizations' }), { type: 'bug', ref: null, from: '/en/organizations' });
  assert.deepEqual(newTicketPrefill({ type: ['question', 'bug'] }), { type: 'question', ref: null, from: null });
  assert.deepEqual(newTicketPrefill({ from: '/en/x?amount=1' }).from, null);
});

test('unread probe: only cookie and user agent are forwarded; any failure means no badge', T, async () => {
  const { createSupportClient } = await import('../lib/support.ts');
  const calls: { url: string; init: RequestInit }[] = [];
  const reply = (status: number, body: unknown) => (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const headers = new Headers({ cookie: 'better-auth.session_token=abc', 'user-agent': 'UA/1', 'x-forwarded-for': '203.0.113.9' });
  assert.equal(await createSupportClient({ origin: 'http://api.test', fetchFn: reply(200, { count: 3 }) }).unread(headers), 3);
  const call = calls.at(-1)!;
  assert.equal(call.url, 'http://api.test/v1/support/unread');
  assert.equal(call.init.cache, 'no-store');
  assert.deepEqual([...new Headers(call.init.headers).keys()].sort(), ['cookie', 'user-agent']);
  assert.equal(await createSupportClient({ origin: 'http://api.test', fetchFn: reply(401, {}) }).unread(headers), null);
  assert.equal(await createSupportClient({ origin: 'http://api.test', fetchFn: reply(200, { count: -1 }) }).unread(headers), null);
  assert.equal(await createSupportClient({ origin: 'http://api.test', fetchFn: (async () => { throw new Error('down'); }) as typeof fetch }).unread(headers), null);
  const before = calls.length;
  assert.equal(await createSupportClient({ origin: 'http://api.test', fetchFn: reply(200, { count: 1 }) }).unread(new Headers()), null);
  assert.equal(calls.length, before, 'no cookie, no request');
});

test('every type and status has a label in both languages; statuses have explicit tones', T, async () => {
  const { STATUS_TONES, statusLabelKey } = await import('../lib/app/status.ts');
  for (const locale of locales) {
    for (const type of TYPES) assert.ok(`support.type.${type}` in catalogs[locale], `${locale} type ${type}`);
    for (const s of STATUSES) {
      assert.ok(Object.hasOwn(STATUS_TONES, s), `tone ${s}`);
      assert.ok(statusLabelKey('support', s) in catalogs[locale], `${locale} status ${s}`);
    }
    for (const key of ['support.nav', 'support.link', 'support.new.title', 'support.list.title', 'mail.support.subject', 'mail.support.body',
      'mail.supportAdmin.subject', 'mail.supportAdmin.body', 'platform.nav.support'] as MessageKey[]) {
      assert.ok(key in catalogs[locale], `${locale}: ${key}`);
    }
  }
  assert.equal(catalogs.tr['support.nav' as MessageKey], 'Destek ve geri bildirim');
  assert.equal(catalogs.en['support.nav' as MessageKey], 'Support & feedback');
});

test('support pages exist (user and platform queue)', T, async () => {
  for (const p of ['support', 'support/new', 'support/[ticketId]', 'platform/support', 'platform/support/[ticketId]']) {
    await access(new URL(`app/[locale]/(app)/${p}/page.tsx`, web));
  }
});

test('the new ticket form sends only the allowed context (no ledger data, no amounts)', T, async () => {
  const form = await read('components/support/new-ticket.tsx');
  // Gövde yalnız denetlenen işlevle kurulur (anahtarları aşağıda sınanır: yol, dil, organizasyon kimliği).
  assert.match(form, /supportTicketBody\(\{/);
  assert.doesNotMatch(form, /amount|balance|ledger|journal|invoice/i);
  const { supportTicketBody } = await import('../lib/support.ts');
  const body = supportTicketBody({ type: 'bug', title: ' T ', description: 'D', from: '/en/organizations/0f8fad5b-d9cb-469f-a165-70867728950e/journal', locale: 'en', ref: null });
  assert.deepEqual(Object.keys(body).sort(), ['description', 'locale', 'organizationId', 'path', 'title', 'type']);
  assert.equal(body.organizationId, '0f8fad5b-d9cb-469f-a165-70867728950e');
  assert.equal(body.title, 'T');
  const plain = supportTicketBody({ type: 'question', title: 'T', description: 'D', from: null, locale: 'tr', ref: null });
  assert.deepEqual(Object.keys(plain).sort(), ['description', 'locale', 'title', 'type']);
});

test('the privacy policy describes support data honestly in both languages', T, async () => {
  for (const [locale, words] of [
    ['tr', ['Destek', 'iç not', 'saklama süresi', 'belirlenmedi', 'platform yönetici']],
    ['en', ['Support', 'internal note', 'retention', 'not been defined', 'platform administrator']],
  ] as const) {
    const source = await read(`lib/site/content-${locale}.ts`);
    const start = source.indexOf("id: 'support'");
    assert.ok(start > 0, `${locale}: support section`);
    const section = source.slice(start, start + 3000);
    for (const w of words) assert.ok(section.toLowerCase().includes(w.toLowerCase()), `${locale}: ${w}`);
  }
});
