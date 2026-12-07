// M5 — banka ekstresi aktarımı ve mutabakat (K201–K208, A46–A50, migrasyon 0036).
// İçe aktarma çekirdeği (K134–K140) yeniden kullanılır: yükle → sütun eşleme → önizleme → hep ya da hiç → geri al.
// Önce güvenlik (rol, kiracı yalıtımı API ve RLS), sonra ayrıştırma (TR/EN, belirsizlikte sor), mükerrer (K39 ruhu:
// gösterilir, sessizce atılmaz), eşleştirme (öneri + onay, tutar eşit), satırdan kayıt (tek kayıt yolu, dört göz),
// mutabakat farkı (elle hesaplanmış örnek), kilit (eşleşmeler ve dönem değişmez) ve kilidi açma (sahip/yönetici + gerekçe + denetim).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { asApp, createTestDatabase, type TestDatabase } from './helpers/db.ts';
import { createTestApp, lastMailTo, Session, signUp, tokenFrom, type TestApp } from './helpers/app.ts';

let db: TestDatabase;
let t: TestApp;
let alice: Session; // A sahibi
let dan: Session; // A yöneticisi
let carol: Session; // A muhasebecisi
let mike: Session; // A üyesi
let eve: Session; // A izleyicisi
let bob: Session; // B sahibi
let orgA: string;
let orgB: string;
let aliceId: string;
let bobId: string;
const acc = {} as { bank: string; bank2: string; recon: string; card: string; usd: string; fees: string; sales: string; equity: string };
let bAccount: string;

const LIMITS = { maxBytes: 64 * 1024, maxRows: 200, uploadsPerUserHour: 1000, uploadsPerOrgDay: 1000, ttlSeconds: 600 };

const org = (o: string) => `/v1/organizations/${o}`;
const imports = (o: string) => `${org(o)}/imports`;
const bank = (o: string) => `${org(o)}/bank`;

async function member(owner: Session, o: string, email: string, role: string): Promise<Session> {
  const r = await owner.post(`${org(o)}/invitations`, { email, role });
  assert.equal(r.statusCode, 201, r.body);
  const token = tokenFrom(await lastMailTo(t, email));
  const s = await signUp(t, email);
  assert.equal((await s.post('/v1/invitations/accept', { token })).statusCode, 200);
  return s;
}

async function newOrg(s: Session, name: string, baseCurrency = 'TRY'): Promise<string> {
  const r = await s.post('/v1/organizations', { displayName: name, baseCurrency, locale: 'tr', timezone: 'Europe/Istanbul' });
  assert.equal(r.statusCode, 201, r.body);
  return r.json().id;
}

async function account(s: Session, o: string, code: string, name: string, type: string, subtype: string, currency?: string): Promise<string> {
  const r = await s.post(`${org(o)}/accounts`, { code, name, type, subtype, ...(currency ? { currency } : {}) });
  assert.equal(r.statusCode, 201, r.body);
  return r.json().id;
}

/** Kesinleşmiş yevmiye kaydı; ilk satır banka hesabına, ikincisi karşı hesaba. Banka satırının kimliğini döndürür. */
async function posted(s: Session, o: string, date: string, bankAccount: string, other: string, amount: string, description = 'entry'): Promise<{ entryId: string; lineId: string }> {
  const neg = amount.startsWith('-') ? amount.slice(1) : `-${amount}`;
  const r = await s.post(`${org(o)}/journal-entries`, {
    date, description, post: true,
    lines: [{ accountId: bankAccount, amount }, { accountId: other, amount: neg }],
  });
  assert.equal(r.statusCode, 201, r.body);
  const e = r.json();
  return { entryId: e.id, lineId: e.lines.find((l: { accountId: string }) => l.accountId === bankAccount).id };
}

const file = (lines: string[]) => Buffer.from(lines.join('\r\n'), 'utf8');

async function upload(s: Session, o: string, accountId: string | null, body: Buffer, name = 'ekstre.csv') {
  return s.upload(`${imports(o)}?kind=bank_statement${accountId ? `&accountId=${accountId}` : ''}`, body, name);
}

async function staged(s: Session, o: string, accountId: string, body: Buffer): Promise<string> {
  const r = await upload(s, o, accountId, body);
  assert.equal(r.statusCode, 201, r.body);
  return r.json().id;
}

type Mapping = Record<string, number | null>;
async function importFile(s: Session, o: string, accountId: string, body: Buffer, mapping: Mapping, extra: Record<string, unknown> = {}) {
  const id = await staged(s, o, accountId, body);
  const ap = await s.post(`${imports(o)}/${id}/apply`, { mapping, confirm: true, ...extra });
  assert.equal(ap.statusCode, 200, ap.body);
  return { id, ...ap.json() };
}

const TR_MAP = { date: 0, description: 1, amount: 2, balance: 3, reference: 4 };

async function lines(s: Session, o: string, accountId: string, filter = 'all') {
  const r = await s.get(`${bank(o)}/accounts/${accountId}/lines?filter=${filter}`);
  assert.equal(r.statusCode, 200, r.body);
  return r.json() as { id: string; date: string; description: string; amount: string; matchId: string | null; reference: string | null; duplicateReason: string | null }[];
}

async function auditOf(s: Session, o: string) {
  const r = await s.get(`${org(o)}/audit`);
  assert.equal(r.statusCode, 200, r.body);
  return r.json() as { action: string; targetId: string | null; metadata: Record<string, unknown> }[];
}

before(async () => {
  db = await createTestDatabase();
  t = await createTestApp(db, { importLimits: LIMITS });
  alice = await signUp(t, 'alice@bank.test');
  bob = await signUp(t, 'bob@bank.test');
  aliceId = (await alice.get('/v1/me')).json().user.id;
  bobId = (await bob.get('/v1/me')).json().user.id;
  orgA = await newOrg(alice, 'Banka A');
  orgB = await newOrg(bob, 'Banka B');
  dan = await member(alice, orgA, 'dan@bank.test', 'admin');
  carol = await member(alice, orgA, 'carol@bank.test', 'accountant');
  mike = await member(alice, orgA, 'mike@bank.test', 'member');
  eve = await member(alice, orgA, 'eve@bank.test', 'viewer');
  acc.bank = await account(alice, orgA, '1010', 'Banka', 'asset', 'cash_bank');
  acc.bank2 = await account(alice, orgA, '1011', 'İkinci banka', 'asset', 'cash_bank');
  acc.recon = await account(alice, orgA, '1012', 'Mutabakat bankası', 'asset', 'cash_bank');
  acc.card = await account(alice, orgA, '2050', 'Kredi kartı', 'liability', 'credit_card');
  acc.usd = await account(alice, orgA, '1020', 'USD banka', 'asset', 'cash_bank', 'USD');
  acc.fees = await account(alice, orgA, '6800', 'Banka masrafı', 'expense', 'bank_fees');
  acc.sales = await account(alice, orgA, '6000', 'Satış', 'income', 'sales');
  acc.equity = await account(alice, orgA, '5000', 'Açılış', 'equity', 'opening_balance');
  bAccount = await account(bob, orgB, '1010', 'B banka', 'asset', 'cash_bank');
});

after(async () => {
  await t?.close();
  await db?.close();
});

// --------------------------------------------------------------------------------------------- güvenlik
describe('bank security', () => {
  test('only owner and admin import and reconcile; accountant, member, viewer 403; a non-member 404', async () => {
    const body = file(['Tarih;Açıklama;Tutar', '01.11.2026;Roller test;10,00']);
    assert.equal((await upload(dan, orgA, acc.bank2, body)).statusCode, 201);
    for (const s of [carol, mike, eve]) {
      const u = await upload(s, orgA, acc.bank2, body);
      assert.equal(u.statusCode, 403, u.body);
      for (const path of ['/accounts', `/accounts/${acc.bank}/lines`, `/accounts/${acc.bank}/ledger-lines`, `/accounts/${acc.bank}/suggestions`,
        `/accounts/${acc.bank}/reconciliation?date=2026-11-30&statementBalance=0`, `/accounts/${acc.bank}/reconciliations`]) {
        const r = await s.get(`${bank(orgA)}${path}`);
        assert.equal(r.statusCode, 403, `${path} ${r.body}`);
      }
      assert.equal((await s.post(`${bank(orgA)}/accounts/${acc.bank}/matches`, { statementLineIds: [], journalLineIds: [], confirm: true })).statusCode, 403);
      assert.equal((await s.post(`${bank(orgA)}/accounts/${acc.bank}/reconciliations`, { statementDate: '2026-11-30', statementBalance: '0', confirm: true })).statusCode, 403);
    }
    assert.equal((await upload(bob, orgA, acc.bank, body)).statusCode, 404);
    assert.equal((await bob.get(`${bank(orgA)}/accounts`)).statusCode, 404);
  });

  test('ids from another organization are not found; an account of another tenant cannot be the target', async () => {
    const { id: batch } = await importFile(alice, orgA, acc.bank2, file(['Tarih;Açıklama;Tutar', '13.11.2026;Yalıtım;12,00']), { date: 0, description: 1, amount: 2 });
    const [line] = await lines(alice, orgA, acc.bank2);
    assert.ok(line);
    // B'nin sahibi A'nın hesabını, satırını, partisini kendi organizasyon yolundan da göremez.
    assert.equal((await bob.get(`${bank(orgB)}/accounts/${acc.bank2}/lines`)).statusCode, 404);
    assert.equal((await bob.post(`${bank(orgB)}/lines/${line.id}/document`, { categoryAccountId: bAccount, confirm: true })).statusCode, 404);
    assert.equal((await bob.post(`${imports(orgB)}/${batch}/undo`, {})).statusCode, 404);
    assert.equal((await upload(bob, orgB, acc.bank2, file(['Tarih;Açıklama;Tutar', '03.11.2026;x;1,00']))).json().error.code, 'invalid_bank_account');
    // A'nın sahibi B'nin hesabını kendi organizasyonunda hedef yapamaz.
    const cross = await alice.post(`${bank(orgA)}/accounts/${acc.bank2}/matches`, { statementLineIds: [line.id], journalLineIds: ['00000000-0000-4000-8000-000000000009'], confirm: true });
    assert.equal(cross.statusCode, 400, cross.body);
    const listB = await bob.get(`${bank(orgB)}/accounts`);
    assert.equal(listB.statusCode, 200);
    assert.ok(!(listB.json() as { id: string }[]).some((a) => a.id === acc.bank2));
  });

  test('row level security: tenant B context sees none of tenant A bank rows and cannot insert into A', async () => {
    const counts = await asApp(db.app, { userId: bobId, tenantId: orgA }, async (c) => {
      const r = await c.query(`select (select count(*) from bank_statement_line)::int as l, (select count(*) from bank_match)::int as m,
        (select count(*) from bank_reconciliation)::int as r`);
      return r.rows[0];
    });
    assert.deepEqual(counts, { l: 0, m: 0, r: 0 });
    const own = await asApp(db.app, { userId: aliceId, tenantId: orgA }, async (c) =>
      (await c.query(`select count(*)::int as n from bank_statement_line`)).rows[0].n);
    assert.ok(own > 0, 'owner sees own lines');
    await assert.rejects(asApp(db.app, { userId: bobId, tenantId: orgB }, (c) => c.query(
      `insert into bank_reconciliation (tenant_id, account_id, statement_date, statement_balance_minor, opening_balance_minor, ledger_balance_minor, currency, locked_by)
       values ($1, $2, '2026-11-30', 0, 0, 0, 'TRY', $3)`, [orgA, acc.bank, bobId])));
  });
});

// --------------------------------------------------------------------------------------------- sihirbaz ve ayrıştırma
describe('statement import wizard', () => {
  test('the target must be an active cash/bank or credit card account of this organization', async () => {
    const body = file(['Tarih;Açıklama;Tutar', '04.11.2026;x;1,00']);
    for (const target of [null, 'not-a-uuid', acc.fees, acc.sales, '00000000-0000-4000-8000-000000000001']) {
      const r = await upload(alice, orgA, target, body);
      assert.equal(r.statusCode, 400, `${target} ${r.body}`);
      assert.equal(r.json().error.code, 'invalid_bank_account');
    }
    assert.equal((await upload(alice, orgA, acc.card, body)).statusCode, 201);
  });

  test('Turkish headers are mapped; Turkish numbers and dates are detected; preview lists rows with errors by number and reason', async () => {
    const r = await upload(alice, orgA, acc.bank2, file([
      'İşlem Tarihi;Açıklama;Tutar;Bakiye;Dekont No',
      '15.11.2026;Kira;-1.250,00;8.750,00;D1',
      '16.11.2026;Tahsilat;2.500,50;11.250,50;D2',
      '31.02.2026;Hatalı tarih;1,00;;D3',
      '17.11.2026;Hatalı tutar;12.50;;D4',
      '18.11.2026;;5,00;;D5',
      '19.11.2026;Sıfır;0,00;;D6',
      '20.11.2026;Dosyada iki kez dış kimlik;1,00;;D2',
    ]));
    assert.equal(r.statusCode, 201, r.body);
    const batch = r.json();
    assert.equal(batch.kind, 'bank_statement');
    assert.equal(batch.accountId, acc.bank2);
    assert.deepEqual(batch.suggestedMapping, TR_MAP);
    const p = await alice.post(`${imports(orgA)}/${batch.id}/preview`, { mapping: TR_MAP });
    assert.equal(p.statusCode, 200, p.body);
    const v = p.json();
    assert.equal(v.bank.numberFormat.selected, 'comma');
    assert.equal(v.bank.dateFormat.selected, 'dmy');
    assert.equal(v.bank.currency, 'TRY');
    assert.deepEqual(v.errors.map((e: { row: number; reason: string }) => [e.row, e.reason]),
      [[4, 'invalid_date'], [5, 'invalid_amount'], [6, 'required'], [7, 'zero_amount'], [8, 'duplicate_in_file']]);
    assert.deepEqual(v.items.map((i: { row: number; values: { amount: string; date: string } }) => [i.row, i.values.date, i.values.amount]),
      [[2, '2026-11-15', '-1250.00'], [3, '2026-11-16', '2500.50']]);
    // Hep ya da hiç: hatalı satır varken hiçbir şey yazılmaz.
    const ap = await alice.post(`${imports(orgA)}/${batch.id}/apply`, { mapping: TR_MAP, confirm: true });
    assert.equal(ap.statusCode, 422, ap.body);
    assert.equal(ap.json().error.code, 'import_has_errors');
    assert.equal((await lines(alice, orgA, acc.bank2)).filter((l) => l.description === 'Kira').length, 0);
  });

  test('an ambiguous date or number format is asked, never guessed; the chosen format is applied exactly', async () => {
    const body = file(['Date,Description,Amount', '03/04/2026,Ambiguous one,"1,500"', '04/05/2026,Ambiguous two,"2,250"']);
    const kwd = await account(alice, orgA, '1030', 'KWD banka', 'asset', 'cash_bank', 'KWD');
    const id = await staged(alice, orgA, kwd, body);
    const map = { date: 0, description: 1, amount: 2 };
    const p = (await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: map })).json();
    assert.equal(p.bank.dateFormat.required, true);
    assert.deepEqual(p.bank.dateFormat.candidates, ['dmy', 'mdy']);
    assert.equal(p.bank.numberFormat.required, true);
    assert.deepEqual(p.items, []);
    const noFormat = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: map, confirm: true });
    assert.equal(noFormat.statusCode, 400, noFormat.body);
    assert.equal(noFormat.json().error.code, 'format_required');
    const chosen = (await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: map, options: { dateFormat: 'mdy', numberFormat: 'comma' } })).json();
    assert.deepEqual(chosen.items.map((i: { values: { date: string; amount: string } }) => [i.values.date, i.values.amount]),
      [['2026-03-04', '1.500'], ['2026-04-05', '2.250']]);
    const dot = (await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: map, options: { dateFormat: 'dmy', numberFormat: 'dot' } })).json();
    assert.deepEqual(dot.items.map((i: { values: { date: string; amount: string } }) => [i.values.date, i.values.amount]),
      [['2026-04-03', '1500.000'], ['2026-05-04', '2250.000']]);
    const bad = await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: map, options: { dateFormat: 'dd.mm.yy' } });
    assert.equal(bad.statusCode, 400);
  });

  test('money in / money out columns instead of a signed amount; invertSign for card exports', async () => {
    const map = { date: 0, description: 1, moneyIn: 2, moneyOut: 3 };
    const r = await importFile(alice, orgA, acc.card, file([
      'Date;Description;Credit;Debit', '2026-11-03;Card payment;300,00;', '2026-11-04;Coffee;;4,50', '2026-11-05;Fee;;-1,25',
    ]), map);
    assert.equal(r.created, 3);
    const got = (await lines(alice, orgA, acc.card)).filter((l) => ['Card payment', 'Coffee', 'Fee'].includes(l.description))
      .map((l) => [l.description, l.amount]).sort();
    assert.deepEqual(got, [['Card payment', '300.00'], ['Coffee', '-4.50'], ['Fee', '-1.25']]);
    const both = await staged(alice, orgA, acc.card, file(['Date;Description;Credit;Debit', '2026-11-06;Both;1,00;2,00']));
    const p = (await alice.post(`${imports(orgA)}/${both}/preview`, { mapping: map })).json();
    assert.deepEqual(p.errors.map((e: { row: number; reason: string }) => [e.row, e.reason]), [[2, 'both_in_and_out']]);
    const mixed = await alice.post(`${imports(orgA)}/${both}/preview`, { mapping: { date: 0, description: 1, amount: 2, moneyOut: 3 } });
    assert.equal(mixed.statusCode, 400);
    assert.equal(mixed.json().error.code, 'mapping_amount');
    const inv = await importFile(alice, orgA, acc.card, file(['Date;Description;Amount', '2026-11-07;Inverted purchase;12,00']),
      { date: 0, description: 1, amount: 2 }, { options: { invertSign: true } });
    assert.equal(inv.created, 1);
    assert.equal((await lines(alice, orgA, acc.card)).find((l) => l.description === 'Inverted purchase')!.amount, '-12.00');
  });

  test('statement lines are not ledger entries: importing creates no journal entry', async () => {
    const before = (await db.owner.query(`select count(*)::int as n from journal_entry where tenant_id = $1`, [orgA])).rows[0].n;
    await importFile(alice, orgA, acc.bank2, file(['Tarih;Açıklama;Tutar', '25.11.2026;Defter yok;77,00']), { date: 0, description: 1, amount: 2 });
    const after = (await db.owner.query(`select count(*)::int as n from journal_entry where tenant_id = $1`, [orgA])).rows[0].n;
    assert.equal(after, before);
  });
});

// --------------------------------------------------------------------------------------------- mükerrer
describe('duplicates', () => {
  const MAP = { date: 0, description: 1, amount: 2, reference: 3 };
  test('the same file (SHA-256) cannot be applied twice; after undo it can', async () => {
    const body = file(['Tarih;Açıklama;Tutar;Ref', '27.10.2026;Aynı dosya;15,00;S1']);
    const first = await importFile(alice, orgA, acc.bank, body, MAP);
    const again = await upload(alice, orgA, acc.bank, body);
    assert.equal(again.statusCode, 409, again.body);
    assert.equal(again.json().error.code, 'duplicate_import');
    assert.equal((await alice.post(`${imports(orgA)}/${first.id}/undo`, {})).statusCode, 200);
    assert.equal((await upload(alice, orgA, acc.bank, body)).statusCode, 201);
  });

  test('a known external id is shown as skipped with its reason, not silently dropped', async () => {
    await importFile(alice, orgA, acc.bank, file(['Tarih;Açıklama;Tutar;Ref', '13.11.2026;İlk;20,00;EXT-1']), MAP);
    const id = await staged(alice, orgA, acc.bank, file(['Tarih;Açıklama;Tutar;Ref', '13.11.2026;İlk (başka dosya);20,00;EXT-1', '14.11.2026;Yeni;21,00;EXT-2']));
    const p = (await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: MAP })).json();
    assert.equal(p.skipped, 1);
    assert.deepEqual(p.items.map((i: { row: number; action: string; reason?: string }) => [i.row, i.action, i.reason ?? null]),
      [[2, 'skip', 'external_id_exists'], [3, 'create', null]]);
    const ap = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: MAP, confirm: true });
    assert.equal(ap.statusCode, 200, ap.body);
    assert.deepEqual([ap.json().created, ap.json().skipped], [1, 1]);
  });

  test('possible duplicates (same date, amount, description; in the file or already imported) need a decision per row', async () => {
    await importFile(alice, orgA, acc.bank, file(['Tarih;Açıklama;Tutar;Ref', '15.11.2026;POS Market;-42,00;']), MAP);
    const id = await staged(alice, orgA, acc.bank, file([
      'Tarih;Açıklama;Tutar;Ref',
      '15.11.2026;pos  market;-42,00;', // önceki dosyadaki satırla aynı parmak izi
      '16.11.2026;Kahve;-3,00;',
      '16.11.2026;KAHVE;-3,00;', // aynı dosyada ikinci kez (iki ayrı kahve olabilir)
      '17.11.2026;Farklı;-3,00;',
    ]));
    const p = (await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: MAP })).json();
    assert.deepEqual(p.bank.duplicates.map((d: { row: number; reason: string }) => [d.row, d.reason]),
      [[2, 'possible_duplicate'], [4, 'duplicate_in_file']]);
    assert.equal(p.bank.duplicates[0].matches[0].description, 'POS Market');
    assert.equal(p.valid, 4, 'flagged rows are still listed, nothing is dropped');
    const undecided = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: MAP, confirm: true });
    assert.equal(undecided.statusCode, 409, undecided.body);
    assert.equal(undecided.json().error.code, 'duplicate_decision_required');
    const partly = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: MAP, confirm: true, duplicates: { 2: 'skip' } });
    assert.equal(partly.statusCode, 409);
    const bogus = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: MAP, confirm: true, duplicates: { 2: 'skip', 4: 'import', 5: 'skip' } });
    assert.equal(bogus.statusCode, 400, 'a decision for a row that is not flagged is refused');
    const ok = await alice.post(`${imports(orgA)}/${id}/apply`, { mapping: MAP, confirm: true, duplicates: { 2: 'skip', 4: 'import' } });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.deepEqual([ok.json().created, ok.json().skipped], [3, 1]);
    const coffee = (await lines(alice, orgA, acc.bank)).filter((l) => l.description.toLowerCase() === 'kahve');
    assert.equal(coffee.length, 2, 'both coffees imported after an explicit decision');
    assert.ok(coffee.some((l) => l.duplicateReason === 'duplicate_in_file'), 'the decision is kept on the line');
    const pos = (await lines(alice, orgA, acc.bank)).filter((l) => l.description.toLowerCase().replace(/\s+/g, ' ') === 'pos market');
    assert.equal(pos.length, 1);
    const audit = (await auditOf(alice, orgA)).find((e) => e.action === 'import.applied' && e.targetId === id)!;
    assert.deepEqual([audit.metadata.duplicatesImported, audit.metadata.duplicatesSkipped], [1, 1]);
  });

  test('two concurrent applies of different files with the same external id: one wins, the other is refused, nothing half-written', async () => {
    const a = await staged(alice, orgA, acc.bank, file(['Tarih;Açıklama;Tutar;Ref', '18.11.2026;Yarış A;5,00;RACE-1', '18.11.2026;Yarış A2;6,00;RACE-A']));
    const b = await staged(dan, orgA, acc.bank, file(['Tarih;Açıklama;Tutar;Ref', '18.11.2026;Yarış B;5,00;RACE-1', '18.11.2026;Yarış B2;7,00;RACE-B']));
    const [ra, rb] = await Promise.all([
      alice.post(`${imports(orgA)}/${a}/apply`, { mapping: MAP, confirm: true }),
      dan.post(`${imports(orgA)}/${b}/apply`, { mapping: MAP, confirm: true }),
    ]);
    const codes = [ra.statusCode, rb.statusCode].sort();
    assert.deepEqual(codes, [200, 409], `${ra.body} ${rb.body}`);
    const race = (await lines(alice, orgA, acc.bank)).filter((l) => l.description.startsWith('Yarış'));
    assert.equal(race.length, 2, 'only the winner file was written, all of it');
  });
});

// --------------------------------------------------------------------------------------------- eşleştirme
describe('matching', () => {
  const MAP = { date: 0, description: 1, amount: 2 };
  let stmt: { id: string; description: string; amount: string }[];
  let receipt: { entryId: string; lineId: string };
  let far: { entryId: string; lineId: string };
  let rent1: { lineId: string };
  let rent2: { lineId: string };

  before(async () => {
    receipt = await posted(alice, orgA, '2026-11-18', acc.bank2, acc.sales, '500.00', 'Tahsilat Ahmet');
    far = await posted(alice, orgA, '2026-10-25', acc.bank2, acc.sales, '700.00', 'Uzak tarih');
    rent1 = await posted(alice, orgA, '2026-11-19', acc.bank2, acc.fees, '-100.00', 'Parça 1');
    rent2 = await posted(alice, orgA, '2026-11-19', acc.bank2, acc.fees, '-150.00', 'Parça 2');
    await importFile(alice, orgA, acc.bank2, file([
      'Tarih;Açıklama;Tutar', '20.11.2026;EFT AHMET;500,00', '20.11.2026;Uzak;700,00', '20.11.2026;Toplu ödeme;-250,00', '21.11.2026;Fark;499,99',
    ]), MAP);
    stmt = await lines(alice, orgA, acc.bank2, 'unmatched');
  });
  const s = (d: string) => stmt.find((l) => l.description === d)!;

  test('suggestions: same account, equal amount, within ±7 days; the user confirms', async () => {
    const r = await alice.get(`${bank(orgA)}/accounts/${acc.bank2}/suggestions`);
    assert.equal(r.statusCode, 200, r.body);
    const sug = r.json() as { statementLineId: string; candidates: { journalLineId: string; dayDiff: number }[] }[];
    const ahmet = sug.find((x) => x.statementLineId === s('EFT AHMET').id)!;
    assert.deepEqual(ahmet.candidates.map((c) => [c.journalLineId, c.dayDiff]), [[receipt.lineId, 2]]);
    assert.ok(!sug.some((x) => x.statementLineId === s('Uzak').id && x.candidates.length), 'outside the window: no suggestion');
    assert.ok(!sug.some((x) => x.statementLineId === s('Fark').id && x.candidates.length), 'amount differs by 0.01: no suggestion');
    const wide = (await alice.get(`${bank(orgA)}/accounts/${acc.bank2}/suggestions?days=30`)).json() as typeof sug;
    assert.equal(wide.find((x) => x.statementLineId === s('Uzak').id)!.candidates[0]!.journalLineId, far.lineId);
    assert.equal((await alice.get(`${bank(orgA)}/accounts/${acc.bank2}/suggestions?days=400`)).statusCode, 400);
    // Öneri kendiliğinden eşleşme yaratmaz.
    assert.equal((await lines(alice, orgA, acc.bank2, 'matched')).length, 0);
    const m = await alice.post(`${bank(orgA)}/accounts/${acc.bank2}/matches`, { statementLineIds: [s('EFT AHMET').id], journalLineIds: [receipt.lineId], confirm: true });
    assert.equal(m.statusCode, 201, m.body);
    assert.ok((await auditOf(alice, orgA)).some((e) => e.action === 'bank.matched' && e.targetId === m.json().id));
  });

  test('a match needs equal totals, confirm, posted lines of this account, and each line only once', async () => {
    const url = `${bank(orgA)}/accounts/${acc.bank2}/matches`;
    const noConfirm = await alice.post(url, { statementLineIds: [s('Fark').id], journalLineIds: [far.lineId] });
    assert.equal(noConfirm.statusCode, 400);
    const unequal = await alice.post(url, { statementLineIds: [s('Fark').id], journalLineIds: [far.lineId], confirm: true });
    assert.equal(unequal.statusCode, 409, unequal.body);
    assert.equal(unequal.json().error.code, 'match_amount_mismatch');
    const again = await alice.post(url, { statementLineIds: [s('EFT AHMET').id], journalLineIds: [far.lineId], confirm: true });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().error.code, 'already_matched');
    const otherAccount = await posted(alice, orgA, '2026-11-20', acc.bank, acc.sales, '700.00');
    const wrong = await alice.post(url, { statementLineIds: [s('Uzak').id], journalLineIds: [otherAccount.lineId], confirm: true });
    assert.equal(wrong.statusCode, 400, wrong.body);
    assert.equal(wrong.json().error.code, 'invalid_match_line');
    const draft = await alice.post(`${org(orgA)}/journal-entries`, { date: '2026-11-20', description: 'taslak', lines: [{ accountId: acc.bank2, amount: '700.00' }, { accountId: acc.sales, amount: '-700.00' }] });
    const draftLine = draft.json().lines[0].id;
    const d = await alice.post(url, { statementLineIds: [s('Uzak').id], journalLineIds: [draftLine], confirm: true });
    assert.equal(d.statusCode, 400);
    assert.equal(d.json().error.code, 'invalid_match_line');
    const many = await alice.post(url, { statementLineIds: [s('Uzak').id, s('Fark').id], journalLineIds: [rent1.lineId, rent2.lineId], confirm: true });
    assert.equal(many.statusCode, 400, 'many-to-many is not allowed');
  });

  test('split match (one statement line, two ledger lines) and removal; the database refuses unequal totals too', async () => {
    const m = await alice.post(`${bank(orgA)}/accounts/${acc.bank2}/matches`, { statementLineIds: [s('Toplu ödeme').id], journalLineIds: [rent1.lineId, rent2.lineId], confirm: true });
    assert.equal(m.statusCode, 201, m.body);
    const rm = await alice.post(`${bank(orgA)}/matches/${m.json().id}/remove`, {});
    assert.equal(rm.statusCode, 200, rm.body);
    assert.equal(rm.json().status, 'removed');
    assert.ok((await lines(alice, orgA, acc.bank2, 'unmatched')).some((l) => l.id === s('Toplu ödeme').id));
    // Veritabanı ikinci engel: API'yi atlayan eşit olmayan eşleşme işlem sonunda reddedilir.
    await assert.rejects(asApp(db.app, { userId: aliceId, tenantId: orgA }, async (c) => {
      const mid = (await c.query(`insert into bank_match (tenant_id, account_id, created_by) values ($1, $2, $3) returning id`, [orgA, acc.bank2, aliceId])).rows[0].id;
      await c.query(`insert into bank_match_item (tenant_id, match_id, account_id, statement_line_id) values ($1, $2, $3, $4)`, [orgA, mid, acc.bank2, s('Toplu ödeme').id]);
      await c.query(`insert into bank_match_item (tenant_id, match_id, account_id, journal_line_id) values ($1, $2, $3, $4)`, [orgA, mid, acc.bank2, rent1.lineId]);
    }), /match_amount_mismatch/);
    // Eşleşme ve satırlar silinmez.
    await assert.rejects(asApp(db.app, { userId: aliceId, tenantId: orgA }, (c) => c.query(`delete from bank_match where tenant_id = $1`, [orgA])));
    await assert.rejects(db.owner.query(`delete from bank_statement_line where tenant_id = $1`, [orgA]), /bank_line_immutable/);
    await assert.rejects(db.owner.query(`update bank_statement_line set amount_minor = amount_minor + 1 where tenant_id = $1`, [orgA]), /bank_line_immutable/);
  });

  test('an import with matched lines cannot be undone until the match is removed', async () => {
    const { id } = await importFile(alice, orgA, acc.bank2, file(['Tarih;Açıklama;Tutar', '22.11.2026;Geri alma testi;33,00']), MAP);
    const j = await posted(alice, orgA, '2026-11-22', acc.bank2, acc.sales, '33.00');
    const line = (await lines(alice, orgA, acc.bank2)).find((l) => l.description === 'Geri alma testi')!;
    const m = await alice.post(`${bank(orgA)}/accounts/${acc.bank2}/matches`, { statementLineIds: [line.id], journalLineIds: [j.lineId], confirm: true });
    assert.equal(m.statusCode, 201);
    const blocked = await alice.post(`${imports(orgA)}/${id}/undo`, {});
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal(blocked.json().error.code, 'bank_lines_matched');
    await alice.post(`${bank(orgA)}/matches/${m.json().id}/remove`, {});
    const ok = await alice.post(`${imports(orgA)}/${id}/undo`, {});
    assert.equal(ok.statusCode, 200, ok.body);
    assert.ok(!(await lines(alice, orgA, acc.bank2)).some((l) => l.description === 'Geri alma testi'), 'undone lines leave the list');
    const kept = await db.owner.query(`select status from bank_statement_line where import_batch_id = $1`, [id]);
    assert.deepEqual(kept.rows, [{ status: 'undone' }], 'the line is kept (not deleted) as undone');
  });
});

// --------------------------------------------------------------------------------------------- satırdan kayıt
describe('entry from a statement line', () => {
  const MAP = { date: 0, description: 1, amount: 2, reference: 3 };
  test('without approval: the document is posted through the document path and matched in the same step', async () => {
    await importFile(alice, orgA, acc.bank2, file(['Tarih;Açıklama;Tutar;Ref', '23.11.2026;Hesap işletim ücreti;-15,00;FEE-1']), MAP);
    const line = (await lines(alice, orgA, acc.bank2)).find((l) => l.reference === 'FEE-1')!;
    const noConfirm = await alice.post(`${bank(orgA)}/lines/${line.id}/document`, { categoryAccountId: acc.fees });
    assert.equal(noConfirm.statusCode, 400);
    const r = await alice.post(`${bank(orgA)}/lines/${line.id}/document`, { categoryAccountId: acc.fees, confirm: true });
    assert.equal(r.statusCode, 201, r.body);
    const out = r.json();
    assert.equal(out.status, 'posted');
    assert.ok(out.matchId);
    const doc = (await alice.get(`${org(orgA)}/documents/${out.documentId}`)).json();
    assert.deepEqual([doc.kind, doc.amount, doc.date, doc.paymentAccountId, doc.categoryAccountId, doc.reference], ['expense', '15.00', '2026-11-23', acc.bank2, acc.fees, 'FEE-1']);
    const again = await alice.post(`${bank(orgA)}/lines/${line.id}/document`, { categoryAccountId: acc.fees, confirm: true });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().error.code, 'bank_line_has_document');
  });

  test('with four-eyes approval: the entry waits for another manager; the match is made after posting', async () => {
    const o = await newOrg(alice, 'Dört göz');
    const admin = await member(alice, o, 'frank@bank.test', 'admin');
    const b = await account(alice, o, '1010', 'Banka', 'asset', 'cash_bank');
    const fees = await account(alice, o, '6800', 'Masraf', 'expense', 'bank_fees');
    assert.equal((await alice.patch(`${org(o)}/ledger/settings`, { requireApproval: true })).statusCode, 200);
    await importFile(alice, o, b, file(['Tarih;Açıklama;Tutar', '24.11.2026;Masraf;-9,00']), { date: 0, description: 1, amount: 2 });
    const [line] = await lines(alice, o, b);
    const r = await alice.post(`${bank(o)}/lines/${line!.id}/document`, { categoryAccountId: fees, confirm: true });
    assert.equal(r.statusCode, 201, r.body);
    assert.equal(r.json().status, 'pending_approval');
    assert.equal(r.json().matchId, null);
    const docId = r.json().documentId;
    const self = await alice.post(`${org(o)}/documents/${docId}/approve`, {});
    assert.equal(self.statusCode, 403, 'the author cannot approve');
    assert.equal((await admin.post(`${org(o)}/documents/${docId}/approve`, {})).statusCode, 200);
    assert.equal((await admin.post(`${org(o)}/documents/${docId}/post`, {})).statusCode, 200);
    const sug = (await alice.get(`${bank(o)}/accounts/${b}/suggestions`)).json() as { statementLineId: string; candidates: { journalLineId: string; documentId: string | null }[] }[];
    const c = sug.find((x) => x.statementLineId === line!.id)!.candidates[0]!;
    assert.equal(c.documentId, docId, 'the document created from this line is suggested');
    assert.equal((await alice.post(`${bank(o)}/accounts/${b}/matches`, { statementLineIds: [line!.id], journalLineIds: [c.journalLineId], confirm: true })).statusCode, 201);
  });
});

// --------------------------------------------------------------------------------------------- mutabakat ve kilit
describe('reconciliation', () => {
  const MAP = { date: 0, description: 1, amount: 2, balance: 3 };
  let opening: { lineId: string };
  let receipt: { lineId: string };
  let cheque: { lineId: string };
  let rows: { id: string; description: string }[];
  const view = (q: string) => alice.get(`${bank(orgA)}/accounts/${acc.recon}/reconciliation?${q}`);

  before(async () => {
    // Elle hesaplanmış örnek (ACCOUNTING_RULES A49): ekstre açılışı 1.000,00.
    opening = await posted(alice, orgA, '2026-10-31', acc.recon, acc.equity, '1000.00', 'Açılış');
    receipt = await posted(alice, orgA, '2026-11-03', acc.recon, acc.sales, '500.00', 'Tahsilat');
    cheque = await posted(alice, orgA, '2026-11-28', acc.recon, acc.fees, '-200.00', 'Çek 001');
    await importFile(alice, orgA, acc.recon, file([
      'Tarih;Açıklama;Tutar;Bakiye', '04.11.2026;Havale;500,00;1.500,00', '30.11.2026;Masraf;-15,00;1.485,00',
    ]), MAP);
    rows = await lines(alice, orgA, acc.recon);
    assert.equal((await alice.post(`${bank(orgA)}/accounts/${acc.recon}/matches`, {
      statementLineIds: [rows.find((r) => r.description === 'Havale')!.id], journalLineIds: [receipt.lineId], confirm: true,
    })).statusCode, 201);
  });

  test('difference = statement closing − ledger balance, explained by unmatched items; worked by hand', async () => {
    const r = await view('date=2026-11-30&statementBalance=1485.00');
    assert.equal(r.statusCode, 200, r.body);
    const v = r.json();
    assert.equal(v.suggestedStatementBalance, '1485.00', 'from the balance column (one line on the closing date)');
    assert.equal(v.suggestedOpeningBalance, '1000.00', 'first balance − first amount');
    assert.equal(v.openingRequired, true);
    assert.deepEqual([v.statementBalance, v.ledgerBalance, v.difference], ['1485.00', '1300.00', '185.00']);
    assert.deepEqual([v.unmatchedStatement.total, v.unmatchedStatement.count], ['-15.00', 1]);
    assert.deepEqual([v.outstandingLedger.total, v.outstandingLedger.count], ['-200.00', 1]);
    assert.equal(v.preStatementLedger, '1000.00');
    assert.equal(v.unexplained, null, 'no opening balance given: not computed');
    assert.ok(v.blockers.includes('opening_balance_required'));
    const w = (await view('date=2026-11-30&statementBalance=1485.00&openingBalance=1000.00')).json();
    assert.equal(w.unexplained, '0.00');
    assert.deepEqual(w.blockers, ['unmatched_statement_lines']);
    assert.equal(w.canLock, false);
    const off = (await view('date=2026-11-30&statementBalance=1490.00&openingBalance=1000.00')).json();
    assert.equal(off.unexplained, '5.00');
    assert.ok(off.blockers.includes('unexplained_difference'));
    assert.equal((await view('date=2026-11-30&statementBalance=1.485,00')).statusCode, 400, 'API amounts are decimal text with a dot');
  });

  test('lock: refused with blockers; allowed once balanced and every statement line up to the date is matched', async () => {
    const url = `${bank(orgA)}/accounts/${acc.recon}/reconciliations`;
    const early = await alice.post(url, { statementDate: '2026-11-30', statementBalance: '1485.00', openingBalance: '1000.00', confirm: true });
    assert.equal(early.statusCode, 409, early.body);
    assert.equal(early.json().error.code, 'reconciliation_not_ready');
    const fee = rows.find((r) => r.description === 'Masraf')!;
    const made = await alice.post(`${bank(orgA)}/lines/${fee.id}/document`, { categoryAccountId: acc.fees, confirm: true });
    assert.equal(made.statusCode, 201, made.body);
    const v = (await view('date=2026-11-30&statementBalance=1485.00&openingBalance=1000.00')).json();
    assert.deepEqual([v.ledgerBalance, v.difference, v.outstandingLedger.total, v.unexplained, v.canLock], ['1285.00', '200.00', '-200.00', '0.00', true]);
    const noConfirm = await alice.post(url, { statementDate: '2026-11-30', statementBalance: '1485.00', openingBalance: '1000.00' });
    assert.equal(noConfirm.statusCode, 400);
    const locked = await dan.post(url, { statementDate: '2026-11-30', statementBalance: '1485.00', openingBalance: '1000.00', confirm: true });
    assert.equal(locked.statusCode, 201, locked.body);
    assert.equal(locked.json().status, 'locked');
    assert.ok((await auditOf(alice, orgA)).some((e) => e.action === 'bank.reconciliation_locked' && e.targetId === locked.json().id));
    const accounts = (await alice.get(`${bank(orgA)}/accounts`)).json() as { id: string; reconciledThrough: string | null }[];
    assert.equal(accounts.find((a) => a.id === acc.recon)!.reconciledThrough, '2026-11-30');
    // Sonraki mutabakat açılışı kilitten alır; farklı açılış reddedilir, eski ya da aynı tarih reddedilir.
    const next = (await view('date=2026-12-31&statementBalance=1485.00')).json();
    assert.deepEqual([next.openingRequired, next.openingBalance], [false, '1000.00']);
    assert.equal((await alice.post(url, { statementDate: '2026-11-30', statementBalance: '1485.00', confirm: true })).statusCode, 409);
    assert.equal((await alice.post(url, { statementDate: '2026-12-31', statementBalance: '1485.00', openingBalance: '999.00', confirm: true })).json().error.code, 'opening_balance_fixed');
  });

  test('inside a locked reconciliation matches, statement lines and the ledger of this account do not change', async () => {
    const matched = (await lines(alice, orgA, acc.recon, 'matched'))[0]!;
    const rm = await alice.post(`${bank(orgA)}/matches/${matched.matchId}/remove`, {});
    assert.equal(rm.statusCode, 409, rm.body);
    assert.equal(rm.json().error.code, 'bank_reconciliation_locked');
    // Veritabanı da reddeder (API atlanırsa).
    await assert.rejects(asApp(db.app, { userId: aliceId, tenantId: orgA }, (c) =>
      c.query(`update bank_match set status = 'removed', removed_by = $2, removed_at = now() where id = $1`, [matched.matchId, aliceId])), /bank_reconciliation_locked/);
    // Kilitli tarihe yeni banka satırı içe aktarılamaz.
    const id = await staged(alice, orgA, acc.recon, file(['Tarih;Açıklama;Tutar;Bakiye', '29.11.2026;Geç gelen;1,00;']));
    const p = (await alice.post(`${imports(orgA)}/${id}/preview`, { mapping: MAP })).json();
    assert.deepEqual(p.errors.map((e: { row: number; reason: string }) => [e.row, e.reason]), [[2, 'date_reconciled']]);
    // Bu hesaba kilitli tarihte kayıt kesinleşmez (başka hesaba kesinleşir).
    const late = await alice.post(`${org(orgA)}/journal-entries`, { date: '2026-11-29', description: 'geç', post: true, lines: [{ accountId: acc.recon, amount: '1.00' }, { accountId: acc.sales, amount: '-1.00' }] });
    assert.equal(late.statusCode, 409, late.body);
    assert.equal(late.json().error.code, 'bank_period_reconciled');
    const elsewhere = await alice.post(`${org(orgA)}/journal-entries`, { date: '2026-11-29', description: 'başka', post: true, lines: [{ accountId: acc.bank, amount: '1.00' }, { accountId: acc.sales, amount: '-1.00' }] });
    assert.equal(elsewhere.statusCode, 201, elsewhere.body);
    // Kilitten sonraki tarihe kesinleşir.
    const after = await alice.post(`${org(orgA)}/journal-entries`, { date: '2026-12-01', description: 'sonra', post: true, lines: [{ accountId: acc.recon, amount: '1.00' }, { accountId: acc.sales, amount: '-1.00' }] });
    assert.equal(after.statusCode, 201, after.body);
    // Kilitli satırların partisi geri alınamaz.
    const batches = (await alice.get(imports(orgA))).json() as { id: string; kind: string; fileName: string; status: string }[];
    const reconBatch = (await db.owner.query(`select distinct import_batch_id as id from bank_statement_line where account_id = $1`, [acc.recon])).rows[0].id;
    assert.ok(batches.some((b) => b.id === reconBatch));
    const undo = await alice.post(`${imports(orgA)}/${reconBatch}/undo`, {});
    assert.equal(undo.statusCode, 409);
    // Kilitten sonraki önceki hareketler (çek) yeni tarihli ekstre satırıyla eşleşebilir.
    await importFile(alice, orgA, acc.recon, file(['Tarih;Açıklama;Tutar;Bakiye', '02.12.2026;Çek tahsil edildi;-200,00;1.285,00']), MAP, { options: { dateFormat: 'dmy' } });
    const chq = (await lines(alice, orgA, acc.recon, 'unmatched')).find((l) => l.description === 'Çek tahsil edildi')!;
    assert.equal((await alice.post(`${bank(orgA)}/accounts/${acc.recon}/matches`, { statementLineIds: [chq.id], journalLineIds: [cheque.lineId], confirm: true })).statusCode, 201);
    assert.ok(opening.lineId);
  });

  test('unlock: only the latest lock, only owner/admin, a reason is required, the audit log records it', async () => {
    const list = (await alice.get(`${bank(orgA)}/accounts/${acc.recon}/reconciliations`)).json() as { id: string; status: string }[];
    const rec = list.find((r) => r.status === 'locked')!;
    const url = `${bank(orgA)}/reconciliations/${rec.id}/unlock`;
    for (const s of [carol, mike, eve]) assert.equal((await s.post(url, { reason: 'düzeltme' })).statusCode, 403);
    assert.equal((await bob.post(`${bank(orgB)}/reconciliations/${rec.id}/unlock`, { reason: 'x' })).statusCode, 404);
    const noReason = await alice.post(url, {});
    assert.equal(noReason.statusCode, 400);
    const blank = await alice.post(url, { reason: '   ' });
    assert.equal(blank.statusCode, 400);
    const ok = await dan.post(url, { reason: 'Masraf yanlış hesaba yazıldı' });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().status, 'unlocked');
    const entry = (await auditOf(alice, orgA)).find((e) => e.action === 'bank.reconciliation_unlocked' && e.targetId === rec.id)!;
    assert.equal(entry.metadata.reason, 'Masraf yanlış hesaba yazıldı');
    assert.equal((await dan.post(url, { reason: 'tekrar' })).statusCode, 409, 'already unlocked');
    const matched = (await lines(alice, orgA, acc.recon, 'matched')).find((l) => l.description === 'Havale')!;
    assert.equal((await alice.post(`${bank(orgA)}/matches/${matched.matchId}/remove`, {})).statusCode, 200, 'after unlock the match can change');
    // Kilit kaydı silinmez, tarihçede kalır.
    const hist = (await alice.get(`${bank(orgA)}/accounts/${acc.recon}/reconciliations`)).json() as { id: string; status: string; unlockReason: string | null }[];
    assert.equal(hist.find((h) => h.id === rec.id)!.unlockReason, 'Masraf yanlış hesaba yazıldı');
  });
});

// --------------------------------------------------------------------------------------------- yabancı para hesabı (G4)
describe('foreign currency bank account', () => {
  test('the statement is in the account currency and matches the transaction amount of the ledger line', async () => {
    const fxAccount = await account(alice, orgA, '6490', 'Kur farkı', 'expense', 'other_expense');
    assert.equal((await alice.patch(`${org(orgA)}/ledger/settings`, { fxAccountId: fxAccount })).statusCode, 200);
    const d = await alice.post(`${org(orgA)}/documents`, {
      kind: 'expense', date: '2026-11-10', amount: '25.00', currency: 'USD', exchangeRate: '34.5',
      categoryAccountId: acc.fees, paymentAccountId: acc.usd, description: 'USD fee', post: true,
    });
    assert.equal(d.statusCode, 201, d.body);
    const entry = (await alice.get(`${org(orgA)}/journal-entries/${d.json().journalEntryId}`)).json();
    const usdLine = entry.lines.find((l: { accountId: string }) => l.accountId === acc.usd);
    assert.equal(usdLine.amount, '-862.50');
    await importFile(alice, orgA, acc.usd, file(['Date,Description,Amount', '2026-11-11,Wire fee,-25.00']), { date: 0, description: 1, amount: 2 });
    const [line] = await lines(alice, orgA, acc.usd);
    assert.equal(line!.amount, '-25.00');
    const sug = (await alice.get(`${bank(orgA)}/accounts/${acc.usd}/suggestions`)).json() as { statementLineId: string; candidates: { journalLineId: string; amount: string }[] }[];
    assert.deepEqual(sug.find((x) => x.statementLineId === line!.id)!.candidates.map((c) => [c.journalLineId, c.amount]), [[usdLine.id, '-25.00']]);
    assert.equal((await alice.post(`${bank(orgA)}/accounts/${acc.usd}/matches`, { statementLineIds: [line!.id], journalLineIds: [usdLine.id], confirm: true })).statusCode, 201);
    const accounts = (await alice.get(`${bank(orgA)}/accounts`)).json() as { id: string; currency: string }[];
    assert.equal(accounts.find((a) => a.id === acc.usd)!.currency, 'USD');
  });
});
