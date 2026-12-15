// Ülke paketi (K187–K193, A38–A41; ABD paketi K195–K200, A43–A45). Paket içeriği kodda (@accrora/core country-packs); şirket önce paketin bir sürümünü
// açıkça kabul eder (app.set_country_pack: yalnız en yeni sürüm, iyimser denetim), sonra istediği öğeyi benimser.
// Benimseme şirketin kendi kaydını oluşturur (hesap, vergi oranı) ve mevcut hiçbir kaydı değiştirmez: aynı kodlu hesap
// atlanır, vergi oranı her zaman yeni bir orandır. Paket yeni sürüme kendiliğinden geçmez; okuma kabul edilmiş sürümü
// gösterir, yeni sürüm yalnız "güncelleme" olarak (değişiklik listesiyle) önerilir.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import {
  diffPackVersions,
  latestPackVersion,
  packForCountry,
  packItemRef,
  packVersion,
  type CountryPack,
  type CountryPackVersion,
  type PackItem,
} from '@accrora/core';
import { AcceptCountryPackBody, AdoptCountryPackBody, type Role } from '@accrora/api-client/contract';
import { isLocale } from '@accrora/i18n';
import { audit } from '../audit.ts';
import type { Tx } from '../db/client.ts';
import { account, companyProfile, countryPackAdoption, taxRate, taxRateVersion } from '../db/schema.ts';
import { HttpError, parse } from '../http.ts';
import type { Permission } from '../permissions.ts';

type InTenant = <T>(
  request: FastifyRequest,
  permission: Permission,
  fn: (tx: Tx, ctx: { userId: string; tenantId: string; role: Role }) => Promise<T>,
) => Promise<T>;

interface OrgRow {
  country: string | null;
  pack_id: string | null;
  pack_version: string | null;
  base_currency: string;
  locale: string;
}

const today = () => new Date().toISOString().slice(0, 10);
const expired = (item: PackItem, date: string) => item.validTo !== null && item.validTo < date;

export function registerCountryPack(app: FastifyInstance, options: {
  inTenant: InTenant;
  meta: (request: FastifyRequest) => { ipAddress: string; userAgent: string | null };
  packs: Readonly<Record<string, CountryPack>>;
}) {
  const { inTenant, meta, packs } = options;
  const base = '/v1/organizations/:id/country-pack';

  async function orgRow(tx: Tx, tenantId: string, lock: '' | 'share' = ''): Promise<OrgRow> {
    const q = lock === 'share'
      ? sql`select country, country_pack_id as pack_id, country_pack_version as pack_version, base_currency, locale from organization where id = ${tenantId} for share`
      : sql`select country, country_pack_id as pack_id, country_pack_version as pack_version, base_currency, locale from organization where id = ${tenantId}`;
    const [row] = (await tx.execute<OrgRow & Record<string, unknown>>(q)).rows;
    if (!row) throw new HttpError(404, 'not_found', 'not found');
    return row;
  }

  function packOr400(packId: string): CountryPack {
    const pack = Object.hasOwn(packs, packId) ? packs[packId] : undefined;
    if (!pack) throw new HttpError(400, 'unknown_country_pack', 'unknown country pack');
    return pack;
  }

  async function state(tx: Tx, tenantId: string) {
    const org = await orgRow(tx, tenantId);
    // Şirket türü (S1 profili): ekran bu türün form grubunu öne alır (K212). Profil yoksa null.
    const [profile] = await tx.select({ entityType: companyProfile.entityType }).from(companyProfile).where(eq(companyProfile.tenantId, tenantId));
    const entityType = profile?.entityType ?? null;
    const available = packForCountry(org.country, packs);
    const current = org.pack_id && org.pack_version ? { packId: org.pack_id, version: org.pack_version } : null;
    const pack = current ? (Object.hasOwn(packs, current.packId) ? packs[current.packId]! : null) : available;
    const summary = available ? { packId: available.id, country: available.country, name: available.name, latestVersion: latestPackVersion(available).version } : null;
    // Kabul edilmiş sürüm tam olarak gösterilir (en yakın veya en yeni sürüme düşülmez); kabul yoksa en yeni sürüm önizlemedir.
    const shown: CountryPackVersion | null = pack ? (current ? packVersion(pack, current.version) : latestPackVersion(pack)) : null;
    if (!pack || !shown) {
      return {
        country: org.country, available: summary, current, version: current?.version ?? '', releasedAt: null, preview: !current, update: null,
        labels: {}, scopeNotes: [], sources: [], items: [], notFound: [], accountGroups: [], entityType,
      };
    }
    const latest = latestPackVersion(pack);
    const update = current && latest.version !== shown.version
      ? { version: latest.version, releasedAt: latest.releasedAt, changes: [...latest.changes], diff: diffPackVersions(shown, latest) }
      : null;
    const adoptions = new Map((await tx.select().from(countryPackAdoption)
      .where(and(eq(countryPackAdoption.tenantId, tenantId), eq(countryPackAdoption.packId, pack.id)))).map((a) => [a.itemId, a]));
    const codes = new Map((await tx.select({ id: account.id, code: account.code }).from(account).where(eq(account.tenantId, tenantId)))
      .map((a) => [a.code.toLowerCase(), a.id]));
    const date = today();
    const items = shown.items.map((item) => {
      const adopted = adoptions.get(item.id);
      const common = { ref: packItemRef(pack.id, shown.version, item.id), targetId: adopted?.targetId ?? null, adoptedVersion: adopted?.packVersion ?? null };
      if (item.kind === 'info') return { ...item, ...common, status: 'info' as const };
      if (item.kind === 'setting') {
        const currentValue = item.setting === 'base_currency' ? org.base_currency : null;
        return { ...item, ...common, status: 'info' as const, current: currentValue };
      }
      const status = adopted ? 'adopted' as const
        : expired(item, date) ? 'expired' as const
          : item.kind === 'account' && codes.has(item.code.toLowerCase()) ? 'exists' as const
            : 'available' as const;
      return { ...item, ...common, status };
    });
    return {
      country: org.country, available: summary, current, version: shown.version, releasedAt: shown.releasedAt, preview: !current, update,
      labels: { ...pack.labels }, scopeNotes: [...shown.scopeNotes ?? []],
      sources: [...shown.sources], items, notFound: [...shown.notFound],
      accountGroups: (shown.accountGroups ?? []).map((g) => ({ ...g, entityTypes: [...g.entityTypes] })), entityType,
    };
  }

  app.get(base, async (request) => inTenant(request, 'ledger.read', (tx, ctx) => state(tx, ctx.tenantId)));

  // ---------------------------------------------------------------- sürümü kabul (K188, K190)
  app.post(base, async (request) =>
    inTenant(request, 'ledger.settings', async (tx, ctx) => {
      const body = parse(AcceptCountryPackBody, request.body);
      const pack = packOr400(body.packId);
      const org = await orgRow(tx, ctx.tenantId);
      if (org.country !== pack.country) {
        throw new HttpError(409, 'country_pack_country_mismatch', 'this country pack is for another country than the organization');
      }
      // Yalnız en yeni sürüm kabul edilir: eski sürüme geçiş veya sürüm atlama istemcinin elinde değildir.
      if (body.version !== latestPackVersion(pack).version) {
        throw new HttpError(409, 'country_pack_not_latest', 'only the latest version of a country pack can be accepted');
      }
      const r = await tx.execute<{ changed: boolean }>(
        sql`select app.set_country_pack(${ctx.tenantId}::uuid, ${pack.id}, ${body.version}, ${body.expectedVersion}) as changed`);
      if (r.rows[0]?.changed) {
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'country_pack.accepted', targetType: 'organization', targetId: ctx.tenantId,
          metadata: { packId: pack.id, from: org.pack_version, to: body.version }, ...meta(request),
        });
      }
      return state(tx, ctx.tenantId);
    }));

  // ---------------------------------------------------------------- öğeleri benimse (K189)
  app.post(`${base}/adopt`, async (request) =>
    inTenant(request, 'ledger.settings', async (tx, ctx) => {
      const body = parse(AdoptCountryPackBody, request.body);
      const pack = packOr400(body.packId);
      // Organizasyon satırı paylaşımlı kilitlenir: eşzamanlı sürüm kabulü bu işlem bitene kadar bekler (veritabanı da denetler).
      const org = await orgRow(tx, ctx.tenantId, 'share');
      if (!org.pack_id) throw new HttpError(409, 'country_pack_not_active', 'accept the country pack first');
      if (org.pack_id !== pack.id || org.pack_version !== body.version) {
        throw new HttpError(409, 'country_pack_version_mismatch', 'the country pack version you used is not the version this company accepted');
      }
      const version = packVersion(pack, body.version);
      if (!version) throw new HttpError(409, 'country_pack_version_mismatch', 'this country pack version is no longer available');
      const lang = isLocale(org.locale) ? org.locale : 'en';

      // Önce bütün istek doğrulanır (hep ya da hiç), sonra yazılır.
      const requested = [...new Map(body.items.map((x) => [x.id, x])).values()];
      const plan = requested.map((x) => {
        const item = version.items.find((i) => i.id === x.id);
        if (!item) throw new HttpError(400, 'unknown_pack_item', `unknown pack item ${x.id}`);
        if (item.kind === 'setting') throw new HttpError(400, 'pack_item_not_adoptable', 'settings are suggestions; change them in the organization settings');
        // Bilgi öğesi (ör. satış vergisi olmayan eyalet) kayıt oluşturmaz (K197).
        if (item.kind === 'info') throw new HttpError(400, 'pack_item_not_adoptable', 'information items cannot be adopted');
        return { item, accountId: x.accountId };
      });
      for (const { item, accountId } of plan) {
        if (item.kind !== 'tax_rate') continue;
        const [a] = accountId ? await tx.select().from(account).where(and(eq(account.tenantId, ctx.tenantId), eq(account.id, accountId))) : [];
        const ok = a && a.status === 'active' && ((a.type === 'liability' && ['tax_payable', 'accrued', 'other_liability'].includes(a.subtype))
          || (a.type === 'asset' && ['other_asset', 'prepayment'].includes(a.subtype)));
        if (!ok) throw new HttpError(400, 'invalid_tax_account', 'choose an active tax liability or tax asset account for the rate');
      }

      const adoptedBefore = new Set((await tx.select({ itemId: countryPackAdoption.itemId }).from(countryPackAdoption)
        .where(and(eq(countryPackAdoption.tenantId, ctx.tenantId), eq(countryPackAdoption.packId, pack.id)))).map((a) => a.itemId));
      const codes = new Set((await tx.select({ code: account.code }).from(account).where(eq(account.tenantId, ctx.tenantId))).map((a) => a.code.toLowerCase()));
      const date = today();
      const adopted: { id: string; targetId: string }[] = [];
      const skipped: { id: string; reason: 'account_code_exists' | 'already_adopted' | 'expired' }[] = [];
      for (const { item, accountId } of plan) {
        if (adoptedBefore.has(item.id)) { skipped.push({ id: item.id, reason: 'already_adopted' }); continue; }
        if (expired(item, date)) { skipped.push({ id: item.id, reason: 'expired' }); continue; }
        const source = version.sources.find((s) => s.id === item.sourceId);
        // Kaynaksız öğe benimsenmez (A38; açılış doğrulamasına ek olarak burada da).
        if (!source) throw new HttpError(409, 'country_pack_item_unsourced', 'this pack item has no source and cannot be adopted');
        let targetId: string;
        if (item.kind === 'account') {
          // Aynı kodlu hesap şirketindir: dokunulmaz, öğe atlanır.
          if (codes.has(item.code.toLowerCase())) { skipped.push({ id: item.id, reason: 'account_code_exists' }); continue; }
          const [row] = await tx.insert(account).values({
            tenantId: ctx.tenantId, code: item.code, name: item.name[lang], type: item.type, subtype: item.subtype,
            isContra: item.isContra ?? false, templateKey: `${pack.id}:${version.version}`,
          }).returning();
          targetId = row!.id;
          codes.add(item.code.toLowerCase());
          await audit(tx, { tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'account.created', targetType: 'account', targetId, metadata: { code: item.code, countryPackItem: item.id }, ...meta(request) });
        } else if (item.kind === 'tax_rate') {
          // Her zaman yeni oran: şirketin mevcut oranlarına sürüm eklenmez, hiçbiri değişmez.
          const [rate] = await tx.insert(taxRate).values({ tenantId: ctx.tenantId, name: item.name[lang], kind: item.taxKind }).returning();
          targetId = rate!.id;
          await tx.insert(taxRateVersion).values({ tenantId: ctx.tenantId, taxRateId: targetId, rate: item.rate, accountId: accountId!, effectiveFrom: item.validFrom });
          await audit(tx, {
            tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'tax_rate.created', targetType: 'tax_rate', targetId,
            metadata: { name: item.name[lang], kind: item.taxKind, rate: item.rate, accountId, effectiveFrom: item.validFrom, countryPackItem: item.id }, ...meta(request),
          });
        } else {
          continue;
        }
        await tx.insert(countryPackAdoption).values({
          tenantId: ctx.tenantId, packId: pack.id, packVersion: version.version, itemId: item.id, itemKind: item.kind, targetId, sourceUrl: source.url,
        });
        await audit(tx, {
          tenantId: ctx.tenantId, actorUserId: ctx.userId, action: 'country_pack.item_adopted', targetType: 'organization', targetId: ctx.tenantId,
          metadata: { packId: pack.id, version: version.version, itemId: item.id, kind: item.kind, targetId, sourceUrl: source.url }, ...meta(request),
        });
        adopted.push({ id: item.id, targetId });
      }
      return { adopted, skipped };
    }));
}
