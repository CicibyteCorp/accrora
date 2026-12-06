// Tarih yardımcıları. "Bugün" organizasyonun saat dilimindedir (sunucuyla aynı kural).
export function todayIn(timeZone: string, now = new Date()): string {
  let parts: Intl.DateTimeFormatPart[];
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  try {
    parts = new Intl.DateTimeFormat('en-US', { ...options, timeZone }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).formatToParts(now);
  }
  const p = (type: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === type)?.value ?? '';
  return `${p('year')}-${p('month')}-${p('day')}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (value: string) => new Date(`${value}T00:00:00Z`);

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = utc(value);
  return !Number.isNaN(d.getTime()) && iso(d) === value && value >= '1900-01-01' && value <= '2200-12-31';
}

export function addDays(value: string, days: number): string {
  const d = utc(value);
  d.setUTCDate(d.getUTCDate() + days);
  return iso(d);
}

export function monthStart(value: string, offset = 0): string {
  const d = utc(value);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)));
}

export function monthEnd(value: string, offset = 0): string {
  const d = utc(value);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset + 1, 0)));
}

export function fiscalYearStart(value: string, startMonth: number): string {
  const year = Number(value.slice(0, 4)) - (Number(value.slice(5, 7)) < startMonth ? 1 : 0);
  return `${year}-${pad(startMonth)}-01`;
}

export type Period = 'month' | 'last_month' | 'quarter' | 'year';

export function periodRange(period: Period, today: string, fiscalStartMonth: number): { from: string; to: string } {
  if (period === 'month') return { from: monthStart(today), to: today };
  if (period === 'last_month') return { from: monthStart(today, -1), to: monthEnd(today, -1) };
  const start = fiscalYearStart(today, fiscalStartMonth);
  if (period === 'year') return { from: start, to: today };
  const months = (Number(today.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(start.slice(5, 7));
  return { from: monthStart(start, months - (months % 3)), to: today };
}
