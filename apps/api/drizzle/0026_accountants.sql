-- G2 muhasebeci ve mali müşavir (DECISIONS K147–K153). 0000–0025 değiştirilmez.
--
-- 1) Kullanıcı türü (K147): kendi işletmem / muhasebeci / mali müşavir. Yalnız görünüm ve gezinti içindir, HİÇBİR yetki
--    vermez: hiçbir RLS politikası ve app.member_role bu sütunu okumaz; yetki yalnız üyelik rolünden gelir.
ALTER TABLE public.auth_user ADD COLUMN account_type text;
--> statement-breakpoint
ALTER TABLE public.auth_user ADD CONSTRAINT auth_user_account_type_check
  CHECK (account_type IS NULL OR account_type IN ('business', 'accountant', 'advisor'));
--> statement-breakpoint

-- 2) Muhasebeci / mali müşavir rehberi (K149–K152): yalnız açık rızayla yayınlanır. Kullanıcı başına bir profil.
--    Silme yolu yok (DELETE yetkisi verilmez): yayından kaldırma veriyi tutar ve profili hemen gizler; profil silme
--    bir veri silme kararıdır, kurucuya soruldu.
CREATE TABLE app.directory_profile (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL UNIQUE REFERENCES public.auth_user(id) ON DELETE RESTRICT,
  kind text NOT NULL,
  display_name text NOT NULL,
  country text NOT NULL,
  city text NOT NULL,
  languages text[] NOT NULL,
  title text,
  contact_email text,
  contact_phone text,
  website text,
  published boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT directory_profile_kind_check CHECK (kind IN ('accountant', 'advisor')),
  CONSTRAINT directory_profile_name_check CHECK (length(display_name) BETWEEN 1 AND 120 AND display_name !~ '[\x01-\x1f\x7f]'),
  CONSTRAINT directory_profile_country_check CHECK (country ~ '^[A-Z]{2}$'),
  CONSTRAINT directory_profile_city_check CHECK (length(city) BETWEEN 1 AND 120 AND city !~ '[\x01-\x1f\x7f]'),
  CONSTRAINT directory_profile_languages_check CHECK (cardinality(languages) BETWEEN 1 AND 10
    AND array_to_string(languages, ',') ~ '^[a-z]{2,3}(,[a-z]{2,3})*$'),
  CONSTRAINT directory_profile_title_check CHECK (title IS NULL OR (length(title) BETWEEN 1 AND 120 AND title !~ '[\x01-\x1f\x7f]')),
  CONSTRAINT directory_profile_email_check CHECK (contact_email IS NULL OR (length(contact_email) <= 254 AND contact_email ~ '^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$')),
  CONSTRAINT directory_profile_phone_check CHECK (contact_phone IS NULL OR contact_phone ~ '^\+?[0-9 ()-]{5,30}$'),
  CONSTRAINT directory_profile_website_check CHECK (website IS NULL OR (length(website) <= 300 AND website ~ '^https?://[^\s<>"]+$')),
  CONSTRAINT directory_profile_contact_check CHECK (contact_email IS NOT NULL OR contact_phone IS NOT NULL OR website IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX directory_profile_list_idx ON app.directory_profile (published, kind, country);
--> statement-breakpoint
ALTER TABLE app.directory_profile ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.directory_profile FROM PUBLIC;
--> statement-breakpoint
-- Kimse silemez; kimlik, sahip ve oluşturma zamanı yazılamaz (yalnız tablo sahibi).
GRANT SELECT, INSERT (user_id, kind, display_name, country, city, languages, title, contact_email, contact_phone, website),
  UPDATE (kind, display_name, country, city, languages, title, contact_email, contact_phone, website, published, published_at, updated_at)
  ON app.directory_profile TO accrora_app;
--> statement-breakpoint
-- Herkes yalnız yayınlanmış profili görür; sahibi kendi profilini her zaman görür.
CREATE POLICY directory_profile_select ON app.directory_profile FOR SELECT TO accrora_app
USING (published OR user_id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY directory_profile_insert ON app.directory_profile FOR INSERT TO accrora_app
WITH CHECK (user_id = app.current_user_id() AND NOT published);
--> statement-breakpoint
CREATE POLICY directory_profile_update ON app.directory_profile FOR UPDATE TO accrora_app
USING (user_id = app.current_user_id())
WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint

-- 3) Rehberdeki "Bildir" bağlantısı (K151): destek düzeltme referansı `directory:<kimlik>` de olabilir. Yalnız CHECK
--    genişler; mevcut satırlar rule:/guide: desenine zaten uyar, hiçbir veri değişmez. Desen @accrora/core SUPPORT_REF_SQL.
ALTER TABLE app.support_ticket DROP CONSTRAINT support_ticket_ref_check;
--> statement-breakpoint
ALTER TABLE app.support_ticket ADD CONSTRAINT support_ticket_ref_check
  CHECK (ref IS NULL OR (type = 'correction' AND ref ~ '^(rule|guide|directory):[a-z0-9]([a-z0-9_.-]{0,62}[a-z0-9])?$' AND ref !~ '\.\.'));
