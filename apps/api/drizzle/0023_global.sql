-- G1 küresel temel (K125–K133). Üst kısım drizzle-kit ile üretildi: organizasyona ülke (ISO 3166-1 alpha-2) ve
-- ülke paketi kancası sütunları (null), ana para birimi kısıtı ISO 4217 etkin listesine genişletildi. Elle eklenenler
-- aşağıda: para birimi tablosu, saat dilimi ve ana para birimi kilidi tetikleyicileri, yetkiler, kurulum işlevi.
-- Geriye uyumlu: mevcut organizasyonlar para birimini, dilini ve saat dilimini korur; yeni sütunlar null kalır.
ALTER TABLE "organization" DROP CONSTRAINT "organization_base_currency_supported_check";--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "country_pack_id" text;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "country_pack_version" text;--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_country_supported_check" CHECK (country is null or country in ('AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ', 'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM', 'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW', 'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW'));--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_country_pack_check" CHECK (("organization"."country_pack_id" is null) = ("organization"."country_pack_version" is null) and ("organization"."country_pack_id" is null or "organization"."country_pack_id" ~ '^[a-z]{2}(-[a-z0-9]{1,20})?$') and ("organization"."country_pack_version" is null or "organization"."country_pack_version" ~ '^[0-9A-Za-z.+-]{1,40}$'));--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_base_currency_supported_check" CHECK (base_currency in ('AED', 'AFN', 'ALL', 'AMD', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN', 'BAM', 'BBD', 'BDT', 'BHD', 'BIF', 'BMD', 'BND', 'BOB', 'BOV', 'BRL', 'BSD', 'BTN', 'BWP', 'BYN', 'BZD', 'CAD', 'CDF', 'CHE', 'CHF', 'CHW', 'CLF', 'CLP', 'CNY', 'COP', 'COU', 'CRC', 'CUP', 'CVE', 'CZK', 'DJF', 'DKK', 'DOP', 'DZD', 'EGP', 'ERN', 'ETB', 'EUR', 'FJD', 'FKP', 'GBP', 'GEL', 'GHS', 'GIP', 'GMD', 'GNF', 'GTQ', 'GYD', 'HKD', 'HNL', 'HTG', 'HUF', 'IDR', 'ILS', 'INR', 'IQD', 'IRR', 'ISK', 'JMD', 'JOD', 'JPY', 'KES', 'KGS', 'KHR', 'KMF', 'KPW', 'KRW', 'KWD', 'KYD', 'KZT', 'LAK', 'LBP', 'LKR', 'LRD', 'LSL', 'LYD', 'MAD', 'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU', 'MUR', 'MVR', 'MWK', 'MXN', 'MXV', 'MYR', 'MZN', 'NAD', 'NGN', 'NIO', 'NOK', 'NPR', 'NZD', 'OMR', 'PAB', 'PEN', 'PGK', 'PHP', 'PKR', 'PLN', 'PYG', 'QAR', 'RON', 'RSD', 'RUB', 'RWF', 'SAR', 'SBD', 'SCR', 'SDG', 'SEK', 'SGD', 'SHP', 'SLE', 'SOS', 'SRD', 'SSP', 'STN', 'SVC', 'SYP', 'SZL', 'THB', 'TJS', 'TMT', 'TND', 'TOP', 'TRY', 'TTD', 'TWD', 'TZS', 'UAH', 'UGX', 'USD', 'USN', 'UYI', 'UYU', 'UYW', 'UZS', 'VED', 'VES', 'VND', 'VUV', 'WST', 'XAF', 'XCD', 'XCG', 'XOF', 'XPF', 'YER', 'ZAR', 'ZMW', 'ZWG'));
--> statement-breakpoint

-- ============================================================== para birimleri (A2, K125)
-- packages/core/src/currencies.ts ile aynı liste ve basamaklar; testler iki listeyi karşılaştırır (kayma).
INSERT INTO public.currency (code, minor_units) VALUES
  ('AED', 2), ('AFN', 2), ('ALL', 2), ('AMD', 2), ('AOA', 2), ('ARS', 2), ('AUD', 2), ('AWG', 2), ('AZN', 2),
  ('BAM', 2), ('BBD', 2), ('BDT', 2), ('BHD', 3), ('BIF', 0), ('BMD', 2), ('BND', 2), ('BOB', 2), ('BOV', 2),
  ('BRL', 2), ('BSD', 2), ('BTN', 2), ('BWP', 2), ('BYN', 2), ('BZD', 2), ('CAD', 2), ('CDF', 2), ('CHE', 2),
  ('CHF', 2), ('CHW', 2), ('CLF', 4), ('CLP', 0), ('CNY', 2), ('COP', 2), ('COU', 2), ('CRC', 2), ('CUP', 2),
  ('CVE', 2), ('CZK', 2), ('DJF', 0), ('DKK', 2), ('DOP', 2), ('DZD', 2), ('EGP', 2), ('ERN', 2), ('ETB', 2),
  ('EUR', 2), ('FJD', 2), ('FKP', 2), ('GBP', 2), ('GEL', 2), ('GHS', 2), ('GIP', 2), ('GMD', 2), ('GNF', 0),
  ('GTQ', 2), ('GYD', 2), ('HKD', 2), ('HNL', 2), ('HTG', 2), ('HUF', 2), ('IDR', 2), ('ILS', 2), ('INR', 2),
  ('IQD', 3), ('IRR', 2), ('ISK', 0), ('JMD', 2), ('JOD', 3), ('JPY', 0), ('KES', 2), ('KGS', 2), ('KHR', 2),
  ('KMF', 0), ('KPW', 2), ('KRW', 0), ('KWD', 3), ('KYD', 2), ('KZT', 2), ('LAK', 2), ('LBP', 2), ('LKR', 2),
  ('LRD', 2), ('LSL', 2), ('LYD', 3), ('MAD', 2), ('MDL', 2), ('MGA', 2), ('MKD', 2), ('MMK', 2), ('MNT', 2),
  ('MOP', 2), ('MRU', 2), ('MUR', 2), ('MVR', 2), ('MWK', 2), ('MXN', 2), ('MXV', 2), ('MYR', 2), ('MZN', 2),
  ('NAD', 2), ('NGN', 2), ('NIO', 2), ('NOK', 2), ('NPR', 2), ('NZD', 2), ('OMR', 3), ('PAB', 2), ('PEN', 2),
  ('PGK', 2), ('PHP', 2), ('PKR', 2), ('PLN', 2), ('PYG', 0), ('QAR', 2), ('RON', 2), ('RSD', 2), ('RUB', 2),
  ('RWF', 0), ('SAR', 2), ('SBD', 2), ('SCR', 2), ('SDG', 2), ('SEK', 2), ('SGD', 2), ('SHP', 2), ('SLE', 2),
  ('SOS', 2), ('SRD', 2), ('SSP', 2), ('STN', 2), ('SVC', 2), ('SYP', 2), ('SZL', 2), ('THB', 2), ('TJS', 2),
  ('TMT', 2), ('TND', 3), ('TOP', 2), ('TRY', 2), ('TTD', 2), ('TWD', 2), ('TZS', 2), ('UAH', 2), ('UGX', 0),
  ('USD', 2), ('USN', 2), ('UYI', 0), ('UYU', 2), ('UYW', 4), ('UZS', 2), ('VED', 2), ('VES', 2), ('VND', 0),
  ('VUV', 0), ('WST', 2), ('XAF', 0), ('XCD', 2), ('XCG', 2), ('XOF', 0), ('XPF', 0), ('YER', 2), ('ZAR', 2),
  ('ZMW', 2), ('ZWG', 2)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint

-- ============================================================== saat dilimi (K128)
-- API çalışma ortamının tz veritabanıyla doğrular; veritabanı kendi listesiyle ikinci kez. Yalnız yazılan değer
-- denetlenir: mevcut satırlar dokunulmadan kalır.
CREATE FUNCTION app.organization_timezone_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = NEW.timezone) THEN
    RAISE EXCEPTION 'invalid_timezone' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER organization_timezone_check BEFORE INSERT OR UPDATE OF timezone ON public.organization
FOR EACH ROW EXECUTE FUNCTION app.organization_timezone_check();
--> statement-breakpoint

-- ============================================================== ana para birimi kilidi (K6, K131)
-- Kayıt (taslak dahil) veya belge (gider/gelir belgesi, fatura, ödeme) varsa ana para birimi değişmez. Bu tablolardaki
-- (kiracı, para birimi) yabancı anahtarları zaten engeller; tetikleyici açık hata verir ve belgeleri de sayar.
-- Eşzamanlılık: ana para birimi anahtar sütunudur, güncelleme satırı FOR UPDATE kilitler; yeni kayıt ekleyenin
-- yabancı anahtar denetimi KEY SHARE ister, ikisi sıraya girer ve sonra gelen önceki değişikliği görür.
CREATE FUNCTION app.base_currency_in_use(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.journal_entry WHERE tenant_id = p_tenant)
      OR EXISTS (SELECT 1 FROM public.ledger_document WHERE tenant_id = p_tenant)
      OR EXISTS (SELECT 1 FROM public.invoice WHERE tenant_id = p_tenant)
      OR EXISTS (SELECT 1 FROM public.payment WHERE tenant_id = p_tenant)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.base_currency_in_use(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.base_currency_in_use(uuid) TO accrora_app;
--> statement-breakpoint
-- Tetikleyici tablo sahibi yetkisiyle sorar (RLS'den bağımsız): uygulama rolü görmediği satırla kilidi aşamaz.
CREATE FUNCTION app.organization_base_currency_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.base_currency IS DISTINCT FROM OLD.base_currency AND (
       EXISTS (SELECT 1 FROM public.journal_entry WHERE tenant_id = OLD.id)
    OR EXISTS (SELECT 1 FROM public.ledger_document WHERE tenant_id = OLD.id)
    OR EXISTS (SELECT 1 FROM public.invoice WHERE tenant_id = OLD.id)
    OR EXISTS (SELECT 1 FROM public.payment WHERE tenant_id = OLD.id)) THEN
    RAISE EXCEPTION 'base_currency_locked' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER organization_base_currency_lock BEFORE UPDATE OF base_currency ON public.organization
FOR EACH ROW EXECUTE FUNCTION app.organization_base_currency_lock();
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.organization_base_currency_lock() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.organization_timezone_check() FROM PUBLIC;
--> statement-breakpoint

-- ============================================================== yetkiler
-- Yönetici ülkeyi ve (kilit yoksa) ana para birimini değiştirebilir; ülke paketi sütunları uygulamaya kapalı.
GRANT UPDATE (country, base_currency) ON public.organization TO accrora_app;
--> statement-breakpoint

-- ============================================================== kurulum işlevi (ülke ile)
CREATE FUNCTION app.create_organization(
  p_display_name text, p_legal_name text, p_base_currency text, p_locale text, p_timezone text, p_country text
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_user text := app.current_user_id();
  v_billing uuid;
  v_org uuid;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.auth_user u WHERE u.id = v_user AND u.email_verified) THEN
    RAISE EXCEPTION 'email_not_verified' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names z WHERE z.name = p_timezone) THEN
    RAISE EXCEPTION 'invalid_timezone' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.auth_user u SET updated_at = now() WHERE u.id = v_user;
  SELECT b.id INTO v_billing FROM public.billing_account b
   WHERE b.owner_user_id = v_user ORDER BY b.created_at, b.id LIMIT 1;
  IF v_billing IS NULL THEN
    INSERT INTO public.billing_account (name, owner_user_id)
    VALUES (p_display_name, v_user)
    RETURNING id INTO v_billing;
  END IF;

  INSERT INTO public.organization
    (billing_account_id, display_name, legal_name, base_currency, locale, timezone, country, created_by)
  VALUES (v_billing, p_display_name, p_legal_name, p_base_currency, p_locale, p_timezone, p_country, v_user)
  RETURNING id INTO v_org;

  INSERT INTO public.membership (tenant_id, user_id, role) VALUES (v_org, v_user, 'owner');
  RETURN v_org;
END
$$;
--> statement-breakpoint
-- Eski beş bağımsız değişkenli işlev (yükseltme sırasında çalışan eski API) ülkesiz kurar.
CREATE OR REPLACE FUNCTION app.create_organization(
  p_display_name text, p_legal_name text, p_base_currency text, p_locale text, p_timezone text
) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app.create_organization(p_display_name, p_legal_name, p_base_currency, p_locale, p_timezone, NULL::text) $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.create_organization(text, text, text, text, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.create_organization(text, text, text, text, text, text) TO accrora_app;
