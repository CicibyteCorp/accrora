// Saat dilimi önerisi ve araması (K147). Statik, pakete gömülü tablolar; dış hizmet yok. Saklanan değer her zaman
// kanonik IANA adıdır (ör. America/New_York); şehir, eyalet, ülke ve UTC farkı yalnız arama ve gösterim içindir.
//  - suggestTimeZone: ülke (+ çok bölgeli ülkelerde eyalet/il) → önerilen bölge. Öneri yalnız öneridir.
//  - searchTimeZones: şehir, eyalet, ülke adı (TR/EN), IANA adı veya UTC farkıyla arama.
import { regionSuggestion } from './region.ts';
import { ZONE_COUNTRY_ROWS } from './timezone-countries.ts';

const ZONE_COUNTRY: ReadonlyMap<string, string> = new Map(
  ZONE_COUNTRY_ROWS.map((row) => {
    const i = row.lastIndexOf(':');
    return [row.slice(0, i), row.slice(i + 1)];
  }),
);

/** Bölgenin ülkesi (tzdata zone.tab); bilinmiyorsa null (ör. UTC). */
export function zoneCountry(zone: string): string | null {
  return ZONE_COUNTRY.get(zone) ?? null;
}

// Çok bölgeli ülkelerin eyalet/il tablosu: "ÜLKE|KOD|Ad1;Ad2|Bölge". Kod ISO 3166-2'nin ülke sonrası kısmı.
// Bölge, eyaletin nüfusça büyük kısmının saat dilimi (ör. Indiana → America/Indiana/Indianapolis).
const SUBDIVISION_ROWS = [
  // Amerika Birleşik Devletleri: 50 eyalet + DC
  'US|AL|Alabama|America/Chicago', 'US|AK|Alaska|America/Anchorage', 'US|AZ|Arizona|America/Phoenix',
  'US|AR|Arkansas|America/Chicago', 'US|CA|California;Kaliforniya|America/Los_Angeles', 'US|CO|Colorado|America/Denver',
  'US|CT|Connecticut|America/New_York', 'US|DE|Delaware|America/New_York', 'US|DC|District of Columbia;Washington DC|America/New_York',
  'US|FL|Florida|America/New_York', 'US|GA|Georgia|America/New_York', 'US|HI|Hawaii|Pacific/Honolulu',
  'US|ID|Idaho|America/Boise', 'US|IL|Illinois|America/Chicago', 'US|IN|Indiana|America/Indiana/Indianapolis',
  'US|IA|Iowa|America/Chicago', 'US|KS|Kansas|America/Chicago', 'US|KY|Kentucky|America/New_York',
  'US|LA|Louisiana|America/Chicago', 'US|ME|Maine|America/New_York', 'US|MD|Maryland|America/New_York',
  'US|MA|Massachusetts|America/New_York', 'US|MI|Michigan|America/Detroit', 'US|MN|Minnesota|America/Chicago',
  'US|MS|Mississippi|America/Chicago', 'US|MO|Missouri|America/Chicago', 'US|MT|Montana|America/Denver',
  'US|NE|Nebraska|America/Chicago', 'US|NV|Nevada|America/Los_Angeles', 'US|NH|New Hampshire|America/New_York',
  'US|NJ|New Jersey|America/New_York', 'US|NM|New Mexico|America/Denver', 'US|NY|New York|America/New_York',
  'US|NC|North Carolina;Kuzey Carolina|America/New_York', 'US|ND|North Dakota;Kuzey Dakota|America/Chicago',
  'US|OH|Ohio|America/New_York', 'US|OK|Oklahoma|America/Chicago', 'US|OR|Oregon|America/Los_Angeles',
  'US|PA|Pennsylvania|America/New_York', 'US|RI|Rhode Island|America/New_York',
  'US|SC|South Carolina;Güney Carolina|America/New_York', 'US|SD|South Dakota;Güney Dakota|America/Chicago',
  'US|TN|Tennessee|America/Chicago', 'US|TX|Texas;Teksas|America/Chicago', 'US|UT|Utah|America/Denver',
  'US|VT|Vermont|America/New_York', 'US|VA|Virginia|America/New_York', 'US|WA|Washington|America/Los_Angeles',
  'US|WV|West Virginia;Batı Virginia|America/New_York', 'US|WI|Wisconsin|America/Chicago', 'US|WY|Wyoming|America/Denver',
  // Kanada
  'CA|AB|Alberta|America/Edmonton', 'CA|BC|British Columbia|America/Vancouver', 'CA|MB|Manitoba|America/Winnipeg',
  'CA|NB|New Brunswick|America/Moncton', 'CA|NL|Newfoundland and Labrador;Newfoundland|America/St_Johns',
  'CA|NS|Nova Scotia|America/Halifax', 'CA|NT|Northwest Territories|America/Edmonton', 'CA|NU|Nunavut|America/Iqaluit',
  'CA|ON|Ontario|America/Toronto', 'CA|PE|Prince Edward Island|America/Halifax', 'CA|QC|Quebec;Québec|America/Toronto',
  'CA|SK|Saskatchewan|America/Regina', 'CA|YT|Yukon|America/Whitehorse',
  // Avustralya
  'AU|ACT|Australian Capital Territory;Canberra|Australia/Sydney', 'AU|NSW|New South Wales|Australia/Sydney',
  'AU|NT|Northern Territory|Australia/Darwin', 'AU|QLD|Queensland|Australia/Brisbane', 'AU|SA|South Australia|Australia/Adelaide',
  'AU|TAS|Tasmania|Australia/Hobart', 'AU|VIC|Victoria|Australia/Melbourne', 'AU|WA|Western Australia|Australia/Perth',
  // Brezilya
  'BR|AC|Acre|America/Rio_Branco', 'BR|AL|Alagoas|America/Maceio', 'BR|AP|Amapá|America/Belem', 'BR|AM|Amazonas|America/Manaus',
  'BR|BA|Bahia|America/Bahia', 'BR|CE|Ceará|America/Fortaleza', 'BR|DF|Distrito Federal;Brasília|America/Sao_Paulo',
  'BR|ES|Espírito Santo|America/Sao_Paulo', 'BR|GO|Goiás|America/Sao_Paulo', 'BR|MA|Maranhão|America/Fortaleza',
  'BR|MT|Mato Grosso|America/Cuiaba', 'BR|MS|Mato Grosso do Sul|America/Campo_Grande', 'BR|MG|Minas Gerais|America/Sao_Paulo',
  'BR|PA|Pará|America/Belem', 'BR|PB|Paraíba|America/Fortaleza', 'BR|PR|Paraná|America/Sao_Paulo', 'BR|PE|Pernambuco|America/Recife',
  'BR|PI|Piauí|America/Fortaleza', 'BR|RJ|Rio de Janeiro|America/Sao_Paulo', 'BR|RN|Rio Grande do Norte|America/Fortaleza',
  'BR|RS|Rio Grande do Sul|America/Sao_Paulo', 'BR|RO|Rondônia|America/Porto_Velho', 'BR|RR|Roraima|America/Boa_Vista',
  'BR|SC|Santa Catarina|America/Sao_Paulo', 'BR|SP|São Paulo|America/Sao_Paulo', 'BR|SE|Sergipe|America/Maceio',
  'BR|TO|Tocantins|America/Araguaina',
  // Meksika
  'MX|AGU|Aguascalientes|America/Mexico_City', 'MX|BCN|Baja California|America/Tijuana', 'MX|BCS|Baja California Sur|America/Mazatlan',
  'MX|CAM|Campeche|America/Merida', 'MX|CHP|Chiapas|America/Mexico_City', 'MX|CHH|Chihuahua|America/Chihuahua',
  'MX|CMX|Ciudad de México;Mexico City|America/Mexico_City', 'MX|COA|Coahuila|America/Monterrey', 'MX|COL|Colima|America/Mexico_City',
  'MX|DUR|Durango|America/Monterrey', 'MX|GUA|Guanajuato|America/Mexico_City', 'MX|GRO|Guerrero|America/Mexico_City',
  'MX|HID|Hidalgo|America/Mexico_City', 'MX|JAL|Jalisco|America/Mexico_City', 'MX|MEX|México;Estado de México|America/Mexico_City',
  'MX|MIC|Michoacán|America/Mexico_City', 'MX|MOR|Morelos|America/Mexico_City', 'MX|NAY|Nayarit|America/Mazatlan',
  'MX|NLE|Nuevo León|America/Monterrey', 'MX|OAX|Oaxaca|America/Mexico_City', 'MX|PUE|Puebla|America/Mexico_City',
  'MX|QUE|Querétaro|America/Mexico_City', 'MX|ROO|Quintana Roo|America/Cancun', 'MX|SLP|San Luis Potosí|America/Mexico_City',
  'MX|SIN|Sinaloa|America/Mazatlan', 'MX|SON|Sonora|America/Hermosillo', 'MX|TAB|Tabasco|America/Mexico_City',
  'MX|TAM|Tamaulipas|America/Matamoros', 'MX|TLA|Tlaxcala|America/Mexico_City', 'MX|VER|Veracruz|America/Mexico_City',
  'MX|YUC|Yucatán|America/Merida', 'MX|ZAC|Zacatecas|America/Mexico_City',
  // Rusya (büyük federal birimler)
  'RU|MOW|Moscow;Moskova|Europe/Moscow', 'RU|SPE|Saint Petersburg;St Petersburg;Sankt-Peterburg|Europe/Moscow',
  'RU|TA|Tatarstan|Europe/Moscow', 'RU|KGD|Kaliningrad|Europe/Kaliningrad', 'RU|SAM|Samara|Europe/Samara',
  'RU|SVE|Sverdlovsk;Yekaterinburg|Asia/Yekaterinburg', 'RU|OMS|Omsk|Asia/Omsk', 'RU|NVS|Novosibirsk|Asia/Novosibirsk',
  'RU|KYA|Krasnoyarsk|Asia/Krasnoyarsk', 'RU|IRK|Irkutsk|Asia/Irkutsk', 'RU|SA|Sakha;Yakutia|Asia/Yakutsk',
  'RU|PRI|Primorsky;Vladivostok|Asia/Vladivostok', 'RU|MAG|Magadan|Asia/Magadan', 'RU|KAM|Kamchatka|Asia/Kamchatka',
  // Endonezya
  'ID|JK|Jakarta|Asia/Jakarta', 'ID|JB|West Java;Jawa Barat|Asia/Jakarta', 'ID|JI|East Java;Jawa Timur|Asia/Jakarta',
  'ID|BA|Bali|Asia/Makassar', 'ID|SN|South Sulawesi;Sulawesi Selatan|Asia/Makassar', 'ID|PA|Papua|Asia/Jayapura',
  // Kazakistan
  'KZ|ALA|Almaty|Asia/Almaty', 'KZ|AST|Astana|Asia/Almaty', 'KZ|AKT|Aktobe;Aktöbe|Asia/Aqtobe', 'KZ|ATY|Atyrau|Asia/Atyrau',
] as const;

export interface Subdivision {
  readonly code: string;
  readonly name: string;
  readonly names: readonly string[];
  readonly zone: string;
}

const SUBDIVISIONS: ReadonlyMap<string, readonly Subdivision[]> = (() => {
  const map = new Map<string, Subdivision[]>();
  for (const row of SUBDIVISION_ROWS) {
    const [country, code, names, zone] = row.split('|') as [string, string, string, string];
    const list = names.split(';');
    const item = Object.freeze({ code, name: list[0]!, names: Object.freeze(list), zone });
    map.set(country, [...(map.get(country) ?? []), item]);
  }
  return map;
})();

/** Eyalet/il tablosu olan (çok bölgeli) ülkeler. */
export const multiZoneCountries: readonly string[] = Object.freeze([...SUBDIVISIONS.keys()]);

/** Ülkenin eyalet/il listesi (yalnız çok bölgeli ülkeler); yoksa boş. */
export function subdivisionsOf(country: string): readonly Subdivision[] {
  return SUBDIVISIONS.get(country) ?? [];
}

/** Arama ve eşleştirme için sadeleştirme: aksan yok, küçük harf, Türkçe ı/İ → i, noktalama boşluk. */
export function normalizeSearch(value: string): string {
  return value
    .replace(/[ıİ]/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[_/,.()'’-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Yazılan eyalet/il (kod veya ad) tablodaki hangi birime denk; yoksa null. */
export function findSubdivision(country: string, region: string | null | undefined): Subdivision | null {
  if (!region) return null;
  const q = normalizeSearch(region);
  if (!q) return null;
  return subdivisionsOf(country).find((s) => normalizeSearch(s.code) === q || s.names.some((n) => normalizeSearch(n) === q)) ?? null;
}

/**
 * Önerilen saat dilimi: çok bölgeli ülkede eyalet/il eşleşirse onun bölgesi (US + DE → America/New_York), yoksa
 * ülkenin varsayılanı (K127). Bilinmeyen ülke → null. Kullanıcı öneriyi her zaman değiştirebilir.
 */
export function suggestTimeZone(country: string, region?: string | null): string | null {
  const sub = findSubdivision(country, region);
  if (sub) return sub.zone;
  return regionSuggestion(country)?.timeZone ?? null;
}

// Arama takma adları: büyük şehirler ve bilinen yerler → bölge. "Ad|Bölge".
const ALIAS_ROWS = [
  'Wilmington|America/New_York', 'Dover|America/New_York', 'Newark|America/New_York', 'Boston|America/New_York',
  'Philadelphia|America/New_York', 'Washington DC|America/New_York', 'Atlanta|America/New_York', 'Miami|America/New_York',
  'Orlando|America/New_York', 'Tampa|America/New_York', 'Charlotte|America/New_York', 'Pittsburgh|America/New_York',
  'Baltimore|America/New_York', 'Brooklyn|America/New_York', 'Manhattan|America/New_York', 'Chicago|America/Chicago',
  'Houston|America/Chicago', 'Dallas|America/Chicago', 'Austin|America/Chicago', 'San Antonio|America/Chicago',
  'Minneapolis|America/Chicago', 'Nashville|America/Chicago', 'New Orleans|America/Chicago', 'St. Louis|America/Chicago',
  'Kansas City|America/Chicago', 'Denver|America/Denver', 'Salt Lake City|America/Denver', 'Albuquerque|America/Denver',
  'Phoenix|America/Phoenix', 'Los Angeles|America/Los_Angeles', 'San Francisco|America/Los_Angeles',
  'San Diego|America/Los_Angeles', 'San Jose|America/Los_Angeles', 'Silicon Valley|America/Los_Angeles',
  'Seattle|America/Los_Angeles', 'Portland|America/Los_Angeles', 'Las Vegas|America/Los_Angeles', 'Detroit|America/Detroit',
  'Indianapolis|America/Indiana/Indianapolis', 'Honolulu|Pacific/Honolulu', 'Anchorage|America/Anchorage',
  'Toronto|America/Toronto', 'Montreal|America/Toronto', 'Montréal|America/Toronto', 'Ottawa|America/Toronto',
  'Vancouver|America/Vancouver', 'Calgary|America/Edmonton', 'Edmonton|America/Edmonton', 'Winnipeg|America/Winnipeg',
  'Halifax|America/Halifax', 'Mexico City|America/Mexico_City', 'Guadalajara|America/Mexico_City',
  'Monterrey|America/Monterrey', 'Tijuana|America/Tijuana', 'Cancún|America/Cancun', 'São Paulo|America/Sao_Paulo',
  'Rio de Janeiro|America/Sao_Paulo', 'Brasília|America/Sao_Paulo', 'Buenos Aires|America/Argentina/Buenos_Aires',
  'Santiago|America/Santiago', 'Bogotá|America/Bogota', 'Lima|America/Lima', 'Caracas|America/Caracas',
  'İstanbul|Europe/Istanbul', 'Ankara|Europe/Istanbul', 'İzmir|Europe/Istanbul', 'Bursa|Europe/Istanbul',
  'Antalya|Europe/Istanbul', 'Adana|Europe/Istanbul', 'Konya|Europe/Istanbul', 'Gaziantep|Europe/Istanbul',
  'London|Europe/London', 'Londra|Europe/London', 'Manchester|Europe/London', 'Edinburgh|Europe/London',
  'Dublin|Europe/Dublin', 'Paris|Europe/Paris', 'Lyon|Europe/Paris', 'Berlin|Europe/Berlin', 'Munich|Europe/Berlin',
  'München|Europe/Berlin', 'Frankfurt|Europe/Berlin', 'Hamburg|Europe/Berlin', 'Cologne|Europe/Berlin', 'Köln|Europe/Berlin',
  'Madrid|Europe/Madrid', 'Barcelona|Europe/Madrid', 'Lisbon|Europe/Lisbon', 'Lizbon|Europe/Lisbon', 'Rome|Europe/Rome',
  'Roma|Europe/Rome', 'Milan|Europe/Rome', 'Milano|Europe/Rome', 'Amsterdam|Europe/Amsterdam', 'Rotterdam|Europe/Amsterdam',
  'Brussels|Europe/Brussels', 'Brüksel|Europe/Brussels', 'Zurich|Europe/Zurich', 'Zürih|Europe/Zurich',
  'Geneva|Europe/Zurich', 'Cenevre|Europe/Zurich', 'Vienna|Europe/Vienna', 'Viyana|Europe/Vienna',
  'Stockholm|Europe/Stockholm', 'Oslo|Europe/Oslo', 'Copenhagen|Europe/Copenhagen', 'Kopenhag|Europe/Copenhagen',
  'Helsinki|Europe/Helsinki', 'Warsaw|Europe/Warsaw', 'Varşova|Europe/Warsaw', 'Prague|Europe/Prague', 'Prag|Europe/Prague',
  'Budapest|Europe/Budapest', 'Athens|Europe/Athens', 'Atina|Europe/Athens', 'Bucharest|Europe/Bucharest',
  'Bükreş|Europe/Bucharest', 'Sofia|Europe/Sofia', 'Belgrade|Europe/Belgrade', 'Kyiv|Europe/Kyiv', 'Kiev|Europe/Kyiv',
  'Moscow|Europe/Moscow', 'Moskova|Europe/Moscow', 'Saint Petersburg|Europe/Moscow',
  'Baku|Asia/Baku', 'Bakü|Asia/Baku', 'Tbilisi|Asia/Tbilisi', 'Tiflis|Asia/Tbilisi', 'Nicosia|Asia/Nicosia', 'Lefkoşa|Asia/Nicosia',
  'Dubai|Asia/Dubai', 'Abu Dhabi|Asia/Dubai', 'Riyadh|Asia/Riyadh', 'Riyad|Asia/Riyadh', 'Jeddah|Asia/Riyadh',
  'Doha|Asia/Qatar', 'Kuwait City|Asia/Kuwait', 'Tel Aviv|Asia/Jerusalem', 'Tehran|Asia/Tehran', 'Tahran|Asia/Tehran',
  'Cairo|Africa/Cairo', 'Kahire|Africa/Cairo', 'Casablanca|Africa/Casablanca', 'Lagos|Africa/Lagos', 'Nairobi|Africa/Nairobi',
  'Johannesburg|Africa/Johannesburg', 'Cape Town|Africa/Johannesburg', 'Mumbai|Asia/Kolkata', 'Delhi|Asia/Kolkata',
  'New Delhi|Asia/Kolkata', 'Bangalore|Asia/Kolkata', 'Bengaluru|Asia/Kolkata', 'Chennai|Asia/Kolkata', 'Karachi|Asia/Karachi',
  'Lahore|Asia/Karachi', 'Dhaka|Asia/Dhaka', 'Tashkent|Asia/Tashkent', 'Taşkent|Asia/Tashkent', 'Almaty|Asia/Almaty',
  'Bangkok|Asia/Bangkok', 'Singapore|Asia/Singapore', 'Singapur|Asia/Singapore', 'Kuala Lumpur|Asia/Kuala_Lumpur',
  'Jakarta|Asia/Jakarta', 'Cakarta|Asia/Jakarta', 'Manila|Asia/Manila', 'Ho Chi Minh City|Asia/Ho_Chi_Minh',
  'Hanoi|Asia/Ho_Chi_Minh', 'Hong Kong|Asia/Hong_Kong', 'Beijing|Asia/Shanghai', 'Pekin|Asia/Shanghai',
  'Shanghai|Asia/Shanghai', 'Şanghay|Asia/Shanghai', 'Shenzhen|Asia/Shanghai', 'Guangzhou|Asia/Shanghai',
  'Taipei|Asia/Taipei', 'Seoul|Asia/Seoul', 'Seul|Asia/Seoul', 'Tokyo|Asia/Tokyo', 'Osaka|Asia/Tokyo',
  'Sydney|Australia/Sydney', 'Melbourne|Australia/Melbourne', 'Brisbane|Australia/Brisbane', 'Perth|Australia/Perth',
  'Adelaide|Australia/Adelaide', 'Auckland|Pacific/Auckland', 'Wellington|Pacific/Auckland',
] as const;

export interface TimeZoneAlias {
  readonly name: string;
  readonly zone: string;
}

/** Arama takma adları: şehir listesi + çok bölgeli ülkelerin eyalet/il adları ve kodları ("Delaware", "DE"). */
export const timeZoneAliases: readonly TimeZoneAlias[] = Object.freeze([
  ...[...new Set<string>(ALIAS_ROWS)].map((row) => {
    const [name, zone] = row.split('|') as [string, string];
    return Object.freeze({ name, zone });
  }),
  ...[...SUBDIVISIONS.entries()].flatMap(([country, subs]) => subs.flatMap((s) =>
    s.names.map((n) => Object.freeze({ name: `${n}, ${country}`, zone: s.zone })))),
]);

/** Bölgenin UTC farkı, ör. "UTC+03:00", "UTC-05:00", "UTC+00:00" (verilen anda; yaz saati dahil). */
export function utcOffset(zone: string, at: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
    const m = /GMT([+\-−])(\d{1,2})(?::?(\d{2}))?/.exec(part);
    if (!m) return 'UTC+00:00';
    const sign = m[1] === '+' ? '+' : '-';
    return `UTC${sign}${m[2]!.padStart(2, '0')}:${m[3] ?? '00'}`;
  } catch {
    return 'UTC+00:00';
  }
}

function offsetMinutes(label: string): number {
  const m = /UTC([+-])(\d{2}):(\d{2})/.exec(label);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/** "utc+3", "GMT-5", "+05:30", "-0800" gibi bir fark sorgusu ise dakika; değilse null. */
function offsetQuery(query: string): number | null {
  const m = /^(?:utc|gmt)?\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(query.trim());
  if (!m) return /^(utc|gmt)$/i.test(query.trim()) ? 0 : null;
  const h = Number(m[2]);
  const min = Number(m[3] ?? 0);
  if (h > 14 || min > 59) return null;
  return (m[1] === '+' ? 1 : -1) * (h * 60 + min);
}

/** Bölge adının şehir kısmı: "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export function zoneCity(zone: string): string {
  return (zone.split('/').pop() ?? zone).replaceAll('_', ' ');
}

export interface TimeZoneOption {
  /** Kanonik IANA adı (saklanan değer). */
  readonly zone: string;
  readonly city: string;
  /** ISO 3166-1 alpha-2; bilinmiyorsa null (ör. UTC). */
  readonly country: string | null;
  readonly offset: string;
  /** Takma adla bulunduysa o ad (ör. "Wilmington" veya "Delaware, US"). */
  readonly alias?: string;
}

export interface SearchOptions {
  /** Ülke kodu → aranabilir adlar (ör. TR ve EN görünen adları). */
  countryNames?: (country: string) => readonly string[];
  at?: Date;
  limit?: number;
}

/**
 * Saat dilimi araması: boş sorgu bütün listeyi döner. Şehir (takma adlar dahil), eyalet, ülke adı veya kodu, IANA adı
 * ya da UTC farkı ("UTC+3", "-05:00") ile. Her sözcük eşleşmelidir. Takma adla eşleşenler önce gelir.
 */
export function searchTimeZones(query: string, zones: readonly string[], options: SearchOptions = {}): TimeZoneOption[] {
  const at = options.at ?? new Date();
  const option = (zone: string, alias?: string): TimeZoneOption => ({
    zone, city: zoneCity(zone), country: zoneCountry(zone), offset: utcOffset(zone, at), ...(alias ? { alias } : {}),
  });
  const q = query.trim();
  if (!q) return zones.map((z) => option(z)).slice(0, options.limit ?? zones.length);
  const available = new Set(zones);
  const wantOffset = offsetQuery(q);
  if (wantOffset !== null) {
    return zones.map((z) => option(z)).filter((o) => offsetMinutes(o.offset) === wantOffset).slice(0, options.limit ?? zones.length);
  }
  const words = normalizeSearch(q).split(' ').filter(Boolean);
  const matches = (hay: string) => words.every((w) => hay.includes(w));
  const out = new Map<string, TimeZoneOption>();
  // 1) takma adlar (şehir, eyalet)
  for (const a of timeZoneAliases) {
    if (!available.has(a.zone) || out.has(a.zone)) continue;
    if (matches(normalizeSearch(a.name))) out.set(a.zone, option(a.zone, a.name));
  }
  // 2) bölge adı, şehir, ülke kodu ve adları
  for (const z of zones) {
    if (out.has(z)) continue;
    const cc = zoneCountry(z);
    const hay = normalizeSearch([z, zoneCity(z), cc ?? '', ...(cc && options.countryNames ? options.countryNames(cc) : [])].join(' '));
    if (matches(hay)) out.set(z, option(z));
  }
  return [...out.values()].slice(0, options.limit ?? out.size);
}

/**
 * Seçicinin listesi: IANA kanonik adları. Çalışma ortamının listesi (`Intl.supportedValuesOf`) bazı bölgeleri eski CLDR
 * adıyla verir (Asia/Calcutta, Europe/Kiev…); tzdata zone.tab'daki kanonik ad (Asia/Kolkata, Europe/Kyiv) tercih edilir ve
 * eski ad listeden düşer. Ortamın tanımadığı bölge listeye girmez. "UTC" başta. Eski adla kayıtlı değer (`keep`) korunur.
 */
export function availableTimeZones(keep: readonly string[] = []): string[] {
  let runtime: string[] = [];
  try {
    runtime = Intl.supportedValuesOf('timeZone');
  } catch {
    runtime = [];
  }
  const canon = (z: string) => {
    try {
      return new Intl.DateTimeFormat('en', { timeZone: z }).resolvedOptions().timeZone;
    } catch {
      return null;
    }
  };
  const tab = [...ZONE_COUNTRY.keys()].filter((z) => canon(z) !== null);
  const covered = new Set(tab.map((z) => canon(z)));
  const extra = runtime.filter((z) => !ZONE_COUNTRY.has(z) && !covered.has(z));
  const rest = [...new Set([...tab, ...extra, ...keep.filter(Boolean)])].filter((z) => z !== 'UTC').sort((a, b) => a.localeCompare(b));
  return ['UTC', ...rest];
}
