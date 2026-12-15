// Ülke paketleri (K187–K193, A38–A41): resmî kaynaklardan derlenmiş, sürümlü ve tarihli öneriler. Paket hiçbir kaydı
// kendiliğinden oluşturmaz veya değiştirmez: şirket önce paketin bir sürümünü açıkça kabul eder, sonra istediği öğeyi
// benimser; benimsenen öğe şirketin kendi kaydı olur (hesap, vergi oranı) ve sonra paketten bağımsızdır.
// Her öğe bir kaynağa bağlıdır: resmî alan adında https adresi, başlık, yayın bilgisi, yürürlük ve kontrol tarihi.
// Kaynağı bulunamayan öğe pakete girmez, sürümün `notFound` listesinde açıkça yazılır.
import { accountSubtypes, isAccountType, type AccountType } from './chart.ts';
import { entityTypes } from './compliance.ts';
import { isSupportRef } from './support.ts';
import { parseTaxRate } from './tax.ts';
import { trPack } from './country-packs/tr.ts';
import { usPack } from './country-packs/us.ts';

export interface PackText {
  readonly tr: string;
  readonly en: string;
}

export interface PackSource {
  readonly id: string;
  /** Kaynağın resmî başlığı (özgün dilinde). */
  readonly title: string;
  /** Yayın yeri: ör. "Resmî Gazete, 07.07.2023, sayı 32241". */
  readonly publishedIn: string;
  readonly url: string;
  /** Kaynaktaki kuralın yürürlük tarihi (YYYY-AA-GG). */
  readonly effectiveFrom: string;
  /** Kaynağın en son açılıp içeriğinin kontrol edildiği gün. */
  readonly checkedAt: string;
}

interface PackItemBase {
  /** Sürümler arasında aynı öğe aynı kimliği taşır (benimseme kaydı ve "bu kural yanlış mı?" bağlantısı buna bağlıdır). */
  readonly id: string;
  readonly sourceId: string;
  /** Öğenin geçerli olduğu ilk gün ve (varsa) son gün, ikisi dahil. */
  readonly validFrom: string;
  readonly validTo: string | null;
  readonly note?: PackText;
}

export interface PackAccountItem extends PackItemBase {
  readonly kind: 'account';
  readonly code: string;
  readonly name: PackText;
  /** Accrora sınıflandırması (kaynakta yok): hesap türü ve alt türü. */
  readonly type: AccountType;
  readonly subtype: string;
  readonly isContra?: boolean;
}

export interface PackTaxRateItem extends PackItemBase {
  readonly kind: 'tax_rate';
  readonly name: PackText;
  readonly taxKind: 'vat' | 'gst' | 'sales_tax' | 'other';
  /** Kesin ondalık yüzde metni (G3, A27). */
  readonly rate: string;
  /** Kısa kapsam açıklaması; tam liste kaynaktadır. */
  readonly scope: PackText;
}

export interface PackSettingItem extends PackItemBase {
  readonly kind: 'setting';
  readonly setting: 'base_currency' | 'timezone';
  readonly value: string;
  readonly name: PackText;
}

/** Yalnız bilgi (benimsenmez): ör. "bu eyalette genel satış vergisi yok" (K197). */
export interface PackInfoItem extends PackItemBase {
  readonly kind: 'info';
  readonly name: PackText;
  readonly text: PackText;
}

export type PackItem = PackAccountItem | PackTaxRateItem | PackSettingItem | PackInfoItem;

/** Pakete özgü ekran başlıkları ve uyarı (yoksa genel i18n metni kullanılır; K199). */
export interface PackLabels {
  readonly notice?: PackText;
  readonly taxRates?: PackText;
  readonly taxRatesHelp?: PackText;
  readonly accounts?: PackText;
  readonly mapping?: PackText;
  readonly noTaxAccount?: PackText;
  readonly info?: PackText;
}

/** Uyumluluk iddiası kalıpları: paket metinleri öneridir, "uyumlu/compliant" iddiası taşıyamaz (A45). */
export const COMPLIANCE_CLAIM =
  /uyumlu(dur|luk sağla)|uyumluluğu (garanti|sağla)|yasal uyumluluk sağlanır|\bcompliant\b|ensures? compliance|compliance is ensured|guarantees? (compliance|accuracy|correctness)/i;

/**
 * Hesap önerilerinin form grubu (K212): ör. ABD'de Schedule C (bireysel işletme), Form 1120 ve Schedule L (C Corp).
 * Grup kod önekiyle belirlenir (öğe değişmeden eski sürümle karşılaştırılabilir); her hesap öğesi tam olarak bir gruba girer.
 * `entityTypes`: bu formu veren şirket türleri (şirket profilindeki tür; ekran uygun grubu öne alır).
 */
export interface PackAccountGroup {
  readonly id: string;
  readonly codePrefix: string;
  readonly title: PackText;
  readonly help?: PackText;
  readonly entityTypes: readonly (typeof entityTypes)[number][];
}

export interface CountryPackVersion {
  readonly version: string;
  readonly releasedAt: string;
  /** Önceki sürüme göre değişikliklerin kısa açıklaması (yeni sürümü kabul ederken gösterilir). */
  readonly changes: readonly PackText[];
  readonly sources: readonly PackSource[];
  readonly items: readonly PackItem[];
  /** Pakete alınmayanlar: resmî kaynağı bulunamadı veya kapsam dışı (ekranda açıkça gösterilir). */
  readonly notFound: readonly { readonly item: PackText; readonly reason: PackText }[];
  /** Kapsam notları: ekranın başında gösterilir (ör. ABD: yerel oranlar kapsam dışı; K199). */
  readonly scopeNotes?: readonly PackText[];
  /** Hesap önerilerinin form grupları (yoksa tek liste). */
  readonly accountGroups?: readonly PackAccountGroup[];
}

export interface CountryPack {
  /** organization.country_pack_id deseni: ^[a-z]{2}(-[a-z0-9]{1,20})?$ */
  readonly id: string;
  /** ISO 3166-1 alpha-2; paket yalnız bu ülkedeki şirkete önerilir. */
  readonly country: string;
  readonly name: PackText;
  /** Kaynak adresinin alan adı bunlardan biriyle bitmeli (ör. ".gov.tr"); nokta ile başlar, böylece benzer ad geçmez. */
  readonly officialHostSuffixes: readonly string[];
  readonly labels?: PackLabels;
  /** Yayın sırasıyla; sonuncusu en yenisidir. */
  readonly versions: readonly CountryPackVersion[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PACK_ID = /^[a-z]{2}(-[a-z0-9]{1,20})?$/;
const VERSION = /^[0-9A-Za-z.+-]{1,40}$/;
const ITEM_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const ACCOUNT_CODE = /^[0-9A-Za-z.-]{1,20}$/;

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
const hasText = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const hasPackText = (v: PackText | undefined) => !!v && hasText(v.tr) && hasText(v.en);
const claims = (v: PackText | undefined) => !!v && (COMPLIANCE_CLAIM.test(v.tr) || COMPLIANCE_CLAIM.test(v.en));

/** "Bu kural yanlış mı?" destek referansı: paket, sürüm ve öğe kimliği (K116 deseni, `rule:`). */
export function packItemRef(packId: string, version: string, itemId: string): string {
  return `rule:${packId}.${version.toLowerCase()}.${itemId}`;
}

function officialUrl(pack: CountryPack, url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  return pack.officialHostSuffixes.some((suffix) => suffix.startsWith('.') && (host.endsWith(suffix) || `.${host}` === suffix));
}

/** Paketin bütün sürümlerini denetler; boş dizi = geçerli. `today` kontrol tarihinin gelecekte olmadığını sınar. */
export function validateCountryPack(pack: CountryPack, today: string = new Date().toISOString().slice(0, 10)): string[] {
  const errors: string[] = [];
  const err = (where: string, what: string) => errors.push(`${pack.id}${where}: ${what}`);
  if (!PACK_ID.test(pack.id)) err('', 'invalid pack id');
  if (!/^[A-Z]{2}$/.test(pack.country)) err('', 'invalid country');
  if (!hasPackText(pack.name)) err('', 'missing name');
  if (!pack.officialHostSuffixes.length || pack.officialHostSuffixes.some((s) => !/^\.[a-z0-9.-]+$/.test(s))) err('', 'invalid official host suffixes');
  if (!pack.versions.length) err('', 'no versions');
  for (const [k, l] of Object.entries(pack.labels ?? {})) {
    if (!hasPackText(l)) err('', `empty label ${k}`);
    if (claims(l)) err('', `label ${k} claims compliance`);
  }
  if (claims(pack.name)) err('', 'name claims compliance');
  const versions = new Set<string>();
  let lastRelease = '';
  for (const v of pack.versions) {
    const at = `@${v.version}`;
    if (!VERSION.test(v.version)) err(at, 'invalid version');
    if (versions.has(v.version.toLowerCase())) err(at, 'duplicate version');
    versions.add(v.version.toLowerCase());
    if (!isDate(v.releasedAt) || v.releasedAt > today) err(at, 'invalid release date');
    if (v.releasedAt < lastRelease) err(at, 'versions out of release order');
    lastRelease = v.releasedAt;
    for (const c of v.changes) if (!hasPackText(c) || claims(c)) err(at, 'empty change note or compliance claim');
    for (const n of v.notFound) if (!hasPackText(n.item) || !hasPackText(n.reason) || claims(n.item) || claims(n.reason)) err(at, 'empty not-found entry or compliance claim');
    for (const n of v.scopeNotes ?? []) if (!hasPackText(n) || claims(n)) err(at, 'empty scope note or compliance claim');
    const sources = new Map<string, PackSource>();
    for (const s of v.sources) {
      const w = `${at}/source ${s.id}`;
      if (!hasText(s.id) || sources.has(s.id)) err(w, 'missing or duplicate source id');
      sources.set(s.id, s);
      if (!hasText(s.title) || s.title.trim().length < 6) err(w, 'missing title');
      if (!hasText(s.publishedIn)) err(w, 'missing publication');
      if (!officialUrl(pack, s.url)) err(w, `not an https URL on an official host: ${s.url}`);
      if (!isDate(s.effectiveFrom)) err(w, 'missing effective date');
      if (!isDate(s.checkedAt) || s.checkedAt > today) err(w, 'missing or future checked date');
    }
    const groups = v.accountGroups ?? [];
    const groupIds = new Set<string>();
    for (const g of groups) {
      const w = `${at}/group ${g.id}`;
      if (!ITEM_ID.test(g.id) || groupIds.has(g.id)) err(w, 'missing, malformed or duplicate group id');
      groupIds.add(g.id);
      if (!ACCOUNT_CODE.test(g.codePrefix)) err(w, 'invalid group code prefix');
      if (!hasPackText(g.title) || claims(g.title) || (g.help !== undefined && (!hasPackText(g.help) || claims(g.help)))) err(w, 'empty group text or compliance claim');
      if (!g.entityTypes.length || g.entityTypes.some((e) => !(entityTypes as readonly string[]).includes(e))) err(w, 'unknown entity type in group');
    }
    const ids = new Set<string>();
    const codes = new Set<string>();
    for (const item of v.items) {
      const w = `${at}/item ${item.id}`;
      if (!ITEM_ID.test(item.id) || ids.has(item.id)) err(w, 'missing, malformed or duplicate item id');
      ids.add(item.id);
      if (!isSupportRef(packItemRef(pack.id, v.version, item.id))) err(w, 'item id does not fit the support reference');
      if (!hasText(item.sourceId) || !sources.has(item.sourceId)) err(w, 'no source');
      // Öğe, kaynağındaki kuralın yürürlüğünden önce geçerli olamaz (A43).
      else if (isDate(item.validFrom) && item.validFrom < sources.get(item.sourceId)!.effectiveFrom) err(w, 'valid before its source takes effect');
      if (claims(item.name) || claims(item.note) || (item.kind === 'tax_rate' && claims(item.scope)) || (item.kind === 'info' && claims(item.text))) {
        err(w, 'compliance claim');
      }
      if (!isDate(item.validFrom)) err(w, 'missing validFrom');
      if (item.validTo !== null && (!isDate(item.validTo) || item.validTo < item.validFrom)) err(w, 'invalid validTo');
      if (item.note !== undefined && !hasPackText(item.note)) err(w, 'empty note');
      if (item.kind === 'account') {
        if (!ACCOUNT_CODE.test(item.code) || codes.has(item.code.toLowerCase())) err(w, 'invalid or duplicate account code');
        codes.add(item.code.toLowerCase());
        if (!hasPackText(item.name)) err(w, 'missing name');
        if (!isAccountType(item.type) || !accountSubtypes[item.type].includes(item.subtype)) err(w, 'invalid account type/subtype');
        // Gruplar tanımlıysa her hesap öğesi tam olarak bir gruba girer (öneki çakışan gruplar reddedilir).
        if (groups.length && groups.filter((g) => item.code.startsWith(g.codePrefix)).length !== 1) err(w, 'account item must match exactly one group');
      } else if (item.kind === 'tax_rate') {
        if (!hasPackText(item.name) || !hasPackText(item.scope)) err(w, 'missing name or scope');
        if (!['vat', 'gst', 'sales_tax', 'other'].includes(item.taxKind)) err(w, 'invalid tax kind');
        try {
          if (parseTaxRate(item.rate) !== item.rate) err(w, 'rate is not in normal form');
        } catch {
          err(w, 'invalid rate');
        }
      } else if (item.kind === 'setting') {
        if (!['base_currency', 'timezone'].includes(item.setting) || !hasText(item.value) || !hasPackText(item.name)) err(w, 'invalid setting');
      } else if (item.kind === 'info') {
        if (!hasPackText(item.name) || !hasPackText(item.text)) err(w, 'missing name or text');
      } else {
        err(w, 'unknown item kind');
      }
    }
  }
  return errors;
}

/** Kayıttaki bütün paketler geçerli değilse hata (API açılışta çağırır: kaynaksız öğeyle çalışmaz). */
export function assertValidCountryPacks(registry: Readonly<Record<string, CountryPack>>, today?: string): void {
  const errors: string[] = [];
  for (const [key, pack] of Object.entries(registry)) {
    if (key !== pack.id) errors.push(`${key}: registry key differs from pack id`);
    errors.push(...validateCountryPack(pack, today));
  }
  if (errors.length) throw new Error(`invalid country pack: ${errors.slice(0, 5).join('; ')}`);
}

export function latestPackVersion(pack: CountryPack): CountryPackVersion {
  const v = pack.versions.at(-1);
  if (!v) throw new Error(`country pack ${pack.id} has no versions`);
  return v;
}

/** Tam olarak bu sürüm (yoksa null; en yakın sürüme düşülmez). */
export function packVersion(pack: CountryPack, version: string): CountryPackVersion | null {
  return pack.versions.find((v) => v.version === version) ?? null;
}

export function packItemValidOn(item: Pick<PackItem, 'validFrom' | 'validTo'>, date: string): boolean {
  return item.validFrom <= date && (item.validTo === null || date <= item.validTo);
}

/** İki sürüm arasındaki öğe farkı (kimliğe göre); "changed" = aynı kimlik, farklı içerik veya kaynak (kontrol tarihi hariç). */
export function diffPackVersions(from: CountryPackVersion, to: CountryPackVersion) {
  const content = (v: CountryPackVersion) => new Map(v.items.map((i) => {
    const s = v.sources.find((x) => x.id === i.sourceId);
    return [i.id, JSON.stringify({ ...i, sourceId: undefined, source: s ? { ...s, id: undefined, checkedAt: undefined } : null })];
  }));
  const a = content(from);
  const b = content(to);
  const added = [...b.keys()].filter((id) => !a.has(id)).sort();
  const removed = [...a.keys()].filter((id) => !b.has(id)).sort();
  const changed = [...b.keys()].filter((id) => a.has(id) && a.get(id) !== b.get(id)).sort();
  return { added, removed, changed };
}

/** Yayındaki paketler (anahtar = paket kimliği). Yeni paket veya sürüm yalnız kod değişikliğiyle gelir. */
export const countryPacks: Readonly<Record<string, CountryPack>> = Object.freeze({ tr: trPack, us: usPack });

/** Ülkenin paketi (yoksa null). */
export function packForCountry(country: string | null | undefined, registry: Readonly<Record<string, CountryPack>> = countryPacks): CountryPack | null {
  if (!country) return null;
  return Object.values(registry).find((p) => p.country === country) ?? null;
}
