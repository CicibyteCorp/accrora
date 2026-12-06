// Emülatör testi için atılabilir veritabanına örnek veri: hesap, şirket (TRY), hesap planı, yevmiye, cari, belge, fatura.
// Yalnız scripts/mobile/emulator.sh içinden; adres 127.0.0.1 değilse çalışmaz. Parola yalnız bu test verisine aittir.
const API = process.env.SEED_API ?? 'http://127.0.0.1:8061';
if (new URL(API).hostname !== '127.0.0.1') throw new Error('seed runs only against 127.0.0.1');
const { default: pg } = await import('/work/apps/api/node_modules/pg/lib/index.js');

export const EMAIL = 'mobil@ornek.test';
export const PASSWORD = 'Ornek-Deneme-Parolasi-1';
const ORIGIN = 'http://127.0.0.1:8060';
let cookie = '';

async function call(method, path, body) {
  const r = await fetch(API + path, {
    method,
    headers: { origin: ORIGIN, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const set = r.headers.getSetCookie().map((c) => c.split(';')[0]);
  if (set.length) cookie = set.join('; ');
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

await call('POST', '/auth/sign-up/email', { email: EMAIL, password: PASSWORD, name: 'Deneme Kullanıcı' });
const admin = new URL(process.env.DATABASE_ADMIN_URL);
admin.pathname = `/${process.env.SEED_DB}`;
const db = new pg.Client({ connectionString: admin.toString() });
await db.connect();
await db.query('update auth_user set email_verified = true where email = $1', [EMAIL]);
await db.end();
await call('POST', '/auth/sign-in/email', { email: EMAIL, password: PASSWORD });

const org = await call('POST', '/v1/organizations', { displayName: 'Örnek Atölye Tasarım ve Danışmanlık', baseCurrency: 'TRY', locale: 'tr', timezone: 'Europe/Istanbul', country: 'TR' });
const o = `/v1/organizations/${org.id}`;
const accounts = await call('POST', `${o}/accounts/apply-template`, { templateKey: 'service', confirm: true });
const bank = accounts.filter((a) => a.subtype === 'cash_bank').at(-1).id;
const income = accounts.find((a) => a.type === 'income').id;
const expense = accounts.find((a) => a.type === 'expense').id;
const equity = accounts.find((a) => a.type === 'equity').id;

const today = new Date();
const day = (back) => new Date(today.getTime() - back * 86400000).toISOString().slice(0, 10);
const entry = (back, description, debit, credit, amount, post = true) =>
  call('POST', `${o}/journal-entries`, { date: day(back), description, post, lines: [{ accountId: debit, amount }, { accountId: credit, amount: `-${amount}` }] });
await entry(160, 'Açılış sermayesi', bank, equity, '250000.00');
for (let month = 5; month >= 0; month--) {
  await entry(month * 30 + 3, 'Danışmanlık hizmet geliri', bank, income, `${42000 + (5 - month) * 3500}.50`);
  await entry(month * 30 + 2, 'Ofis kirası ve giderler', expense, bank, `${18000 + month * 900}.25`);
}
await entry(1, 'Kesinleşmemiş taslak örneği', expense, bank, '1250.00', false);

const customer = await call('POST', `${o}/contacts`, { kind: 'customer', name: 'Mavi Deniz Lojistik Sanayi ve Ticaret Anonim Şirketi', email: 'muhasebe@ornek.test' });
const vendor = await call('POST', `${o}/contacts`, { kind: 'vendor', name: 'Kuzey Kırtasiye' });
await call('POST', `${o}/documents`, { kind: 'expense', date: day(2), amount: '845.90', description: 'Toner ve kağıt', contactId: vendor.id, categoryAccountId: expense, paymentAccountId: bank, post: true });
const invoice = await call('POST', `${o}/invoices`, { kind: 'sales', contactId: customer.id, issueDate: day(45), dueDate: day(15), lines: [{ accountId: income, description: 'Tasarım hizmeti', quantity: 2, unitPrice: '12500.00' }] });
await call('POST', `${o}/invoices/${invoice.id}/post`);
await call('POST', `${o}/invoices/${invoice.id}/payments`, { date: day(10), amount: '10000.00', cashAccountId: bank }).catch((e) => console.log(e.message));
await call('POST', `${o}/invoices`, { kind: 'bill', supplierReference: 'KK-2026-118', contactId: vendor.id, issueDate: day(5), dueDate: day(-25), lines: [{ accountId: expense, description: 'Yazıcı bakımı', quantity: 1, unitPrice: '3200.00' }] });
console.log(`seeded ${EMAIL}`);
