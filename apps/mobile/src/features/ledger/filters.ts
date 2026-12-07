// Liste süzme: sunucuda arama ucu yok; yalnız indirilen kayıtlar süzülür (yevmiye listesi son 200 kayıttır).
const fold = (value: string) => value.toLocaleLowerCase('tr');

export const JOURNAL_CAP = 200;

export interface EntryFilter { query: string; status: string; from: string; to: string }

export function filterEntries<T extends { number: string | null; description: string; total: string; status: string; date: string }>(entries: readonly T[], filter: EntryFilter): T[] {
  const needle = fold(filter.query.trim());
  return entries.filter((e) =>
    (filter.status === 'all' || e.status === filter.status)
    && (!filter.from || e.date >= filter.from)
    && (!filter.to || e.date <= filter.to)
    && (!needle || fold(`${e.number ?? ''} ${e.description} ${e.total}`).includes(needle)));
}

export function filterAccounts<T extends { code: string; name: string; status: string }>(accounts: readonly T[], query: string, showArchived: boolean): T[] {
  const needle = fold(query.trim());
  return accounts
    .filter((a) => (showArchived || a.status === 'active') && (!needle || fold(`${a.code} ${a.name}`).includes(needle)))
    .sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
}

export function filterLedgerLines<T extends { entryNumber: string; description: string; amount: string; date: string }>(lines: readonly T[], query: string, from: string, to: string): T[] {
  const needle = fold(query.trim());
  return lines.filter((l) =>
    (!from || l.date >= from) && (!to || l.date <= to) && (!needle || fold(`${l.entryNumber} ${l.description} ${l.amount}`).includes(needle)));
}
