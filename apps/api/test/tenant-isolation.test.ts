// Kiracılar arası erişim test paketi — API katmanı.
// M1 kabulü: kullanıcı kayıt olur, organizasyon kurar, ekip arkadaşı davet eder;
// başka kiracının verisine hiçbir uç noktadan erişemez.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { AuditEntry, Invitation, Member, Organization } from '@accrora/api-client/contract';
import { createTestDatabase, type TestDatabase } from './helpers/db.ts';
import {
  createOrganization,
  createTestApp,
  lastMailTo,
  Session,
  nextIp,
  signUp,
  tokenFrom,
  type TestApp,
} from './helpers/app.ts';
import { registeredRoutes } from '../src/app.ts';

let db: TestDatabase;
let t: TestApp;
let alice: Session;
let bob: Session;
let carol: Session;
let orgA: string;
let orgB: string;
let carolInvitationId: string;

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db);
  alice = await signUp(t, 'alice@a.test');
  bob = await signUp(t, 'bob@b.test');
  orgA = await createOrganization(alice, 'Org A');
  orgB = await createOrganization(bob, 'Org B');
});

after(async () => {
  await t?.close();
  await db?.close();
});

describe('acceptance flow', () => {
  test('owner invites a teammate who signs up and joins', async () => {
    const r = await alice.post(`/v1/organizations/${orgA}/invitations`, { email: 'carol@a.test', role: 'member' });
    assert.equal(r.statusCode, 201, r.body);
    const invitation = Invitation.parse(r.json());
    carolInvitationId = invitation.id;
    assert.equal(invitation.status, 'pending');
    assert.equal('token' in r.json(), false, 'token must only travel by email');

    const token = tokenFrom(lastMailTo(t.mailer, 'carol@a.test'));
    carol = await signUp(t, 'carol@a.test');
    const accepted = await carol.post('/v1/invitations/accept', { token });
    assert.equal(accepted.statusCode, 200, accepted.body);
    assert.deepEqual(accepted.json(), { organizationId: orgA, role: 'member' });

    const orgs = await carol.get('/v1/organizations');
    assert.deepEqual(orgs.json().map((o: Organization) => o.id), [orgA]);
    const members = await alice.get(`/v1/organizations/${orgA}/members`);
    const list = Member.array().parse(members.json());
    assert.deepEqual(list.map((m) => [m.email, m.role]).sort(), [['alice@a.test', 'owner'], ['carol@a.test', 'member']]);
  });

  test('each user lists only their own organizations', async () => {
    const a = Organization.array().parse((await alice.get('/v1/organizations')).json());
    const b = Organization.array().parse((await bob.get('/v1/organizations')).json());
    assert.deepEqual(a.map((o) => o.id), [orgA]);
    assert.deepEqual(b.map((o) => o.id), [orgB]);
    assert.equal(a[0]?.role, 'owner');
  });

  test('the audit trail records the flow for the tenant only', async () => {
    const r = await alice.get(`/v1/organizations/${orgA}/audit`);
    assert.equal(r.statusCode, 200);
    const entries = AuditEntry.array().parse(r.json());
    const actions = entries.map((e) => e.action);
    for (const a of ['organization.created', 'invitation.created', 'invitation.accepted']) {
      assert.ok(actions.includes(a), a);
    }
    const b = AuditEntry.array().parse((await bob.get(`/v1/organizations/${orgB}/audit`)).json());
    assert.ok(b.every((e) => !['invitation.created', 'invitation.accepted'].includes(e.action)));
    assert.ok(b.every((e) => e.targetId !== orgA));
  });
});

const ledgerIds = { account: '', entry: '', contact: '', document: '', attachment: '' };

describe('cross-tenant access', () => {
  before(async () => {
    // Kiracı A'da gerçek bir hesap ve kesinleşmiş kayıt: B bunların kimliğini bilse bile ulaşamamalı.
    const tpl = await alice.post(`/v1/organizations/${orgA}/accounts/apply-template`, { templateKey: 'simple', confirm: true });
    const accounts = tpl.json() as { id: string; subtype: string }[];
    const cash = accounts.find((a) => a.subtype === 'cash_bank')!.id;
    const sales = accounts.find((a) => a.subtype === 'sales')!.id;
    const entry = await alice.post(`/v1/organizations/${orgA}/journal-entries`, {
      date: '2026-11-20', description: 'A only', post: true,
      lines: [{ accountId: cash, amount: '10.00' }, { accountId: sales, amount: '-10.00' }],
    });
    ledgerIds.account = cash;
    ledgerIds.entry = entry.json().id;
    const bank = accounts.find((a) => a.subtype === 'cash_bank' && a.id !== cash)!.id;
    const software = accounts.find((a) => a.subtype === 'software')!.id;
    ledgerIds.contact = (await alice.post(`/v1/organizations/${orgA}/contacts`, { kind: 'vendor', name: 'Vendor A' })).json().id;
    const doc = await alice.post(`/v1/organizations/${orgA}/documents`, {
      kind: 'expense', date: '2026-11-20', amount: '5.00', contactId: ledgerIds.contact, categoryAccountId: software, paymentAccountId: bank,
    });
    ledgerIds.document = doc.json().id;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    ledgerIds.attachment = (await alice.upload(`/v1/organizations/${orgA}/documents/${ledgerIds.document}/attachments`, png, 'r.png')).json().id;
  });

  test('every tenant route answers 404 to a non-member', async () => {
    const tenantRoutes = registeredRoutes(t.app).filter((r) => r.url.startsWith('/v1/organizations/:id'));
    assert.ok(tenantRoutes.length >= 25, `expected tenant routes, got ${tenantRoutes.length}`);
    assert.ok(ledgerIds.account && ledgerIds.entry && ledgerIds.document && ledgerIds.attachment, 'fixtures exist');
    const members = Member.array().parse((await alice.get(`/v1/organizations/${orgA}/members`)).json());
    const someUser = members[0]!.userId;
    for (const route of tenantRoutes) {
      const url = route.url
        .replace(':id', orgA)
        .replace(':userId', someUser)
        .replace(':invitationId', carolInvitationId)
        .replace(':accountId', ledgerIds.account)
        .replace(':entryId', ledgerIds.entry)
        .replace(':contactId', ledgerIds.contact)
        .replace(':documentId', ledgerIds.document)
        .replace(':attachmentId', ledgerIds.attachment);
      const payload = route.method === 'GET' || route.method === 'DELETE'
        ? undefined
        : route.url.endsWith('/invitations') ? { email: 'mallory@b.test', role: 'admin' } : { role: 'viewer' };
      const r = await bob.request({ method: route.method, url, ...(payload ? { payload } : {}) });
      assert.equal(r.statusCode, 404, `${route.method} ${route.url}: ${r.statusCode} ${r.body}`);
      assert.equal(r.json().error.code, 'not_found');
    }
  });

  test('nothing in tenant A changed after the attempts', async () => {
    const members = Member.array().parse((await alice.get(`/v1/organizations/${orgA}/members`)).json());
    assert.deepEqual(members.map((m) => m.role).sort(), ['member', 'owner']);
    const invitations = Invitation.array().parse((await alice.get(`/v1/organizations/${orgA}/invitations`)).json());
    assert.ok(invitations.every((i) => i.email !== 'mallory@b.test'));
    const org = Organization.parse((await alice.get(`/v1/organizations/${orgA}`)).json());
    assert.equal(org.displayName, 'Org A');
    const entries = await db.owner.query(`select status, count(*)::int as n from journal_entry where tenant_id = $1 group by status`, [orgA]);
    assert.deepEqual(entries.rows.sort((a, b) => a.status.localeCompare(b.status)), [{ status: 'draft', n: 1 }, { status: 'posted', n: 1 }], 'no reversal, extra draft or change from tenant B');
    const attachments = await db.owner.query(`select count(*)::int as n from attachment where tenant_id = $1`, [orgA]);
    assert.equal(attachments.rows[0].n, 1, 'tenant B could not attach');
    const contact = await db.owner.query(`select name, status from contact where id = $1`, [ledgerIds.contact]);
    assert.deepEqual(contact.rows[0], { name: 'Vendor A', status: 'active' });
    const account = await db.owner.query(`select status from account where id = $1`, [ledgerIds.account]);
    assert.equal(account.rows[0].status, 'active');
  });

  test('malformed ids are 404, not errors', async () => {
    for (const id of ['not-a-uuid', "1' or '1'='1", '00000000-0000-0000-0000-000000000000']) {
      const r = await bob.get(`/v1/organizations/${encodeURIComponent(id)}`);
      assert.equal(r.statusCode, 404, id);
    }
  });

  test('a token for someone else cannot be used', async () => {
    await alice.post(`/v1/organizations/${orgA}/invitations`, { email: 'dave@d.test', role: 'admin' });
    const token = tokenFrom(lastMailTo(t.mailer, 'dave@d.test'));
    const r = await bob.post('/v1/invitations/accept', { token });
    assert.equal(r.statusCode, 400);
    assert.equal(r.json().error.code, 'invitation_invalid');
    const orgs = Organization.array().parse((await bob.get('/v1/organizations')).json());
    assert.deepEqual(orgs.map((o) => o.id), [orgB]);
  });

  test('a client-supplied tenant header is ignored', async () => {
    const r = await bob.request({ method: 'GET', url: '/v1/organizations', headers: { 'x-tenant-id': orgA } });
    assert.deepEqual(r.json().map((o: Organization) => o.id), [orgB]);
  });
});

describe('role permissions inside a tenant', () => {
  test('a member can read the team but cannot invite, change roles or read the audit log', async () => {
    assert.equal((await carol.get(`/v1/organizations/${orgA}/members`)).statusCode, 200);
    const invite = await carol.post(`/v1/organizations/${orgA}/invitations`, { email: 'x@a.test', role: 'admin' });
    assert.equal(invite.statusCode, 403);
    const members = Member.array().parse((await carol.get(`/v1/organizations/${orgA}/members`)).json());
    const aliceId = members.find((m) => m.email === 'alice@a.test')!.userId;
    assert.equal((await carol.patch(`/v1/organizations/${orgA}/members/${aliceId}`, { role: 'viewer' })).statusCode, 403);
    assert.equal((await carol.get(`/v1/organizations/${orgA}/audit`)).statusCode, 403);
    assert.equal((await carol.get(`/v1/organizations/${orgA}/invitations`)).statusCode, 403);
  });

  test('an expired invitation does not block a new one to the same address', async () => {
    const first = await alice.post(`/v1/organizations/${orgA}/invitations`, { email: 'late@a.test', role: 'viewer' });
    assert.equal(first.statusCode, 201, first.body);
    const firstId = first.json().id;
    await db.owner.query(`update invitation set expires_at = now() - interval '1 second' where id = $1`, [firstId]);
    const again = await alice.post(`/v1/organizations/${orgA}/invitations`, { email: 'late@a.test', role: 'viewer' });
    assert.equal(again.statusCode, 201, again.body);
    const stored = await db.owner.query(`select id, revoked_at from invitation where lower(email) = 'late@a.test' order by created_at`);
    assert.equal(stored.rowCount, 2, 'the expired invitation is kept, not deleted');
    assert.equal(stored.rows[0].id, firstId);
    assert.ok(stored.rows[0].revoked_at, 'the expired invitation is closed');
    assert.equal(stored.rows[1].revoked_at, null);
  });

  test('a pending invitation still blocks a duplicate', async () => {
    const r = await alice.post(`/v1/organizations/${orgA}/invitations`, { email: 'late@a.test', role: 'viewer' });
    assert.equal(r.statusCode, 409);
  });

  test('an unknown currency is rejected', async () => {
    const r = await alice.post('/v1/organizations', { displayName: 'X', baseCurrency: 'XXX', locale: 'en', timezone: 'UTC' });
    assert.equal(r.statusCode, 400);
  });

  test('ownership cannot be granted through an invitation', async () => {
    const r = await alice.post(`/v1/organizations/${orgA}/invitations`, { email: 'o@a.test', role: 'owner' });
    assert.equal(r.statusCode, 400);
  });

  test('the last owner cannot be demoted', async () => {
    const members = Member.array().parse((await alice.get(`/v1/organizations/${orgA}/members`)).json());
    const aliceId = members.find((m) => m.email === 'alice@a.test')!.userId;
    const r = await alice.patch(`/v1/organizations/${orgA}/members/${aliceId}`, { role: 'admin' });
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().error.code, 'last_owner');
  });
});

describe('unauthenticated access', () => {
  test('is refused everywhere under /v1 except health', async () => {
    const anon = new Session(t, nextIp());
    for (const route of registeredRoutes(t.app).filter((r) => r.url.startsWith('/v1/') && r.url !== '/v1/health')) {
      const url = route.url.replace(':id', orgA).replace(':userId', 'x').replace(':invitationId', carolInvitationId)
        .replace(':accountId', ledgerIds.account).replace(':entryId', ledgerIds.entry)
        .replace(':contactId', ledgerIds.contact)
        .replace(':documentId', ledgerIds.document)
        .replace(':attachmentId', ledgerIds.attachment);
      const r = await anon.request({ method: route.method, url, ...(['POST', 'PATCH', 'PUT'].includes(route.method) ? { payload: {} } : {}) });
      assert.equal(r.statusCode, 401, `${route.method} ${route.url}`);
    }
  });

  test('an unverified user cannot create an organization', async () => {
    const s = new Session(t, nextIp());
    await s.post('/auth/sign-up/email', { email: 'unverified@u.test', password: 'another long password 99', name: 'U' });
    const signIn = await s.post('/auth/sign-in/email', { email: 'unverified@u.test', password: 'another long password 99' });
    assert.equal(signIn.statusCode, 403, 'sign-in requires a verified email');
    const r = await s.post('/v1/organizations', { displayName: 'U', baseCurrency: 'USD', locale: 'en', timezone: 'UTC' });
    assert.equal(r.statusCode, 401);
  });
});
