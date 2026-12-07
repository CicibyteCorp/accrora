// G2 muhasebeci ve mali müşavir (DECISIONS K156–K163):
//  - kullanıcı türü (kendi işletmem / muhasebeci / mali müşavir) kayıtta veya sonra seçilir; HİÇBİR yetki vermez,
//    yetki yalnız organizasyon üyeliğinin rolünden gelir
//  - müşteri paneli yalnız kullanıcının üye olduğu organizasyonları gösterir; onay bekleyen sayısı RLS'nin gösterdiğiyle aynı
//  - rehber (dizin): yalnız açık rızayla yayınlanır, yayından kaldırma hemen gizler (veri silinmez), süzgeçler,
//    "doğrulanmamış" işareti, "Bildir" referansı directory:<kimlik>, köken ve hız sınırları
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, nextIp, PASSWORD, PUBLIC_WEB_URL, Session, signUp, tokenFrom, verifyEmail, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let owner: Session; // işletme sahibi (business), A Co sahibi
let pro: Session; // muhasebeci türü, A Co'da yönetici (onaylayabilir)
let viewerPro: Session; // mali müşavir türü, A Co'da görüntüleyici
let lonely: Session; // muhasebeci türü, hiçbir üyeliği yok
let outsider: Session;
let orgA: string;
let orgB: string; // pro'nun sahibi olduğu ikinci müşteri
let otherOrg: string; // outsider'ın; pro üye değil

async function join(org: string, by: Session, email: string, role: string, type?: string): Promise<Session> {
  const r = await by.post(`/v1/organizations/${org}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUpAs(email, type);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

/** Kayıt formundaki tür seçimiyle kayıt (accountType gövdede). */
async function signUpAs(email: string, accountType?: string): Promise<Session> {
  const s = new Session(t, nextIp());
  const r = await s.post('/auth/sign-up/email', { email, password: PASSWORD, name: email.split('@')[0], ...(accountType ? { accountType } : {}) });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal((await verifyEmail(s, await lastMailTo(t, email))).statusCode, 200);
  assert.equal((await s.post('/auth/sign-in/email', { email, password: PASSWORD })).statusCode, 200);
  return s;
}

async function newOrg(s: Session, displayName: string, extra: Record<string, unknown> = {}) {
  const r = await s.post('/v1/organizations', { displayName, baseCurrency: 'USD', locale: 'en', timezone: 'UTC', ...extra });
  assert.equal(r.statusCode, 201, r.body);
  return r.json().id as string;
}

const meId = async (s: Session) => (await s.get('/v1/me')).json().user.id as string;

const profile = (over: Record<string, unknown> = {}) => ({
  kind: 'accountant', displayName: 'Ayşe Defter', country: 'TR', city: 'İzmir', languages: ['tr', 'en'],
  title: 'Serbest muhasebeci', email: 'ayse@defter.test', phone: '+90 232 000 00 00', website: 'https://defter.test', ...over,
});

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { directoryLimits: { listPerIpHour: 25, listPerIpDay: 100, writesPerUserHour: 12 } });
  owner = await signUpAs('owner@g2.test', 'business');
  orgA = await newOrg(owner, 'A Co', { country: 'TR', baseCurrency: 'TRY' });
  pro = await join(orgA, owner, 'pro@g2.test', 'admin', 'accountant');
  viewerPro = await join(orgA, owner, 'viewer@g2.test', 'viewer', 'advisor');
  lonely = await signUpAs('lonely@g2.test', 'accountant');
  outsider = await signUp(t, 'outsider@g2.test');
  otherOrg = await newOrg(outsider, 'Secret Co', { country: 'JP', baseCurrency: 'JPY' });
  orgB = await newOrg(pro, 'B Client', { country: 'DE', baseCurrency: 'EUR' });
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('account type (K156)', () => {
  test('the type chosen at sign-up is stored on the user and returned by /v1/me', async () => {
    assert.equal((await pro.get('/v1/me')).json().user.accountType, 'accountant');
    assert.equal((await viewerPro.get('/v1/me')).json().user.accountType, 'advisor');
    assert.equal((await owner.get('/v1/me')).json().user.accountType, 'business');
    // Tür seçmeden kayıt (ör. Google): null, ilk açılışta sorulur.
    assert.equal((await outsider.get('/v1/me')).json().user.accountType, null);
  });

  test('an unknown type at sign-up is rejected and creates no user', async () => {
    const s = new Session(t, nextIp());
    for (const accountType of ['owner', 'admin', 'Accountant', '', 7]) {
      const r = await s.post('/auth/sign-up/email', { email: `bad-${String(accountType)}@g2.test`, password: PASSWORD, name: 'x', accountType });
      assert.equal(r.statusCode, 400, `${String(accountType)} ${r.body}`);
    }
    const n = await db.owner.query(`select count(*)::int as n from auth_user where email like 'bad-%@g2.test'`);
    assert.equal(n.rows[0].n, 0);
  });

  test('the type can be changed later in account settings; only the three values', async () => {
    const r = await outsider.put('/v1/me/account-type', { accountType: 'advisor' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await outsider.get('/v1/me')).json().user.accountType, 'advisor');
    for (const accountType of ['owner', 'admin', null, 'x']) {
      assert.equal((await outsider.put('/v1/me/account-type', { accountType })).statusCode, 400, String(accountType));
    }
    assert.equal((await outsider.put('/v1/me/account-type', { accountType: 'business', role: 'owner' })).statusCode, 400, 'strict body');
    assert.equal((await outsider.put('/v1/me/account-type', { accountType: 'business' })).statusCode, 200);
  });

  test('Better Auth update-user cannot set an invalid type', async () => {
    const r = await outsider.post('/auth/update-user', { accountType: 'owner' });
    assert.notEqual(r.statusCode, 200);
    assert.equal((await outsider.get('/v1/me')).json().user.accountType, 'business');
  });

  test('changing the type needs the web origin and JSON', async () => {
    const r = await outsider.request({ method: 'PUT', url: '/v1/me/account-type', payload: { accountType: 'advisor' }, headers: { origin: 'https://evil.test' } });
    assert.equal(r.statusCode, 403);
    assert.equal(r.json().error.code, 'origin_forbidden');
    assert.equal((await outsider.request({ method: 'PUT', url: '/v1/me/account-type', payload: 'accountType=advisor', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).statusCode, 415);
  });

  test('the type grants no permission: an accountant with no membership sees nothing', async () => {
    assert.deepEqual((await lonely.get('/v1/me')).json().organizations, []);
    assert.deepEqual((await lonely.get('/v1/me/clients')).json().items, []);
    for (const org of [orgA, orgB, otherOrg]) {
      assert.equal((await lonely.get(`/v1/organizations/${org}`)).statusCode, 404);
      assert.equal((await lonely.get(`/v1/organizations/${org}/journal-entries`)).statusCode, 404);
    }
    const id = await meId(lonely);
    const rows = await asApp(db.app, { userId: id, tenantId: orgA }, (c) => c.query('select count(*)::int as n from journal_entry'));
    assert.equal(rows.rows[0].n, 0);
  });

  test('the type grants no permission: an advisor with the viewer role is still a viewer', async () => {
    const accounts = await viewerPro.post(`/v1/organizations/${orgA}/accounts/apply-template`, { templateKey: 'service', confirm: true });
    assert.equal(accounts.statusCode, 403);
    assert.equal((await viewerPro.post(`/v1/organizations/${orgA}/invitations`, { email: 'x@g2.test', role: 'member' })).statusCode, 403);
    assert.equal((await viewerPro.patch(`/v1/organizations/${orgA}/ledger/settings`, { requireApproval: false })).statusCode, 403);
    assert.equal((await viewerPro.post(`/v1/organizations/${orgA}/export`, {})).statusCode, 403);
    const row = (await viewerPro.get('/v1/me/clients')).json().items.find((o: { id: string }) => o.id === orgA);
    assert.equal(row.role, 'viewer');
    assert.equal(row.pendingApprovals, null, 'a viewer cannot approve, so no approval count');
  });
});

describe('client panel (K157)', () => {
  test('lists exactly the organizations the user is a member of, with name, country, currency, role', async () => {
    const r = await pro.get('/v1/me/clients');
    assert.equal(r.statusCode, 200, r.body);
    const items = r.json().items as { id: string; displayName: string; country: string | null; baseCurrency: string; role: string }[];
    assert.deepEqual(items.map((o) => o.id).sort(), [orgA, orgB].sort());
    const a = items.find((o) => o.id === orgA)!;
    assert.deepEqual([a.displayName, a.country, a.baseCurrency, a.role], ['A Co', 'TR', 'TRY', 'admin']);
    const b = items.find((o) => o.id === orgB)!;
    assert.deepEqual([b.displayName, b.country, b.baseCurrency, b.role], ['B Client', 'DE', 'EUR', 'owner']);
    // Logo (yoksa null → baş harfler); satırlar tek toplu okumadan gelir.
    for (const o of items as unknown as Record<string, unknown>[]) assert.ok('logoId' in o && (o.logoId === null || typeof o.logoId === 'string'));
    assert.ok(!JSON.stringify(r.json()).includes('Secret Co'));
  });

  test('no cross-user ids: query parameters cannot widen the list', async () => {
    const r = await pro.get(`/v1/me/clients?userId=${await meId(outsider)}&id=${otherOrg}`);
    assert.ok([200, 400].includes(r.statusCode));
    if (r.statusCode === 200) assert.ok(!r.json().items.some((o: { id: string }) => o.id === otherOrg));
    assert.equal((await outsider.get('/v1/me/clients')).json().items.some((o: { id: string }) => o.id === orgA), false);
  });

  test('needs a session', async () => {
    const anon = new Session(t, nextIp());
    assert.equal((await anon.get('/v1/me/clients')).statusCode, 401);
  });

  test('pending approvals = entries waiting that this user may approve (four-eyes), matching RLS', async () => {
    const base = `/v1/organizations/${orgA}`;
    assert.equal((await owner.post(`${base}/accounts/apply-template`, { templateKey: 'service', confirm: true })).statusCode, 201);
    const accounts = (await owner.get(`${base}/accounts`)).json() as { id: string; subtype: string }[];
    const cash = accounts.find((a) => a.subtype === 'cash_bank')!.id;
    const sales = accounts.find((a) => a.subtype === 'sales')!.id;
    assert.equal((await owner.patch(`${base}/ledger/settings`, { requireApproval: true })).statusCode, 200);
    const lines = [{ accountId: cash, amount: '5.00' }, { accountId: sales, amount: '-5.00' }];
    const make = async (s: Session) => {
      const e = await s.post(`${base}/journal-entries`, { date: '2026-11-20', description: 'g2', lines });
      assert.equal(e.statusCode, 201, e.body);
      assert.equal((await s.post(`${base}/journal-entries/${e.json().id}/submit`)).statusCode, 200);
    };
    await make(owner);
    await make(owner);
    await make(pro); // pro'nun kendi kaydı: dört göz, pro onaylayamaz
    const draft = await owner.post(`${base}/journal-entries`, { date: '2026-11-20', description: 'draft', lines });
    assert.equal(draft.statusCode, 201);
    const row = (await pro.get('/v1/me/clients')).json().items.find((o: { id: string }) => o.id === orgA);
    assert.equal(row.pendingApprovals, 2);
    assert.match(row.lastActivityAt, /^\d{4}-\d{2}-\d{2}T/);
    // Aynı sayı RLS altındaki doğrudan sorguyla.
    const proId = await meId(pro);
    const rls = await asApp(db.app, { userId: proId, tenantId: orgA }, (c) => c.query(
      `select count(*)::int as n from journal_entry where status = 'pending_approval' and not ($1 = any(contributors))`, [proId]));
    assert.equal(rls.rows[0].n, 2);
    // Sahip için: kendi iki kaydı hariç, pro'nunki.
    assert.equal((await owner.get('/v1/me/clients')).json().items.find((o: { id: string }) => o.id === orgA).pendingApprovals, 1);
    // Boş müşteri: 0 ve etkinlik yok.
    const b = (await pro.get('/v1/me/clients')).json().items.find((o: { id: string }) => o.id === orgB);
    assert.equal(b.pendingApprovals, 0);
    assert.equal(b.lastActivityAt, null);
  });

  test('a new client organization: the accountant becomes owner and can invite the business owner (existing invite flow)', async () => {
    const id = await newOrg(lonely, 'Fresh Client', { country: 'TR', baseCurrency: 'TRY' });
    const items = (await lonely.get('/v1/me/clients')).json().items as { id: string; role: string }[];
    assert.deepEqual(items.map((o) => [o.id, o.role]), [[id, 'owner']]);
    const inv = await lonely.post(`/v1/organizations/${id}/invitations`, { email: 'boss@fresh.test', role: 'admin' });
    assert.equal(inv.statusCode, 201, inv.body);
    // Davet sahipliği vermez (mevcut kural sürer).
    assert.equal((await lonely.post(`/v1/organizations/${id}/invitations`, { email: 'boss2@fresh.test', role: 'owner' })).statusCode, 400);
  });
});

describe('directory (K158–K161)', () => {
  let entryId: string;

  test('nothing is listed before an explicit publish; saving a profile does not publish it', async () => {
    const r = await pro.put('/v1/directory/me', profile());
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().published, false);
    entryId = r.json().id;
    const anon = new Session(t, nextIp());
    const list = await anon.get('/v1/directory');
    assert.equal(list.statusCode, 200, list.body);
    assert.equal(list.json().items.some((e: { id: string }) => e.id === entryId), false);
  });

  test('publishing lists the profile publicly with the unverified flag and no user id or pricing', async () => {
    assert.equal((await pro.post('/v1/directory/me/publish', {})).statusCode, 200);
    const anon = new Session(t, nextIp());
    const items = (await anon.get('/v1/directory')).json().items as Record<string, unknown>[];
    const e = items.find((x) => x.id === entryId)!;
    assert.ok(e, 'published entry is listed');
    assert.equal(e.verified, false);
    assert.deepEqual([e.kind, e.displayName, e.country, e.city, e.languages, e.title, e.email, e.phone, e.website],
      ['accountant', 'Ayşe Defter', 'TR', 'İzmir', ['tr', 'en'], 'Serbest muhasebeci', 'ayse@defter.test', '+90 232 000 00 00', 'https://defter.test']);
    const proId = await meId(pro);
    const text = JSON.stringify(items);
    assert.ok(!text.includes(proId), 'no account id');
    assert.ok(!/price|fee|commission|userId|user_id/i.test(text));
  });

  test('filters: type (accountant and advisor separately), country, city, language', async () => {
    const advisor = await signUpAs('adv@g2.test', 'advisor');
    assert.equal((await advisor.put('/v1/directory/me', profile({ kind: 'advisor', displayName: 'Mehmet Müşavir', city: 'Ankara', languages: ['tr', 'de'], email: 'm@m.test' }))).statusCode, 200);
    assert.equal((await advisor.post('/v1/directory/me/publish', {})).statusCode, 200);
    const anon = new Session(t, nextIp());
    const names = async (q: string) => ((await anon.get(`/v1/directory${q}`)).json().items as { displayName: string }[]).map((e) => e.displayName).sort();
    assert.deepEqual(await names('?kind=accountant'), ['Ayşe Defter']);
    assert.deepEqual(await names('?kind=advisor'), ['Mehmet Müşavir']);
    assert.deepEqual(await names('?country=TR'), ['Ayşe Defter', 'Mehmet Müşavir']);
    assert.deepEqual(await names('?country=DE'), []);
    assert.deepEqual(await names('?city=ankara'), ['Mehmet Müşavir']);
    assert.deepEqual(await names('?language=de'), ['Mehmet Müşavir']);
    assert.deepEqual(await names('?language=en&kind=accountant&country=TR&city=%C4%B0zmir'), ['Ayşe Defter']);
    for (const q of ['?kind=owner', '?country=tr', '?country=XK', '?language=EN', `?city=${'a'.repeat(200)}`, '?page=-1']) {
      assert.equal((await anon.get(`/v1/directory${q}`)).statusCode, 400, q);
    }
  });

  test('unpublish hides the profile immediately but keeps the data; republish shows it again', async () => {
    assert.equal((await pro.post('/v1/directory/me/unpublish', {})).statusCode, 200);
    const anon = new Session(t, nextIp());
    assert.equal((await anon.get('/v1/directory')).json().items.some((e: { id: string }) => e.id === entryId), false);
    const mine = await pro.get('/v1/directory/me');
    assert.equal(mine.json().profile.published, false);
    assert.equal(mine.json().profile.displayName, 'Ayşe Defter', 'data kept');
    const raw = await db.owner.query('select count(*)::int as n from app.directory_profile where id = $1', [entryId]);
    assert.equal(raw.rows[0].n, 1);
    assert.equal((await pro.post('/v1/directory/me/publish', {})).statusCode, 200);
    assert.equal((await anon.get('/v1/directory')).json().items.some((e: { id: string }) => e.id === entryId), true);
  });

  test('the owner deletes only their own profile (K168): API and RLS; an audit entry without the profile contents', async () => {
    const victim = await signUpAs('victim@g2.test', 'advisor');
    const v = await victim.put('/v1/directory/me', profile({ kind: 'advisor', displayName: 'Kurban Profil', email: 'victim@v.test' }));
    assert.equal(v.statusCode, 200);
    const victimProfile = v.json().id as string;
    // Başkası silemez: API yalnız kendi satırını hedefler; doğrudan veritabanında da RLS satırı göstermez.
    assert.equal((await lonely.delete('/v1/directory/me')).statusCode, 409, 'no own profile');
    await asApp(db.app, { userId: await meId(outsider) }, (c) => c.query('delete from app.directory_profile where id = $1', [victimProfile]));
    assert.equal((await db.owner.query('select count(*)::int as n from app.directory_profile where id = $1', [victimProfile])).rows[0].n, 1);
    // Köken ve oturum.
    assert.equal((await victim.request({ method: 'DELETE', url: '/v1/directory/me', headers: { origin: `${PUBLIC_WEB_URL}.evil.test` } })).statusCode, 403);
    assert.equal((await new Session(t, nextIp()).delete('/v1/directory/me')).statusCode, 401);
    // Sahibi siler.
    const r = await victim.delete('/v1/directory/me');
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((await victim.get('/v1/directory/me')).json().profile, null);
    assert.equal((await db.owner.query('select count(*)::int as n from app.directory_profile where id = $1', [victimProfile])).rows[0].n, 0);
    const victimId = await meId(victim);
    const audit = (await db.owner.query(`select * from app.directory_audit_log where user_id = $1`, [victimId])).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].action, 'directory.profile.deleted');
    assert.equal(audit[0].profile_id, victimProfile);
    const text = JSON.stringify(audit);
    for (const leak of ['Kurban Profil', 'victim@v.test', 'İzmir', 'defter.test', '+90']) assert.ok(!text.includes(leak), leak);
    // Uygulama rolü denetim kaydını okuyamaz/değiştiremez.
    await assert.rejects(asApp(db.app, { userId: victimId }, (c) => c.query('select * from app.directory_audit_log')), /permission denied/);
    await assert.rejects(db.owner.query(`update app.directory_audit_log set action = 'x'`), /audit_log_is_append_only/);
    assert.equal((await victim.delete('/v1/directory/me')).statusCode, 409, 'nothing left to delete');
  });

  test('a profile belongs only to its user; RLS hides unpublished profiles of others', async () => {
    assert.equal((await pro.post('/v1/directory/me/unpublish', {})).statusCode, 200);
    const outId = await meId(outsider);
    const seen = await asApp(db.app, { userId: outId }, (c) => c.query('select count(*)::int as n from app.directory_profile where id = $1', [entryId]));
    assert.equal(seen.rows[0].n, 0);
    await assert.rejects(asApp(db.app, { userId: outId }, (c) => c.query(`update app.directory_profile set display_name = 'hacked' where id = $1 returning id`, [entryId])
      .then((r) => { if (r.rowCount === 0) throw new Error('no row'); })));
    // Silme yetkisi yalnız kendi satırına (K168): başkasının profili RLS ile görünmez, silinmez.
    await asApp(db.app, { userId: outId }, (c) => c.query('delete from app.directory_profile'));
    assert.equal((await db.owner.query('select count(*)::int as n from app.directory_profile where id = $1', [entryId])).rows[0].n, 1);
    assert.equal((await outsider.get('/v1/directory/me')).json().profile ?? null, null);
    assert.equal((await pro.post('/v1/directory/me/publish', {})).statusCode, 200);
  });

  test('profile validation: kind, country, languages, contact, website scheme, strict body', async () => {
    const bad = [
      profile({ kind: 'business' }), profile({ kind: 'owner' }), profile({ country: 'XK' }), profile({ languages: [] }),
      profile({ languages: ['EN'] }), profile({ displayName: '' }), profile({ displayName: 'a\u0007b' }),
      profile({ website: 'javascript:alert(1)' }), profile({ website: 'ftp://x.test' }), profile({ email: 'not-an-email' }),
      profile({ phone: '<b>1</b>' }), profile({ email: null, phone: null, website: null }), { ...profile(), published: true },
      { ...profile(), price: 100 },
    ];
    for (const b of bad) assert.equal((await pro.put('/v1/directory/me', b)).statusCode, 400, JSON.stringify(b));
  });

  test('publishing without a profile is 409; writes need the web origin and a session', async () => {
    const fresh = await signUpAs('fresh@g2.test', 'advisor');
    const r = await fresh.post('/v1/directory/me/publish', {});
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error.code, 'directory_profile_missing');
    for (const [method, url] of [['PUT', '/v1/directory/me'], ['POST', '/v1/directory/me/publish'], ['POST', '/v1/directory/me/unpublish']] as const) {
      const x = await pro.request({ method, url, payload: profile(), headers: { origin: `${PUBLIC_WEB_URL}.evil.test` } });
      assert.equal(x.statusCode, 403, url);
    }
    const anon = new Session(t, nextIp());
    assert.equal((await anon.put('/v1/directory/me', profile())).statusCode, 401);
    assert.equal((await anon.get('/v1/directory/me')).statusCode, 401);
  });

  test('the report link opens a correction ticket with ref directory:<id>', async () => {
    const r = await outsider.post('/v1/support/tickets', { type: 'correction', title: 'Wrong phone', description: 'The phone is wrong.', ref: `directory:${entryId}` });
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(r.json().ref, `directory:${entryId}`);
    for (const ref of ['directory:', 'directory:A', 'directory:a/b', 'directories:x']) {
      assert.equal((await outsider.post('/v1/support/tickets', { type: 'correction', title: 'x', description: 'x', ref })).statusCode, 400, ref);
    }
    assert.equal((await outsider.post('/v1/support/tickets', { type: 'bug', title: 'x', description: 'x', ref: `directory:${entryId}` })).statusCode, 400);
  });

  test('the database CHECK accepts directory: references and still rejects others', async () => {
    const id = await meId(outsider);
    await assert.rejects(db.owner.query(`insert into app.support_ticket (user_id, type, title, ref) values ($1, 'correction', 't', 'dir:x')`, [id]));
    await db.owner.query(`insert into app.support_ticket (user_id, type, title, ref) values ($1, 'correction', 't', $2)`, [id, `directory:${entryId}`]);
  });

  test('profile writes are rate limited per user (429)', async () => {
    const s = await signUpAs('busy@g2.test', 'accountant');
    let last = 0;
    for (let i = 0; i < 14; i++) last = (await s.put('/v1/directory/me', profile({ displayName: `Busy ${i}` }))).statusCode;
    assert.equal(last, 429);
  });

  test('the public list is rate limited per client address (429)', async () => {
    const anon = new Session(t, nextIp());
    let last = 0;
    for (let i = 0; i < 27; i++) last = (await anon.get('/v1/directory')).statusCode;
    assert.equal(last, 429);
  });
});
