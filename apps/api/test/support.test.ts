// Destek ve geri bildirim (DECISIONS K116–K120): kullanıcı talebi (tür, başlık, açıklama, isteğe bağlı ek), iki yönlü
// yazışma, durumlar ve geçişler, iç notlar (yalnız destek ekibi; veritabanı fonksiyonu düzeyinde gizli), yalnız
// bağlantı içeren e-posta bildirimleri, okunmamış sayısı, kullanıcı/kiracı yalıtımı, platform panelindeki kuyruk
// (K110 kapısı, her erişim platform denetim kaydına), silme yok, hız ve ek sınırları, "bu kural yanlış mı?" ref deseni.
// Testlerde yalnız example.test adresleri; gerçek e-posta gönderilmez (bellek içi kutu).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type pg from 'pg';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import {
  createOrganization, createTestApp, EICAR, mailsTo, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp as baseSignUp, type TestApp,
} from './helpers/app.ts';
import { startFakeClamd, type FakeClamd } from './helpers/fake-clamd.ts';
import { ClamdScanner } from '../src/malware.ts';
import { registeredRoutes } from '../src/app.ts';
import { freshTotp } from './helpers/totp.ts';

/** Bu adreslerle açılan hesapların KİMLİĞİ, hesap açılınca yönetici listesine eklenir (K113: yetki ve bildirim kimlikle). */
const ADMINS = ['sadmin@example.test', 'sadmin2@example.test', 'snofa@example.test', 'slimit@example.test', 'renamed-admin@example.test'];
/** Biçimi geçerli ama hiçbir hesaba ait olmayan kimlik: kimseyi yetkilendirmez, kimseye e-posta götürmez. */
const UNKNOWN_ID = 'UnknownAccountId0000000000000000';
/** Uygulamanın yönetici kimlik listesi (canlı dizi: hesap açıldıkça kimlik eklenir). */
const ADMIN_IDS: string[] = [UNKNOWN_ID];
const lists = new Map<TestApp, { ids: string[]; emails: Set<string> }>();

/** Kayıt; adres bu uygulamanın yönetici adreslerindense hesabın kimliği listeye eklenir. */
async function signUp(app: TestApp, email: string, name?: string): Promise<Session> {
  const s = await baseSignUp(app, email, name);
  const l = lists.get(app);
  if (l?.emails.has(email.toLowerCase())) l.ids.push(await userId(email));
  return s;
}
const TYPES = ['bug', 'warning', 'correction', 'request', 'suggestion', 'question'] as const;
const STATUSES = ['new', 'in_review', 'waiting_for_user', 'planned', 'resolved', 'closed'] as const;
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
/** Bağlam ve yanıtlarda asla olmaması gereken anahtarlar (mali içerik). */
const LEDGER_KEY = /amount|balance|minor|ledger|journal|entr(y|ies)|invoice|payment|bill|document|bank|iban|currency|price|total/i;

const WIDE = {
  ticketsPerUserHour: 100_000, ticketsPerUserDay: 100_000, ticketsPerIpHour: 100_000, ticketsPerIpDay: 100_000,
  repliesPerUserHour: 100_000, repliesPerUserDay: 100_000, repliesPerIpHour: 100_000, repliesPerIpDay: 100_000,
};

let db: TestDatabase;
let t: TestApp;
let off: TestApp;
let clamd: FakeClamd;
let scanned: TestApp;
let admin: { s: Session; userId: string; secret: string };

/** 2FA'yı mevcut oturumda açar; TOTP sırrını döndürür. */
async function enable2fa(s: Session): Promise<string> {
  const enable = await s.post('/auth/two-factor/enable', { password: PASSWORD });
  assert.equal(enable.statusCode, 200, enable.body);
  const secret = new URL(enable.json().totpURI).searchParams.get('secret')!;
  const confirm = await s.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret, -1) });
  assert.equal(confirm.statusCode, 200, confirm.body);
  return secret;
}

async function signInWith2fa(app: TestApp, email: string, secret: string, steps = 0): Promise<Session> {
  const s = new Session(app, nextIp());
  const first = await s.post('/auth/sign-in/email', { email, password: PASSWORD });
  assert.equal(first.statusCode, 200, first.body);
  const second = await s.post('/auth/two-factor/verify-totp', { code: await freshTotp(secret, steps) });
  assert.equal(second.statusCode, 200, second.body);
  return s;
}

async function eligibleAdmin(app: TestApp, email: string): Promise<{ s: Session; userId: string; secret: string }> {
  const setup = await signUp(app, email);
  const secret = await enable2fa(setup);
  const s = await signInWith2fa(app, email, secret);
  return { s, userId: await userId(email), secret };
}

async function userId(email: string): Promise<string> {
  return (await db.owner.query(`select id from auth_user where email = $1`, [email])).rows[0].id;
}

async function sessionId(s: Session): Promise<string> {
  const list = await s.get('/v1/me/sessions');
  return list.json().sessions.find((x: { current: boolean }) => x.current).id;
}

const newTicket = (s: Session, body: Record<string, unknown> = {}) =>
  s.post('/v1/support/tickets', { type: 'bug', title: 'Save button does nothing', description: 'I click save and nothing happens.', path: '/en/organizations', locale: 'en', ...body });

async function ticketOf(s: Session, body: Record<string, unknown> = {}): Promise<string> {
  const r = await newTicket(s, body);
  assert.equal(r.statusCode, 201, r.body);
  return r.json().id;
}

const adminReply = (s: Session, id: string, body: string, extra: Record<string, unknown> = {}) =>
  s.post(`/v1/platform/support/${id}/messages`, { body, internal: false, ...extra });
const adminStatus = (s: Session, id: string, status: string) => s.post(`/v1/platform/support/${id}/status`, { status });

async function platformAudit(actor: string): Promise<{ action: string; metadata: Record<string, unknown> }[]> {
  return (await db.owner.query(`select action, metadata from app.platform_audit_log where actor_user_id = $1 order by id`, [actor])).rows;
}

function keysDeep(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) for (const v of value) keysDeep(v, out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.push(k); keysDeep(v, out); }
  return out;
}

before(async () => {
  db = await createTestDatabase();
  // Bu dosya çok sayıda talep açar: hız ve e-posta sınırları yalnız kendi testlerinde dar tutulur.
  t = await createTestApp(db, {
    platformAdminIds: ADMIN_IDS, captureLogs: true, supportLimits: WIDE, platformLimits: { perAccountPerMinute: 100_000, perIpPerMinute: 100_000 },
    mailLimits: { supportRecipientPerHour: 100_000, supportRecipientPerDay: 100_000, globalPerHour: 100_000, globalPerDay: 100_000 },
  });
  off = await createTestApp(db);
  clamd = await startFakeClamd();
  scanned = await createTestApp(db, { platformAdminIds: ADMIN_IDS, scanner: new ClamdScanner({ host: '127.0.0.1', port: clamd.port, timeoutMs: 1500 }) });
  for (const app of [t, scanned]) lists.set(app, { ids: ADMIN_IDS, emails: new Set(ADMINS) });
  admin = await eligibleAdmin(t, 'sadmin@example.test');
});

after(async () => {
  await scanned?.close();
  await clamd?.close();
  await off?.close();
  await t?.close();
  await db?.close();
});

describe('creating a ticket', () => {
  test('every type can be opened; the ticket starts as new and belongs to the user', async () => {
    const s = await signUp(t, 'types@example.test');
    for (const type of TYPES) {
      const r = await newTicket(s, { type, title: `A ${type}` });
      assert.equal(r.statusCode, 201, `${type}: ${r.body}`);
      assert.equal(r.json().type, type);
      assert.equal(r.json().status, 'new');
    }
    const list = await s.get('/v1/support/tickets');
    assert.equal(list.statusCode, 200);
    assert.deepEqual(list.json().items.map((x: { type: string }) => x.type).sort(), [...TYPES].sort());
    const rows = (await db.owner.query(`select distinct user_id from app.support_ticket where user_id = $1`, [await userId('types@example.test')])).rows;
    assert.equal(rows.length, 1);
  });

  test('unknown type, empty or oversized title/description, control characters and unknown fields are refused', async () => {
    const s = await signUp(t, 'bad@example.test');
    for (const body of [
      { type: 'praise' }, { title: '' }, { title: 'x'.repeat(201) }, { description: '' }, { description: 'x'.repeat(10_001) },
      { title: 'a\u0000b' }, { description: 'a\u0007b' }, { amount: '100.00' }, { ledger: { total: 1 } }, { context: { amount: 1 } },
      { path: 'https://evil.example.test/x' }, { path: '//evil.example.test' }, { path: '/en/x?amount=5' }, { locale: 'de' },
      { userAgent: 'forged' }, { appVersion: 'forged' }, { organizationId: 'not-a-uuid' },
    ]) {
      const r = await newTicket(s, body);
      assert.equal(r.statusCode, 400, `${JSON.stringify(body)}: ${r.statusCode} ${r.body}`);
    }
    assert.equal((await db.owner.query(`select count(*)::int as n from app.support_ticket where user_id = $1`, [await userId('bad@example.test')])).rows[0].n, 0);
  });

  test('automatic context holds only path, app version, language and browser; no amounts or ledger fields', async () => {
    const s = await signUp(t, 'context@example.test');
    const org = await createOrganization(s, 'Context Co');
    const r = await s.request({
      method: 'POST', url: '/v1/support/tickets', headers: { 'user-agent': 'TestBrowser/1.0' },
      payload: { type: 'question', title: 'Where is the report?', description: 'Looking for it.', path: `/en/organizations/${org}/reports`, locale: 'en', organizationId: org },
    });
    assert.equal(r.statusCode, 201, r.body);
    const row = (await db.owner.query(`select context, tenant_id from app.support_ticket where id = $1`, [r.json().id])).rows[0];
    assert.deepEqual(Object.keys(row.context).sort(), ['appVersion', 'locale', 'path', 'userAgent']);
    assert.equal(row.context.path, `/en/organizations/${org}/reports`);
    assert.equal(row.context.locale, 'en');
    assert.equal(row.context.userAgent, 'TestBrowser/1.0');
    assert.match(row.context.appVersion, /^[0-9A-Za-z.+_-]{1,64}$/);
    assert.equal(row.tenant_id, org);
    const detail = await s.get(`/v1/support/tickets/${r.json().id}`);
    assert.deepEqual(keysDeep(detail.json()).filter((k) => LEDGER_KEY.test(k)), []);
    assert.deepEqual(Object.keys(detail.json().context).sort(), ['appVersion', 'locale', 'path', 'userAgent']);
  });

  test('the organization is stored only when the user is a member', async () => {
    const owner = await signUp(t, 'org-owner@example.test');
    const org = await createOrganization(owner, 'Members Only');
    const stranger = await signUp(t, 'org-stranger@example.test');
    const id = await ticketOf(stranger, { organizationId: org, path: `/en/organizations/${org}` });
    const row = (await db.owner.query(`select tenant_id from app.support_ticket where id = $1`, [id])).rows[0];
    assert.equal(row.tenant_id, null);
    const mine = await ticketOf(owner, { organizationId: org });
    assert.equal((await db.owner.query(`select tenant_id from app.support_ticket where id = $1`, [mine])).rows[0].tenant_id, org);
  });

  test('signed-in users only: no anonymous ticket', async () => {
    const anon = new Session(t, nextIp());
    assert.equal((await newTicket(anon)).statusCode, 401);
    assert.equal((await anon.get('/v1/support/tickets')).statusCode, 401);
    assert.equal((await anon.get('/v1/support/unread')).statusCode, 401);
  });
});

describe('"is this rule wrong?" reference', () => {
  test('a valid rule reference is stored with type correction', async () => {
    const s = await signUp(t, 'ref@example.test');
    for (const ref of ['rule:tr.vat-18', 'rule:a', 'rule:us.sales_tax.2026']) {
      const r = await newTicket(s, { type: 'correction', ref });
      assert.equal(r.statusCode, 201, `${ref}: ${r.body}`);
      assert.equal(r.json().ref, ref);
    }
  });

  test('a guide reference (K141) is stored with type correction; a malformed one is refused', async () => {
    const s = await signUp(t, 'guideref@example.test');
    const r = await newTicket(s, { type: 'correction', ref: 'guide:getting-started' });
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(r.json().ref, 'guide:getting-started');
    for (const ref of ['guide:', 'guide:A', 'guide:a/b', 'guides:x']) assert.equal((await newTicket(s, { type: 'correction', ref })).statusCode, 400, ref);
  });

  test('anything outside the pattern is refused', async () => {
    const s = await signUp(t, 'badref@example.test');
    for (const ref of ['rule:', 'rule:-x', 'rule:x-', 'rule:X', 'rule:a b', 'rule:a/b', 'Rule:x', 'doc:x', 'rule:a\u0000', `rule:${'a'.repeat(65)}`, 'rule:<script>', 'rule:%2e%2e']) {
      assert.equal((await newTicket(s, { type: 'correction', ref })).statusCode, 400, ref);
    }
    assert.equal((await newTicket(s, { type: 'bug', ref: 'rule:ok' })).statusCode, 400, 'a rule reference needs type correction');
  });
});

describe('isolation', () => {
  test('user A cannot read, list, reply to, mark or upload to user B\'s ticket: 404', async () => {
    const a = await signUp(t, 'iso-a@example.test');
    const b = await signUp(t, 'iso-b@example.test');
    const bTicket = await ticketOf(b, { title: 'B private' });
    assert.equal((await a.get(`/v1/support/tickets/${bTicket}`)).statusCode, 404);
    assert.equal((await a.post(`/v1/support/tickets/${bTicket}/messages`, { body: 'hi' })).statusCode, 404);
    assert.equal((await a.post(`/v1/support/tickets/${bTicket}/read`)).statusCode, 404);
    assert.equal((await a.upload(`/v1/support/tickets/${bTicket}/attachments`, PNG, 'x.png')).statusCode, 404);
    assert.ok(!(await a.get('/v1/support/tickets')).body.includes(bTicket));
    assert.equal((await a.get(`/v1/support/tickets/00000000-0000-4000-8000-000000000000`)).statusCode, 404);
    assert.equal((await a.get(`/v1/support/tickets/not-a-uuid`)).statusCode, 404);
    // B's attachment by id through A's own ticket path.
    const up = await b.upload(`/v1/support/tickets/${bTicket}/attachments`, PNG, 'b.png');
    assert.equal(up.statusCode, 201, up.body);
    const aTicket = await ticketOf(a);
    assert.equal((await a.get(`/v1/support/tickets/${aTicket}/attachments/${up.json().id}`)).statusCode, 404);
    assert.equal((await a.get(`/v1/support/tickets/${bTicket}/attachments/${up.json().id}`)).statusCode, 404);
    assert.equal((await b.get(`/v1/support/tickets/${bTicket}/attachments/${up.json().id}`)).statusCode, 200);
    const messages = (await db.owner.query(`select count(*)::int as n from app.support_message where ticket_id = $1`, [bTicket])).rows[0].n;
    assert.equal(messages, 1, 'nothing was added to B\'s ticket');
  });

  test('direct calls as the app role: cross-user ids are refused, tables are closed', async () => {
    const a = await signUp(t, 'dir-a@example.test');
    const b = await signUp(t, 'dir-b@example.test');
    const bTicket = await ticketOf(b);
    const aId = await userId('dir-a@example.test');
    const c = await db.app.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', $1, true)`, [aId]);
      for (const q of [
        [`select app.support_get_ticket($1::uuid)`, [bTicket]],
        [`select app.support_reply($1::uuid, 'sneaky')`, [bTicket]],
        [`select app.support_mark_read($1::uuid)`, [bTicket]],
      ] as const) {
        await c.query('savepoint s');
        await assert.rejects(c.query(q[0], [...q[1]]), /support_not_found/, q[0]);
        await c.query('rollback to savepoint s');
      }
      const list = (await c.query(`select app.support_list_tickets() as r`)).rows[0].r;
      assert.ok(!JSON.stringify(list).includes(bTicket));
      for (const sql of ['select * from app.support_ticket', 'select * from app.support_message', 'select * from app.support_event',
        'select * from app.support_attachment', `update app.support_ticket set status = 'closed'`, 'delete from app.support_message']) {
        await c.query('savepoint s');
        await assert.rejects(c.query(sql), /permission denied/, sql);
        await c.query('rollback to savepoint s');
      }
      // Without a user context nothing is returned or written.
      await c.query(`select set_config('app.user_id', '', true)`);
      await c.query('savepoint s');
      await assert.rejects(c.query(`select app.support_list_tickets()`), /not_authenticated/);
      await c.query('rollback to savepoint s');
    } finally {
      await c.query('rollback');
      c.release();
    }
    assert.equal((await a.get(`/v1/support/tickets/${bTicket}`)).statusCode, 404);
  });

  test('an organization attached to a ticket does not let other members read it', async () => {
    const owner = await signUp(t, 'ten-owner@example.test');
    const org = await createOrganization(owner, 'Tenant Iso');
    const mate = await signUp(t, 'ten-mate@example.test');
    const inv = await owner.post(`/v1/organizations/${org}/invitations`, { email: 'ten-mate@example.test', role: 'member' });
    assert.equal(inv.statusCode, 201, inv.body);
    const id = await ticketOf(owner, { organizationId: org });
    assert.equal((await mate.get(`/v1/support/tickets/${id}`)).statusCode, 404);
  });
});

describe('conversation and internal notes', () => {
  test('messages flow both ways; internal notes never reach the user (API and DB function)', async () => {
    const s = await signUp(t, 'conv@example.test');
    const id = await ticketOf(s);
    assert.equal((await adminReply(admin.s, id, 'Thanks, we are looking.')).statusCode, 201);
    const note = await adminReply(admin.s, id, 'INTERNAL: probably the CSP nonce', { internal: true });
    assert.equal(note.statusCode, 201, note.body);
    assert.equal((await s.post(`/v1/support/tickets/${id}/messages`, { body: 'Any news?' })).statusCode, 201);

    const mine = await s.get(`/v1/support/tickets/${id}`);
    assert.equal(mine.statusCode, 200);
    assert.ok(!mine.body.includes('INTERNAL'), 'note body hidden');
    assert.deepEqual(mine.json().messages.map((m: { author: string }) => m.author), ['user', 'support', 'user']);
    assert.ok(mine.json().messages.every((m: Record<string, unknown>) => !('internal' in m) && !('visibility' in m)));

    const fn = await db.app.connect();
    try {
      await fn.query('begin');
      await fn.query(`select set_config('app.user_id', $1, true)`, [await userId('conv@example.test')]);
      const r = (await fn.query(`select app.support_get_ticket($1::uuid) as r`, [id])).rows[0].r;
      assert.ok(!JSON.stringify(r).includes('INTERNAL'), 'the DB function never returns internal notes to the user');
      assert.equal(r.messages.length, 3);
    } finally {
      await fn.query('rollback');
      fn.release();
    }
    const adminView = await admin.s.get(`/v1/platform/support/${id}`);
    assert.equal(adminView.statusCode, 200, adminView.body);
    assert.deepEqual(adminView.json().messages.map((m: { author: string; internal: boolean }) => [m.author, m.internal]),
      [['user', false], ['support', false], ['support', true], ['user', false]]);
  });

  test('an internal note without a status change leaves every field the user receives and the list order unchanged', async () => {
    const s = await signUp(t, 'note-order@example.test');
    const a = await ticketOf(s, { title: 'note-order-a' });
    const b = await ticketOf(s, { title: 'note-order-b' });
    const view = async (id: string) => { const r = await s.get(`/v1/support/tickets/${id}`); assert.equal(r.statusCode, 200, r.body); return r.json(); };
    const list = async () => { const r = await s.get('/v1/support/tickets'); assert.equal(r.statusCode, 200, r.body); return r.json(); };
    const viewBefore = await view(a);
    const listBefore = await list();
    assert.deepEqual(listBefore.items.map((x: { id: string }) => x.id).slice(0, 2), [b, a], 'newest first');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await adminReply(admin.s, a, 'INTERNAL-ONLY', { internal: true })).statusCode, 201);
    assert.deepEqual(await list(), listBefore, 'list identical after an internal note');
    assert.deepEqual(await view(a), viewBefore, 'ticket view identical after an internal note');
    // Açık yanıt ve durum değişikliği eskisi gibi günceller.
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await adminReply(admin.s, a, 'public answer')).statusCode, 201);
    const afterReply = await list();
    assert.deepEqual(afterReply.items.map((x: { id: string }) => x.id).slice(0, 2), [a, b], 'a public reply moves the ticket up');
    const updated = (l: { items: { id: string; updatedAt: string }[] }, id: string) => l.items.find((x) => x.id === id)!.updatedAt;
    assert.notEqual(updated(afterReply, a), updated(listBefore, a));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await adminStatus(admin.s, b, 'planned')).statusCode, 200);
    const afterStatus = await list();
    assert.notEqual(updated(afterStatus, b), updated(listBefore, b), 'a status change updates the ticket');
    assert.deepEqual(afterStatus.items.map((x: { id: string }) => x.id).slice(0, 2), [b, a]);
  });

  test('a user cannot write an internal note or a support message', async () => {
    const s = await signUp(t, 'forge@example.test');
    const id = await ticketOf(s);
    for (const body of [{ body: 'x', internal: true }, { body: 'x', author: 'support' }, { body: 'x', visibility: 'internal' }]) {
      assert.equal((await s.post(`/v1/support/tickets/${id}/messages`, body)).statusCode, 400, JSON.stringify(body));
    }
    const c = await db.app.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', $1, true)`, [await userId('forge@example.test')]);
      await assert.rejects(c.query(`insert into app.support_message (ticket_id, author_kind, internal, body) values ($1, 'support', true, 'x')`, [id]), /permission denied/);
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  test('tickets and messages cannot be deleted or edited, even by the table owner', async () => {
    const s = await signUp(t, 'nodelete@example.test');
    const id = await ticketOf(s);
    await assert.rejects(db.owner.query(`delete from app.support_ticket where id = $1`, [id]), /append_only|support_ticket_no_delete/);
    await assert.rejects(db.owner.query(`delete from app.support_message where ticket_id = $1`, [id]), /append_only/);
    await assert.rejects(db.owner.query(`update app.support_message set body = 'x' where ticket_id = $1`, [id]), /append_only/);
    await assert.rejects(db.owner.query(`truncate app.support_message`), /append_only/);
    await assert.rejects(db.owner.query(`update app.support_ticket set title = 'x', user_id = 'other' where id = $1`, [id]), /support_ticket_identity_immutable/);
    await assert.rejects(db.owner.query(`delete from app.support_event`), /append_only/);
    assert.equal((await s.request({ method: 'DELETE', url: `/v1/support/tickets/${id}` })).statusCode, 404);
  });
});

describe('statuses', () => {
  test('admin transitions follow the table; invalid ones are 409 and change nothing', async () => {
    const s = await signUp(t, 'status@example.test');
    const { SUPPORT_TRANSITIONS } = await import('../src/support.ts');
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        const id = await ticketOf(s);
        // Bring the ticket to `from` through allowed steps.
        const path: Record<string, string[]> = {
          new: [], in_review: ['in_review'], waiting_for_user: ['waiting_for_user'], planned: ['planned'],
          resolved: ['resolved'], closed: ['closed'],
        };
        for (const step of path[from]!) assert.equal((await adminStatus(admin.s, id, step)).statusCode, 200, `${from} via ${step}`);
        const r = await adminStatus(admin.s, id, to);
        const allowed = SUPPORT_TRANSITIONS[from].includes(to);
        assert.equal(r.statusCode, allowed ? 200 : 409, `${from} -> ${to}: ${r.statusCode} ${r.body}`);
        const now = (await db.owner.query(`select status from app.support_ticket where id = $1`, [id])).rows[0].status;
        assert.equal(now, allowed ? to : from, `${from} -> ${to}`);
      }
    }
    assert.ok(!Object.values(SUPPORT_TRANSITIONS).some((list) => list.includes('new')), 'nothing goes back to new');
  });

  test('a user reply on waiting_for_user or resolved moves the ticket to in_review; closed refuses replies', async () => {
    const s = await signUp(t, 'reply-status@example.test');
    const cases: [string, number, string][] = [
      ['new', 201, 'new'], ['in_review', 201, 'in_review'], ['waiting_for_user', 201, 'in_review'], ['planned', 201, 'planned'],
      ['resolved', 201, 'in_review'], ['closed', 409, 'closed'],
    ];
    for (const [from, code, after] of cases) {
      const id = await ticketOf(s);
      if (from !== 'new') assert.equal((await adminStatus(admin.s, id, from)).statusCode, 200);
      const r = await s.post(`/v1/support/tickets/${id}/messages`, { body: 'more info' });
      assert.equal(r.statusCode, code, `${from}: ${r.body}`);
      if (code === 409) assert.equal(r.json().error.code, 'support_ticket_closed');
      assert.equal((await s.get(`/v1/support/tickets/${id}`)).json().status, after, from);
    }
  });

  test('every status change is recorded as an event the user can see', async () => {
    const s = await signUp(t, 'events@example.test');
    const id = await ticketOf(s);
    await adminStatus(admin.s, id, 'waiting_for_user');
    await s.post(`/v1/support/tickets/${id}/messages`, { body: 'here it is' });
    await adminStatus(admin.s, id, 'resolved');
    const events = (await s.get(`/v1/support/tickets/${id}`)).json().events;
    assert.deepEqual(events.map((e: { from: string; to: string; by: string }) => [e.from, e.to, e.by]),
      [['new', 'waiting_for_user', 'support'], ['waiting_for_user', 'in_review', 'user'], ['in_review', 'resolved', 'support']]);
  });

  test('a reply with a status sets both in one step', async () => {
    const s = await signUp(t, 'reply-and-status@example.test');
    const id = await ticketOf(s);
    const r = await adminReply(admin.s, id, 'Please send a screenshot.', { status: 'waiting_for_user' });
    assert.equal(r.statusCode, 201, r.body);
    assert.equal((await s.get(`/v1/support/tickets/${id}`)).json().status, 'waiting_for_user');
  });
});

describe('unread badge', () => {
  test('counts tickets with support activity the user has not seen; reading clears it; notes do not count', async () => {
    const s = await signUp(t, 'badge@example.test');
    const one = await ticketOf(s);
    const two = await ticketOf(s);
    const count = async () => (await s.get('/v1/support/unread')).json().count;
    assert.equal(await count(), 0, 'own messages are not unread');
    await adminReply(admin.s, one, 'internal only', { internal: true });
    assert.equal(await count(), 0, 'internal notes are not unread');
    await adminReply(admin.s, one, 'public reply');
    assert.equal(await count(), 1);
    await adminStatus(admin.s, two, 'planned');
    assert.equal(await count(), 2, 'a status change is unread');
    const list = (await s.get('/v1/support/tickets')).json().items;
    assert.deepEqual(list.filter((x: { unread: boolean }) => x.unread).map((x: { id: string }) => x.id).sort(), [one, two].sort());
    assert.equal((await s.post(`/v1/support/tickets/${one}/read`)).statusCode, 200);
    assert.equal(await count(), 1);
    await s.post(`/v1/support/tickets/${two}/read`);
    assert.equal(await count(), 0);
    await s.post(`/v1/support/tickets/${two}/messages`, { body: 'thanks' });
    assert.equal(await count(), 0, 'own reply is not unread');
  });
});

describe('mail notifications', () => {
  test('the user is notified on a support reply and on a status change, never on an internal note; the mail holds only a link', async () => {
    const email = 'notify@example.test';
    const s = await signUp(t, email);
    const id = await ticketOf(s, { title: 'SECRET-TITLE-123', description: 'SECRET-BODY-456' });
    const before = (await mailsTo(t, email)).length;
    await adminReply(admin.s, id, 'SECRET-REPLY-789', { internal: true });
    assert.equal((await mailsTo(t, email)).length, before, 'no mail for an internal note');
    await adminReply(admin.s, id, 'SECRET-REPLY-789');
    await adminStatus(admin.s, id, 'resolved');
    const mails = (await mailsTo(t, email)).slice(before);
    assert.equal(mails.length, 2);
    for (const m of mails) {
      const all = `${m.subject}\n${m.text}\n${m.html ?? ''}`;
      for (const secret of ['SECRET-TITLE-123', 'SECRET-BODY-456', 'SECRET-REPLY-789', 'resolved']) assert.ok(!all.includes(secret), `mail leaks ${secret}`);
      const links = m.text.match(/https?:\/\/\S+/g) ?? [];
      assert.deepEqual(links, [`${PUBLIC_WEB_URL}/en/support/${id}`]);
    }
    const rows = (await db.owner.query(`select kind from mail_delivery where kind = 'support'`)).rows;
    assert.ok(rows.length >= 2);
  });

  test('admins are notified of a new ticket and a user reply, with a link to the panel only', async () => {
    await signUp(t, 'sadmin2@example.test');
    const notified = ['sadmin@example.test', 'sadmin2@example.test'];
    const s = await signUp(t, 'tell-admins@example.test');
    const watched = [...notified, 'slimit@example.test'];
    const before = Object.fromEntries(await Promise.all(watched.map(async (a) => [a, (await mailsTo(t, a)).length] as const)));
    const id = await ticketOf(s, { title: 'ADMIN-SECRET-TITLE' });
    await s.post(`/v1/support/tickets/${id}/messages`, { body: 'ADMIN-SECRET-BODY' });
    for (const a of notified) {
      const mails = (await mailsTo(t, a)).slice(before[a]);
      assert.equal(mails.length, 2, a);
      for (const m of mails) {
        const all = `${m.subject}\n${m.text}\n${m.html ?? ''}`;
        assert.ok(!all.includes('ADMIN-SECRET') && !all.includes('tell-admins'), 'no content or user address');
        assert.deepEqual(m.text.match(/https?:\/\/\S+/g), [`${PUBLIC_WEB_URL}/tr/platform/support/${id}`]);
      }
    }
    // Bir adres listede olsa bile hesabı (kimliği) yoksa yönetici değildir ve e-posta almaz (K113).
    assert.equal((await mailsTo(t, 'slimit@example.test')).length - before['slimit@example.test']!, 0);
  });

  test('admin mail goes to the CURRENT address of the admin account id, resolved at send time', async () => {
    await signUp(t, 'renamed-admin@example.test');
    const uid = await userId('renamed-admin@example.test');
    assert.ok(ADMIN_IDS.includes(uid));
    await db.owner.query(`update auth_user set email = 'renamed-admin-new@example.test' where id = $1`, [uid]);
    const oldBefore = (await mailsTo(t, 'renamed-admin@example.test')).length;
    const s = await signUp(t, 'renamed-reporter@example.test');
    const id = await ticketOf(s);
    await t.mailIdle();
    const fresh = await mailsTo(t, 'renamed-admin-new@example.test');
    assert.equal(fresh.length, 1, 'the new address gets the link');
    assert.deepEqual(fresh[0]!.text.match(/https?:\/\/\S+/g), [`${PUBLIC_WEB_URL}/tr/platform/support/${id}`]);
    assert.equal((await mailsTo(t, 'renamed-admin@example.test')).length, oldBefore, 'the old address gets nothing');
  });

  test('an admin id without an account gets nothing; nothing is sent to any address for it', async () => {
    const lone = await createTestApp(db, { platformAdminIds: [UNKNOWN_ID] });
    try {
      const s = await baseSignUp(lone, 'lone-reporter@example.test');
      await lone.mailIdle();
      const sent = lone.mailer.sent.length;
      const id = await ticketOf(s);
      assert.equal((await s.post(`/v1/support/tickets/${id}/messages`, { body: 'more' })).statusCode, 201);
      await lone.mailIdle();
      assert.deepEqual(lone.mailer.sent.slice(sent).map((m) => m.to), [], 'no admin mail for an unknown id');
    } finally {
      await lone.close();
    }
  });

  test('with an empty admin list no admin mail is sent (and no platform queue exists)', async () => {
    const s = await signUp(off, 'quiet@example.test');
    const sent = off.mailer.sent.length;
    const r = await s.post('/v1/support/tickets', { type: 'question', title: 'q', description: 'd' });
    assert.equal(r.statusCode, 201, r.body);
    await off.mailIdle();
    assert.equal(off.mailer.sent.length, sent);
    assert.equal((await s.get('/v1/platform/support')).statusCode, 404);
  });

  test('support mails use their own pool and recipient limit; identity mails still go out when it is full', async () => {
    const limitedIds = [UNKNOWN_ID];
    const limited = await createTestApp(db, { platformAdminIds: limitedIds, mailLimits: { supportRecipientPerHour: 2, supportRecipientPerDay: 3, globalPerHour: 100_000, globalPerDay: 100_000 } });
    // Genel sınır veritabanındaki bütün gönderimleri sayar (bu dosya çok e-posta üretir); burada ölçülen alıcı kovasıdır.
    lists.set(limited, { ids: limitedIds, emails: new Set(['spool@example.test']) });
    try {
      const pooled = await eligibleAdmin(limited, 'spool@example.test');
      const email = 'pool-user@example.test';
      const s = await signUp(limited, email);
      const id = await ticketOf(s);
      for (let i = 0; i < 4; i++) assert.equal((await adminReply(pooled.s, id, `r${i}`)).statusCode, 201);
      await limited.mailIdle();
      const supportMails = limited.mailer.sent.filter((m) => m.to === email && m.text.includes('/support/'));
      assert.equal(supportMails.length, 2, 'stops at the support recipient limit');
      const reset = await new Session(limited, nextIp()).post('/auth/request-password-reset', { email, redirectTo: '/en/reset-password' });
      assert.equal(reset.statusCode, 200);
      await limited.mailIdle();
      assert.ok(limited.mailer.sent.some((m) => m.to === email && m.text.includes('reset-password')), 'identity mail not blocked by support mails');
      // The reply itself is never refused because mail was limited.
      assert.equal((await s.get(`/v1/support/tickets/${id}`)).json().messages.length, 5);
    } finally {
      await limited.close();
    }
  });
});

describe('platform queue (K110 gate, audit)', () => {
  test('non-admins and anonymous visitors get the plain 404 on every queue route', async () => {
    const s = await signUp(t, 'queue-outsider@example.test');
    const id = await ticketOf(s);
    const missing = await t.app.inject({ method: 'GET', url: '/v1/platform-missing-route' });
    for (const who of [s, new Session(t, nextIp())]) {
      for (const [method, url, payload] of [
        ['GET', '/v1/platform/support', undefined], ['GET', `/v1/platform/support/${id}`, undefined],
        ['POST', `/v1/platform/support/${id}/messages`, { body: 'x', internal: false }], ['POST', `/v1/platform/support/${id}/status`, { status: 'closed' }],
      ] as const) {
        const r = await who.request({ method, url, ...(payload ? { payload } : {}) });
        assert.equal(r.statusCode, 404, `${method} ${url}: ${r.statusCode} ${r.body}`);
        assert.equal(r.body, missing.body);
      }
    }
    assert.equal((await db.owner.query(`select status from app.support_ticket where id = $1`, [id])).rows[0].status, 'new');
  });

  test('a listed admin without a 2FA-verified session gets the K110 behaviour: explanation on access, 404 on data', async () => {
    const s = await signUp(t, 'snofa@example.test');
    const id = await ticketOf(s);
    assert.deepEqual((await s.get('/v1/platform/access')).json().eligible, false);
    assert.equal((await s.get('/v1/platform/support')).statusCode, 404);
    assert.equal((await s.get(`/v1/platform/support/${id}`)).statusCode, 404);
    assert.equal((await adminReply(s, id, 'x')).statusCode, 404);
    assert.equal((await adminStatus(s, id, 'closed')).statusCode, 404);
    await enable2fa(s);
    assert.equal((await s.get('/v1/platform/support')).statusCode, 404, 'the setup session did not pass a sign-in second factor');
  });

  test('cross-origin or sibling-subdomain admin writes are refused with the plain 404 and change nothing', async () => {
    const s = await signUp(t, 'queue-origin@example.test');
    const id = await ticketOf(s);
    for (const origin of ['https://evil.example.test', `${PUBLIC_WEB_URL.replace('web.', 'other.')}`, 'null']) {
      const r = await admin.s.request({ method: 'POST', url: `/v1/platform/support/${id}/status`, payload: { status: 'closed' }, headers: { origin } });
      assert.equal(r.statusCode, 404, origin);
    }
    const sibling = await admin.s.request({ method: 'POST', url: `/v1/platform/support/${id}/status`, payload: { status: 'closed' }, headers: { 'sec-fetch-site': 'same-site' } });
    assert.equal(sibling.statusCode, 404);
    const noOrigin = await t.app.inject({ method: 'POST', url: `/v1/platform/support/${id}/status`, payload: { status: 'closed' }, headers: { cookie: admin.s.cookie }, remoteAddress: admin.s.ip });
    assert.equal(noOrigin.statusCode, 404);
    assert.equal((await db.owner.query(`select status from app.support_ticket where id = $1`, [id])).rows[0].status, 'new');
  });

  test('filter by type and status; the list carries no ledger fields', async () => {
    const s = await signUp(t, 'filter@example.test');
    const a = await ticketOf(s, { type: 'suggestion', title: 'filter-suggestion' });
    const b = await ticketOf(s, { type: 'bug', title: 'filter-bug' });
    await adminStatus(admin.s, b, 'planned');
    const bySuggestion = (await admin.s.get('/v1/platform/support?type=suggestion')).json();
    assert.ok(bySuggestion.items.every((x: { type: string }) => x.type === 'suggestion'));
    assert.ok(bySuggestion.items.some((x: { id: string }) => x.id === a));
    const planned = (await admin.s.get('/v1/platform/support?status=planned&type=bug')).json();
    assert.deepEqual(planned.items.map((x: { id: string }) => x.id).filter((x: string) => x === b), [b]);
    assert.ok(planned.items.every((x: { status: string; type: string }) => x.status === 'planned' && x.type === 'bug'));
    // Üst düzey yalnız sayfalama (total = talep sayısı); talep satırlarında mali alan yok.
    assert.deepEqual(Object.keys(planned).sort(), ['items', 'page', 'pageSize', 'total']);
    assert.deepEqual(keysDeep(planned.items).filter((k) => LEDGER_KEY.test(k)), []);
    for (const q of ['type=praise', 'status=open', 'page=0', 'pageSize=51', 'extra=1']) {
      assert.equal((await admin.s.get(`/v1/platform/support?${q}`)).statusCode, 400, q);
    }
  });

  test('"our turn" is shown only while the ticket is open: never on resolved or closed tickets', async () => {
    const s = await signUp(t, 'our-turn@example.test');
    const id = await ticketOf(s, { type: 'question', title: 'our-turn-ticket' });
    const turn = async () => {
      const r = (await admin.s.get('/v1/platform/support?type=question&pageSize=50')).json();
      return r.items.find((x: { id: string }) => x.id === id).awaitingSupport;
    };
    assert.equal(await turn(), true, 'a new ticket waits for support');
    assert.equal((await adminStatus(admin.s, id, 'resolved')).statusCode, 200);
    assert.equal(await turn(), false, 'resolved');
    assert.equal((await adminStatus(admin.s, id, 'closed')).statusCode, 200);
    assert.equal(await turn(), false, 'closed');
    assert.equal((await adminStatus(admin.s, id, 'in_review')).statusCode, 200);
    assert.equal(await turn(), true, 'reopened: the user\'s message still waits');
    assert.equal((await adminStatus(admin.s, id, 'resolved')).statusCode, 200);
    assert.equal((await s.post(`/v1/support/tickets/${id}/messages`, { body: 'still broken' })).statusCode, 201);
    assert.equal(await turn(), true, 'a user reply reopens the ticket and the badge returns');
  });

  test('every admin access writes a platform audit entry in the same step; denied requests write none', async () => {
    const s = await signUp(t, 'audited@example.test');
    const id = await ticketOf(s);
    const before = (await platformAudit(admin.userId)).length;
    await admin.s.get('/v1/platform/support');
    await admin.s.get(`/v1/platform/support/${id}`);
    await adminReply(admin.s, id, 'public');
    await adminReply(admin.s, id, 'note', { internal: true });
    await adminStatus(admin.s, id, 'planned');
    const up = await s.upload(`/v1/support/tickets/${id}/attachments`, PNG, 'shot.png');
    await admin.s.get(`/v1/platform/support/${id}/attachments/${up.json().id}`);
    const rows = (await platformAudit(admin.userId)).slice(before);
    assert.deepEqual(rows.map((r) => r.action), [
      'platform.support.list', 'platform.support.view', 'platform.support.reply', 'platform.support.note', 'platform.support.status', 'platform.support.attachment',
    ]);
    for (const r of rows.slice(1)) assert.equal(r.metadata.ticketId, id);
    assert.ok(rows.every((r) => !JSON.stringify(r.metadata).includes('note')), 'message bodies are not copied into the audit log');
    const outsider = await signUp(t, 'audit-outsider@example.test');
    const outsiderId = await userId('audit-outsider@example.test');
    await outsider.get('/v1/platform/support');
    assert.equal((await platformAudit(outsiderId)).length, 0);
  });

  test('the admin DB functions refuse a session without the second-factor proof', async () => {
    const s = await signUp(t, 'fn-user@example.test');
    const id = await ticketOf(s);
    const weak = await sessionId(s);
    const strong = await sessionId(admin.s);
    const c = await db.app.connect();
    try {
      for (const [q, args] of [
        [`select app.platform_support_list($1, null, null, null, null, 25, 0)`, []],
        [`select app.platform_support_get($1, null, null, $2::uuid)`, [id]],
        [`select app.platform_support_set_status($1, null, null, $2::uuid, 'closed')`, [id]],
        [`select app.platform_support_reply($1, null, null, $2::uuid, 'x', true, null)`, [id]],
      ] as const) {
        await assert.rejects(c.query(q, [weak, ...args]), /platform_forbidden/, q);
      }
      const r = (await c.query(`select app.platform_support_get($1, null, null, $2::uuid) as r`, [strong, id])).rows[0].r;
      assert.equal(r.id, id);
    } finally {
      c.release();
    }
  });
});

describe('attachments (existing scan and size path)', () => {
  test('uploads go through clamd (fake); EICAR is refused, quarantined and never stored', async () => {
    const s = await signUp(scanned, 'scan@example.test');
    const id = (await s.post('/v1/support/tickets', { type: 'bug', title: 't', description: 'd' })).json().id;
    const streams = clamd.streams;
    const ok = await s.upload(`/v1/support/tickets/${id}/attachments`, PNG, 'screen.png');
    assert.equal(ok.statusCode, 201, ok.body);
    assert.equal(clamd.streams, streams + 1, 'the clean file was scanned');
    const bad = await s.upload(`/v1/support/tickets/${id}/attachments`, Buffer.concat([PNG, Buffer.from(EICAR)]), 'eicar.png');
    assert.equal(bad.statusCode, 422, bad.body);
    assert.equal(bad.json().error.code, 'malware_detected');
    const pdfEicar = await s.upload(`/v1/support/tickets/${id}/attachments`, Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(EICAR)]), 'e.pdf');
    assert.equal(pdfEicar.statusCode, 422);
    const files = (await db.owner.query(`select count(*)::int as n from app.support_attachment where ticket_id = $1`, [id])).rows[0].n;
    assert.equal(files, 1);
    const events = (await db.owner.query(`select kind from app.support_event where ticket_id = $1 and kind = 'attachment_quarantined'`, [id])).rows;
    assert.equal(events.length, 2);
  });

  test('the scanner being down refuses the upload (closed)', async () => {
    const s = await signUp(t, 'scan-down@example.test');
    const id = await ticketOf(s);
    t.scanner.down = true;
    try {
      const r = await s.upload(`/v1/support/tickets/${id}/attachments`, PNG, 'x.png');
      assert.equal(r.statusCode, 503);
    } finally {
      t.scanner.down = false;
    }
  });

  test('type comes from content; size and per-ticket limits hold', async () => {
    const limited = await createTestApp(db, { supportLimits: { attachmentsPerTicket: 2 } });
    try {
      const s = await signUp(limited, 'att-limit@example.test');
      const id = (await s.post('/v1/support/tickets', { type: 'bug', title: 't', description: 'd' })).json().id;
      assert.equal((await s.upload(`/v1/support/tickets/${id}/attachments`, Buffer.from('<html>'), 'x.png')).statusCode, 415);
      assert.equal((await s.upload(`/v1/support/tickets/${id}/attachments`, PNG, 'a.png')).statusCode, 201);
      assert.equal((await s.upload(`/v1/support/tickets/${id}/attachments`, PNG, 'b.png')).statusCode, 201);
      const third = await s.upload(`/v1/support/tickets/${id}/attachments`, PNG, 'c.png');
      assert.equal(third.statusCode, 409);
      assert.equal(third.json().error.code, 'support_attachment_limit');
      const tooBig = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
      assert.equal((await s.upload(`/v1/support/tickets/${id}/attachments`, tooBig, 'big.png')).statusCode, 413);
    } finally {
      await limited.close();
    }
    const { defaultSupportLimits } = await import('../src/support.ts');
    assert.ok(defaultSupportLimits.attachmentsPerTicket <= 10 && defaultSupportLimits.attachmentBytesPerTicket <= 25 * 1024 * 1024);
  });

  test('downloads are always attachments with the sandbox headers', async () => {
    const s = await signUp(t, 'download@example.test');
    const id = await ticketOf(s);
    const up = await s.upload(`/v1/support/tickets/${id}/attachments`, PNG, '../../etc/passwd.png');
    assert.equal(up.statusCode, 201);
    assert.equal(up.json().name, 'passwd.png');
    const r = await s.get(`/v1/support/tickets/${id}/attachments/${up.json().id}`);
    assert.equal(r.statusCode, 200);
    assert.match(String(r.headers['content-disposition']), /^attachment;/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.match(String(r.headers['content-security-policy']), /sandbox/);
    assert.equal(r.headers['content-type'], 'image/png');
  });

  test('a closed ticket takes no more attachments', async () => {
    const s = await signUp(t, 'closed-att@example.test');
    const id = await ticketOf(s);
    await adminStatus(admin.s, id, 'closed');
    const r = await s.upload(`/v1/support/tickets/${id}/attachments`, PNG, 'x.png');
    assert.equal(r.statusCode, 409);
  });
});

describe('rate limits (K78 keying)', () => {
  test('ticket creation is limited per user and per client address; replies too', async () => {
    const limited = await createTestApp(db, { supportLimits: { ticketsPerUserHour: 2, ticketsPerIpHour: 3, repliesPerUserHour: 2, repliesPerIpHour: 100 } });
    try {
      const s = await signUp(limited, 'rl-user@example.test');
      const create = () => s.post('/v1/support/tickets', { type: 'bug', title: 't', description: 'd' });
      const first = await create();
      assert.equal(first.statusCode, 201);
      assert.equal((await create()).statusCode, 201);
      const third = await create();
      assert.equal(third.statusCode, 429, 'per user');
      const id = first.json().id;
      assert.equal((await s.post(`/v1/support/tickets/${id}/messages`, { body: '1' })).statusCode, 201);
      assert.equal((await s.post(`/v1/support/tickets/${id}/messages`, { body: '2' })).statusCode, 201);
      assert.equal((await s.post(`/v1/support/tickets/${id}/messages`, { body: '3' })).statusCode, 429, 'replies per user');

      // Per address: two users on the same IPv6 /64.
      const u1 = await signUp(limited, 'rl-ip1@example.test');
      const u2 = await signUp(limited, 'rl-ip2@example.test');
      const viaIp = async (who: Session, ip: string) => limited.app.inject({ method: 'POST', url: '/v1/support/tickets', payload: { type: 'bug', title: 't', description: 'd' },
        headers: { origin: PUBLIC_WEB_URL, cookie: who.cookie }, remoteAddress: ip });
      const codes = [
        (await viaIp(u1, '2001:db8:5:1::1')).statusCode, (await viaIp(u1, '2001:db8:5:1::2')).statusCode,
        (await viaIp(u2, '2001:db8:5:1:ffff::3')).statusCode, (await viaIp(u2, '2001:db8:5:1::4')).statusCode,
      ];
      assert.deepEqual(codes, [201, 201, 201, 429]);
      assert.equal((await viaIp(u2, '2001:db8:5:2::1')).statusCode, 201, 'another /64 is a separate bucket');
    } finally {
      await limited.close();
    }
  });
});

describe('platform write routes fail closed (origin)', () => {
  async function snapshot() {
    return (await db.owner.query(`select (select count(*) from app.support_message)::int as m, (select count(*) from app.support_event)::int as e,
      (select string_agg(status, ',' order by id) from app.support_ticket) as s`)).rows[0];
  }

  test('every state-changing /v1/platform route: foreign Origin, missing Origin and text/plain get the plain 404 and change nothing', async () => {
    const s = await signUp(t, 'every-route@example.test');
    const id = await ticketOf(s);
    const routes = registeredRoutes(t.app).filter((r) => r.url.startsWith('/v1/platform') && !['GET', 'HEAD', 'OPTIONS'].includes(r.method));
    assert.ok(routes.length >= 2, `platform write routes: ${routes.length}`);
    const missing = await t.app.inject({ method: 'GET', url: '/v1/platform-missing-route' });
    const before = await snapshot();
    for (const r of routes) {
      const url = r.url.replace(/:(\w+)/g, (_, name: string) => (name === 'ticketId' ? id : '00000000-0000-4000-8000-000000000000'));
      const payload = { body: 'x', internal: false, status: 'closed' };
      const cases = [
        ['foreign', () => admin.s.request({ method: r.method, url, payload, headers: { origin: 'https://evil.example.test' } })],
        ['sibling', () => admin.s.request({ method: r.method, url, payload, headers: { origin: PUBLIC_WEB_URL.replace('web.', 'other.') } })],
        ['missing', () => t.app.inject({ method: r.method as 'POST', url, payload, headers: { cookie: admin.s.cookie }, remoteAddress: admin.s.ip })],
        ['text/plain foreign', () => admin.s.request({ method: r.method, url, payload: '{}', headers: { origin: 'https://evil.example.test', 'content-type': 'text/plain' } })],
        ['text/plain outsider', () => s.request({ method: r.method, url, payload: '{}', headers: { 'content-type': 'text/plain' } })],
        ['percent-encoded path', () => admin.s.request({ method: r.method, url: url.replace('/v1/', '/%76%31/'), payload, headers: { origin: 'https://evil.example.test' } })],
      ] as const;
      for (const [label, send] of cases) {
        const res = await send();
        assert.equal(res.statusCode, 404, `${r.method} ${r.url} ${label}: ${res.statusCode} ${res.body}`);
        assert.equal(res.body, missing.body, `${r.method} ${r.url} ${label}`);
      }
    }
    assert.deepEqual(await snapshot(), before, 'nothing changed');
  });

  test('a platform write route added without the gate\'s origin check never reaches its handler', async () => {
    const extra = await createTestApp(db, { platformAdminIds: ADMIN_IDS });
    try {
      let reached = 0;
      extra.app.post('/v1/platform/unguarded-test-route', async () => { reached++; return { ok: true }; });
      const s = await signUp(extra, 'unguarded@example.test');
      for (const headers of [{}, { origin: 'https://evil.example.test' }, { 'content-type': 'text/plain' }]) {
        const r = await s.request({ method: 'POST', url: '/v1/platform/unguarded-test-route', payload: {}, headers });
        assert.equal(r.statusCode, 404, `${JSON.stringify(headers)}: ${r.statusCode}`);
      }
      assert.equal(reached, 0);
    } finally {
      await extra.close();
    }
  });
});

describe('origin (K45)', () => {
  test('user support writes from another origin or a sibling subdomain are refused', async () => {
    const s = await signUp(t, 'support-origin@example.test');
    const id = await ticketOf(s);
    for (const origin of ['https://evil.example.test', PUBLIC_WEB_URL.replace('web.', 'sibling.'), 'null']) {
      for (const [url, payload] of [['/v1/support/tickets', { type: 'bug', title: 't', description: 'd' }], [`/v1/support/tickets/${id}/messages`, { body: 'x' }]] as const) {
        const r = await s.request({ method: 'POST', url, payload, headers: { origin } });
        assert.equal(r.statusCode, 403, `${origin} ${url}`);
      }
    }
    assert.equal((await db.owner.query(`select count(*)::int as n from app.support_message where ticket_id = $1`, [id])).rows[0].n, 1);
  });
});

describe('concurrency (two real connections, time limited)', () => {
  async function userClient(uid: string): Promise<pg.PoolClient> {
    const c = await db.app.connect();
    await c.query(`set statement_timeout = '10s'`);
    await c.query('begin');
    await c.query(`select set_config('app.user_id', $1, true)`, [uid]);
    return c;
  }
  const withTimeout = <T>(p: Promise<T>, ms = 15_000) => Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

  test('two simultaneous user replies both land, in order, and the status moves once', { timeout: 60_000 }, async () => {
    const email = 'race-replies@example.test';
    const s = await signUp(t, email);
    const id = await ticketOf(s);
    await adminStatus(admin.s, id, 'waiting_for_user');
    const uid = await userId(email);
    const c1 = await userClient(uid);
    const c2 = await userClient(uid);
    try {
      await c1.query(`select app.support_reply($1::uuid, 'first')`, [id]);
      const second = c2.query(`select app.support_reply($1::uuid, 'second')`, [id]);
      await new Promise((r) => setTimeout(r, 200));
      await c1.query('commit');
      await withTimeout(second);
      await c2.query('commit');
    } finally {
      c1.release();
      c2.release();
    }
    const msgs = (await db.owner.query(`select body from app.support_message where ticket_id = $1 order by created_at, id`, [id])).rows.map((r) => r.body);
    assert.deepEqual(msgs.slice(1), ['first', 'second']);
    const events = (await db.owner.query(`select from_status, to_status from app.support_event where ticket_id = $1 and kind = 'status_changed' order by id`, [id])).rows;
    assert.deepEqual(events.map((e) => [e.from_status, e.to_status]), [['new', 'waiting_for_user'], ['waiting_for_user', 'in_review']]);
    // API: two parallel replies.
    const [r1, r2] = await withTimeout(Promise.all([s.post(`/v1/support/tickets/${id}/messages`, { body: 'p1' }), s.post(`/v1/support/tickets/${id}/messages`, { body: 'p2' })]));
    assert.deepEqual([r1.statusCode, r2.statusCode], [201, 201]);
  });

  test('a status change during a user reply waits for it; the event chain stays consistent', { timeout: 60_000 }, async () => {
    const email = 'race-status@example.test';
    const s = await signUp(t, email);
    const id = await ticketOf(s);
    await adminStatus(admin.s, id, 'waiting_for_user');
    const c1 = await userClient(await userId(email));
    const strong = await sessionId(admin.s);
    const c2 = await db.app.connect();
    await c2.query(`set statement_timeout = '10s'`);
    try {
      await c1.query(`select app.support_reply($1::uuid, 'my answer')`, [id]);
      const change = c2.query(`select app.platform_support_set_status($1, null, null, $2::uuid, 'resolved')`, [strong, id]);
      await new Promise((r) => setTimeout(r, 200));
      await c1.query('commit');
      await withTimeout(change);
    } finally {
      c1.release();
      c2.release();
    }
    const ticket = (await db.owner.query(`select status from app.support_ticket where id = $1`, [id])).rows[0];
    assert.equal(ticket.status, 'resolved');
    const events = (await db.owner.query(`select from_status, to_status from app.support_event where ticket_id = $1 and kind = 'status_changed' order by id`, [id])).rows;
    for (let i = 1; i < events.length; i++) assert.equal(events[i].from_status, events[i - 1].to_status, 'each event starts where the previous ended');
    assert.equal(events.at(-1).to_status, ticket.status);
    assert.deepEqual(events.map((e) => e.to_status), ['waiting_for_user', 'in_review', 'resolved']);
  });
});

describe('logs', () => {
  test('ticket content and addresses do not reach the server log', async () => {
    const s = await signUp(t, 'log-user@example.test');
    const id = await ticketOf(s, { title: 'LOG-SECRET-TITLE', description: 'LOG-SECRET-BODY' });
    await adminReply(admin.s, id, 'LOG-SECRET-REPLY');
    await t.mailIdle();
    const log = t.logs.join('\n');
    for (const secret of ['LOG-SECRET-TITLE', 'LOG-SECRET-BODY', 'LOG-SECRET-REPLY', 'sadmin@example.test']) assert.ok(!log.includes(secret), secret);
  });
});
