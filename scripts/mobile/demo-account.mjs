// Google Play inceleyicisi için demo hesap ve örnek veri. API konteynerinin içinde çalışır (demo-account.sh).
// Parola yalnız standart girdiden okunur; ekrana, günlüğe veya dosyaya yazılmaz. Yeniden çalıştırmak güvenlidir.
const API = process.env.DEMO_API ?? 'http://127.0.0.1:8061';
if (new URL(API).hostname !== '127.0.0.1') throw new Error('demo account script talks only to the local API');
const EMAIL = 'play-review@cicibyte.com';
const ORIGIN = process.env.PUBLIC_WEB_URL;
const { default: pg } = await import(process.env.DEMO_PG ?? '/work/apps/api/node_modules/pg/lib/index.js');

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
if (password.length < 12) throw new Error('password must be at least 12 characters');

let cookie = '';
async function call(method, path, body) {
  const r = await fetch(API + path, {
    method,
    headers: { origin: ORIGIN, cookie, 'accept-language': 'en', ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const set = r.headers.getSetCookie().map((c) => c.split(';')[0]);
  if (set.length) cookie = set.join('; ');
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const exists = (await db.query('select 1 from auth_user where email = $1', [EMAIL])).rowCount > 0;
if (!exists) await call('POST', '/auth/sign-up/email', { email: EMAIL, password, name: 'Play Reviewer' });
await db.query('update auth_user set email_verified = true, updated_at = now() where email = $1', [EMAIL]);
await db.end();
// Hesap zaten varsa ve parola farklıysa burada durur; parola değiştirilmez.
await call('POST', '/auth/sign-in/email', { email: EMAIL, password });

if ((await call('GET', '/v1/organizations')).length > 0) {
  console.log(`ready: ${EMAIL} (company already exists)`);
  process.exit(0);
}
const org = await call('POST', '/v1/organizations', { displayName: 'Demo Studio', baseCurrency: 'USD', locale: 'en', timezone: 'America/New_York', country: 'US' });
const o = `/v1/organizations/${org.id}`;
const accounts = await call('POST', `${o}/accounts/apply-template`, { templateKey: 'service', confirm: true });
const bank = accounts.filter((a) => a.subtype === 'cash_bank').at(-1).id;
const income = accounts.find((a) => a.type === 'income').id;
const expense = accounts.find((a) => a.type === 'expense').id;
const equity = accounts.find((a) => a.type === 'equity').id;

const today = new Date();
const day = (back) => new Date(today.getTime() - back * 86400000).toISOString().slice(0, 10);
const entry = (back, description, debit, credit, amount) =>
  call('POST', `${o}/journal-entries`, { date: day(back), description, post: true, lines: [{ accountId: debit, amount }, { accountId: credit, amount: `-${amount}` }] });
await entry(160, 'Opening capital', bank, equity, '25000.00');
for (let month = 5; month >= 0; month--) {
  await entry(month * 30 + 3, 'Consulting income', bank, income, `${4200 + (5 - month) * 350}.50`);
  await entry(month * 30 + 2, 'Office rent and expenses', expense, bank, `${1800 + month * 90}.25`);
}
const customer = await call('POST', `${o}/contacts`, { kind: 'customer', name: 'Blue Harbor Logistics', email: 'accounts@example.com' });
const vendor = await call('POST', `${o}/contacts`, { kind: 'vendor', name: 'North Office Supplies' });
await call('POST', `${o}/documents`, { kind: 'expense', date: day(2), amount: '84.90', description: 'Toner and paper', contactId: vendor.id, categoryAccountId: expense, paymentAccountId: bank, post: true });
const invoice = await call('POST', `${o}/invoices`, { kind: 'sales', contactId: customer.id, issueDate: day(45), dueDate: day(15), lines: [{ accountId: income, description: 'Design services', quantity: 2, unitPrice: '1250.00' }] });
await call('POST', `${o}/invoices/${invoice.id}/post`);
await call('POST', `${o}/invoices/${invoice.id}/payments`, { date: day(10), amount: '1000.00', cashAccountId: bank });
await call('POST', '/auth/sign-out', {});
console.log(`ready: ${EMAIL} with sample company "Demo Studio"`);
