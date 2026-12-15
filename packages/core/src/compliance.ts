// Uyum takvimi (K211, A51–A53): şirket profilinden son tarihler hesaplanır, saklanmaz. Kurallar burada ve her öğe resmî
// kaynağını taşır. Takvim bilgi ve hatırlatmadır: beyan hazırlamaz, göndermez, tutar hesaplamaz (PROJECT.md §2).
// Kuralı olmayan tür veya ülke için tahmin üretilmez; `complianceSupport` nedenini söyler.

export const entityTypes = ['c_corp', 's_corp', 'llc', 'sole_prop', 'partnership', 'nonprofit', 'tr_ltd', 'tr_as', 'other'] as const;
export type EntityType = (typeof entityTypes)[number];

export const recurrences = ['none', 'yearly'] as const;
export type Recurrence = (typeof recurrences)[number];

export interface ComplianceProfile {
  /** Organizasyonun ülkesi (ISO 3166-1 alpha-2); kuruluş yeri yoksa bu kullanılır. */
  country: string | null;
  entityType: EntityType | null;
  /** ISO 3166-2 biçimi: "US-DE" veya yalnız ülke "TR". */
  formationJurisdiction: string | null;
  formationDate: string | null;
  /** Doğrudan veya dolaylı %25+ yabancı sahiplik (Form 5472). */
  foreignOwned: boolean;
  registeredAgentRenewalDate: string | null;
  /** Defterin mali yıl başlangıç ayı (1–12); vergi yılı buradan gelir. */
  fiscalYearStartMonth: number;
}

export type ComplianceKind = 'filing' | 'renewal';

export interface ComplianceItem {
  /** `<kural>:<dönem>`; durum kaydının anahtarı. */
  key: string;
  ruleId: string;
  /** Vergi yılı sonu (beyanlar) veya son tarih (yıllık öğeler). */
  period: string;
  dueDate: string;
  extendedDueDate: string | null;
  kind: ComplianceKind;
  title: Readonly<{ tr: string; en: string }>;
  note: Readonly<{ tr: string; en: string }>;
  sourceUrl: string | null;
}

export type ComplianceSupportReason = 'profile_incomplete' | 'country' | 'entity_type';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_WINDOW_DAYS = 3700; // ~10 yıl

// ------------------------------------------------------------------ tarih yardımcıları (UTC, saat yok)
function parts(date: string): [number, number, number] {
  const m = ISO_DATE.exec(date);
  if (!m) throw new RangeError(`invalid date: ${date}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
const iso = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const toUtc = (date: string) => { const [y, m, d] = parts(date); return Date.UTC(y, m - 1, d); };
const fromUtc = (ms: number) => { const x = new Date(ms); return iso(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()); };
const addDays = (date: string, n: number) => fromUtc(toUtc(date) + n * 86_400_000);
const weekday = (date: string) => new Date(toUtc(date)).getUTCDay(); // 0 pazar … 6 cumartesi
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Ay ekler; ayın günü yoksa ayın son günü (29 Şubat → 28 Şubat). */
function addMonths(date: string, n: number): string {
  const [y, m, d] = parts(date);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return iso(ny, nm, Math.min(d, daysIn(ny, nm)));
}

/** Ayın n. haftanın günü (n = -1: son). */
function nthWeekday(y: number, m: number, dow: number, n: number): string {
  if (n > 0) {
    const first = weekday(iso(y, m, 1));
    return iso(y, m, 1 + ((dow - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = daysIn(y, m);
  const last = weekday(iso(y, m, lastDay));
  return iso(y, m, lastDay - ((last - dow + 7) % 7));
}

/** Sabit tarihli tatilin gözlenen günü: cumartesi → cuma, pazar → pazartesi. */
function observed(date: string): string {
  const w = weekday(date);
  return w === 6 ? addDays(date, -1) : w === 0 ? addDays(date, 1) : date;
}

const holidayCache = new Map<number, Set<string>>();
/** IRS son tarihleri için resmî tatiller: federal tatiller (5 U.S.C. 6103) ve DC Emancipation Day (16 Nisan). */
function legalHolidays(y: number): Set<string> {
  const cached = holidayCache.get(y);
  if (cached) return cached;
  const days = new Set<string>([
    observed(iso(y, 1, 1)), observed(iso(y + 1, 1, 1)), // 1 Ocak cumartesiyse önceki yılın 31 Aralık'ı gözlenir
    nthWeekday(y, 1, 1, 3), nthWeekday(y, 2, 1, 3), observed(iso(y, 4, 16)), nthWeekday(y, 5, 1, -1),
    observed(iso(y, 6, 19)), observed(iso(y, 7, 4)), nthWeekday(y, 9, 1, 1), nthWeekday(y, 10, 1, 2),
    observed(iso(y, 11, 11)), nthWeekday(y, 11, 4, 4), observed(iso(y, 12, 25)),
  ].filter((d) => d.startsWith(`${y}-`)));
  holidayCache.set(y, days);
  return days;
}

export function isLegalHoliday(date: string): boolean {
  return legalHolidays(parts(date)[0]).has(date);
}

/** Hafta sonu veya resmî tatile düşen son tarih sonraki iş gününe kayar (IRC 7503). */
export function nextBusinessDay(date: string): string {
  let d = date;
  while (weekday(d) === 0 || weekday(d) === 6 || isLegalHoliday(d)) d = addDays(d, 1);
  return d;
}

/** Bir anın verilen saat dilimindeki takvim günü. */
export function localDate(zone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** Tek seferlik veya yıllık öğenin [from, to] aralığındaki tarihleri. */
export function recurringDates(start: string, recurrence: Recurrence, from: string, to: string): string[] {
  if (recurrence === 'none') return start >= from && start <= to ? [start] : [];
  const out: string[] = [];
  const [sy] = parts(start);
  const [fy] = parts(from);
  const [ty] = parts(to);
  for (let y = Math.max(sy, fy); y <= ty; y++) {
    const d = addMonths(start, (y - sy) * 12);
    if (d >= from && d <= to && d >= start) out.push(d);
  }
  return out;
}

// ------------------------------------------------------------------ vergi kimliği
const EIN = /^(\d{2})-?(\d{7})$/;
/** ABD'de EIN `NN-NNNNNNN` (dokuz rakam kabul edilip biçimlenir); başka ülkede kırpılmış serbest metin. Geçersizse null. */
export function normalizeTaxId(country: string | null, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (country === 'US') {
    const m = EIN.exec(v);
    return m ? `${m[1]}-${m[2]}` : null;
  }
  return v;
}

// ------------------------------------------------------------------ kurallar
const KEY = /^[a-z0-9.-]{1,80}:\d{4}-\d{2}-\d{2}$/;
export function isComplianceItemKey(key: string): boolean {
  if (!KEY.test(key)) return false;
  try { parts(key.slice(-10)); return true; } catch { return false; }
}

const SOURCES = {
  f1120: 'https://www.irs.gov/instructions/i1120',
  f5472: 'https://www.irs.gov/instructions/i5472',
  f7004: 'https://www.irs.gov/instructions/i7004',
  deFranchise: 'https://corp.delaware.gov/paytaxes/',
} as const;

function jurisdictionCountry(p: ComplianceProfile): string | null {
  return p.formationJurisdiction ? p.formationJurisdiction.slice(0, 2) : p.country;
}

export function complianceSupport(p: ComplianceProfile): { supported: boolean; reason: ComplianceSupportReason | null } {
  if (!p.entityType || !jurisdictionCountry(p)) return { supported: false, reason: 'profile_incomplete' };
  if (jurisdictionCountry(p) !== 'US') return { supported: false, reason: 'country' };
  if (p.entityType !== 'c_corp') return { supported: false, reason: 'entity_type' };
  return { supported: true, reason: null };
}

/** Vergi yılı sonları: mali yıl başlangıç ayından; kuruluştan önce biten yıl yok. */
function taxYearEnds(p: ComplianceProfile, fromYear: number, toYear: number): string[] {
  const out: string[] = [];
  const endMonth = p.fiscalYearStartMonth === 1 ? 12 : p.fiscalYearStartMonth - 1;
  for (let y = fromYear; y <= toYear; y++) {
    const end = iso(y, endMonth, daysIn(y, endMonth));
    if (p.formationDate && end < p.formationDate) continue;
    out.push(end);
  }
  return out;
}

function form1120Dates(yearEnd: string): { due: string; extended: string } {
  const [y, m] = parts(yearEnd);
  const begins = addDays(addMonths(yearEnd, -12), 1);
  // 30 Haziran'da biten ve 2026'dan önce başlayan vergi yılı: 3. ayın 15'i, uzatma 7 ay (Form 1120 ve 7004 talimatları).
  const juneException = m === 6 && begins < '2026-01-01';
  const statutory = addMonths(iso(y, m, 15), juneException ? 3 : 4);
  return { due: nextBusinessDay(statutory), extended: nextBusinessDay(addMonths(statutory, juneException ? 7 : 6)) };
}

export function complianceSchedule(p: ComplianceProfile, window: { from: string; to: string }): ComplianceItem[] {
  const { from, to } = window;
  if (to < from || (toUtc(to) - toUtc(from)) / 86_400_000 > MAX_WINDOW_DAYS) throw new RangeError('invalid window');
  const items: ComplianceItem[] = [];
  const inWindow = (d: string) => d >= from && d <= to;
  const [fromYear] = parts(from);
  const [toYear] = parts(to);

  if (complianceSupport(p).supported) {
    // Form 1120 ve 5472: son tarih vergi yılı sonundan en çok ~5 ay sonra; pencereyi kapsayan yıl sonları taranır.
    for (const end of taxYearEnds(p, fromYear - 1, toYear)) {
      const { due, extended } = form1120Dates(end);
      if (!inWindow(due)) continue;
      items.push({
        key: `us.form-1120:${end}`, ruleId: 'us.form-1120', period: end, dueDate: due, extendedDueDate: extended, kind: 'filing',
        title: { tr: 'Form 1120 — kurumlar vergisi beyannamesi', en: 'Form 1120 — U.S. corporation income tax return' },
        note: {
          tr: `${end} tarihinde biten vergi yılı. Form 7004 ile ${extended} tarihine uzatılabilir; uzatma yalnız beyanı uzatır, vergi ödemesini değil. Beyanı CPA'nızla hazırlayın.`,
          en: `Tax year ending ${end}. Form 7004 extends the return to ${extended}; the extension is for filing, not for paying tax. Prepare it with your CPA.`,
        },
        sourceUrl: SOURCES.f1120,
      });
      if (p.foreignOwned) {
        items.push({
          key: `us.form-5472:${end}`, ruleId: 'us.form-5472', period: end, dueDate: due, extendedDueDate: extended, kind: 'filing',
          title: { tr: 'Form 5472 — yabancı sahipli şirket bildirimi', en: 'Form 5472 — information return of a foreign-owned corporation' },
          note: {
            tr: 'Form 1120 ile birlikte, uzatma dahil aynı tarihte verilir. İlişkili taraf işlemlerini (ortaktan borç, sermaye, ödemeler) içerir. Geç veya eksik bildirimin cezası yüksektir; CPA ile hazırlayın.',
            en: 'Filed with Form 1120, by the same date including extensions. Reports transactions with related parties (shareholder loans, capital, payments). Penalties for late or incomplete filing are high; prepare it with your CPA.',
          },
          sourceUrl: SOURCES.f5472,
        });
      }
    }
    if (p.formationJurisdiction === 'US-DE') {
      const firstYear = p.formationDate ? parts(p.formationDate)[0] + 1 : fromYear;
      for (let y = Math.max(firstYear, fromYear); y <= toYear; y++) {
        const d = iso(y, 3, 1);
        if (!inWindow(d)) continue;
        items.push({
          key: `us-de.franchise-tax:${d}`, ruleId: 'us-de.franchise-tax', period: d, dueDate: d, extendedDueDate: null, kind: 'filing',
          title: { tr: 'Delaware yıllık rapor ve franchise vergisi', en: 'Delaware annual franchise tax report' },
          note: {
            tr: `${y - 1} yılı için; en geç 1 Mart. Vergi tutarı yönteme göre çok değişir (yetkili hisse veya varsayılan nominal sermaye); düşük olanı seçmek için CPA'nıza danışın.`,
            en: `For ${y - 1}; due on or before March 1. The tax varies widely by method (authorized shares or assumed par value capital); ask your CPA to use the lower one.`,
          },
          sourceUrl: SOURCES.deFranchise,
        });
      }
    }
  }

  if (p.registeredAgentRenewalDate) {
    for (const d of recurringDates(p.registeredAgentRenewalDate, 'yearly', from, to)) {
      items.push({
        key: `agent-renewal:${d}`, ruleId: 'agent-renewal', period: d, dueDate: d, extendedDueDate: null, kind: 'renewal',
        title: { tr: 'Registered agent yenilemesi', en: 'Registered agent renewal' },
        note: {
          tr: 'Profildeki yenileme tarihinden yıllık. Yenilenmezse resmî yazışmalar şirkete ulaşmayabilir.',
          en: 'Yearly from the renewal date in the profile. Without an agent, official notices may not reach the company.',
        },
        sourceUrl: null,
      });
    }
  }

  return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
}

export { SOURCES as complianceSources };
