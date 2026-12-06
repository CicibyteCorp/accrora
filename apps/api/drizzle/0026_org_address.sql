-- Şirket adresi (DECISIONS K147): organizasyona yapılandırılmış adres sütunları (hepsi isteğe bağlı, null). Ülke mevcut
-- `country` sütunudur. Geriye uyumlu: mevcut satırlar null kalır, hiçbir veri değişmez. 0000–0025 değiştirilmez.
-- Üst kısım drizzle-kit ile üretildi; yetki elle eklendi.
ALTER TABLE "organization" ADD COLUMN "address_line1" text;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "address_line2" text;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "address_city" text;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "address_region" text;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "address_postal_code" text;--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_address_check" CHECK ((address_line1 is null or (char_length(address_line1) between 1 and 200 and address_line1 = btrim(address_line1) and address_line1 !~ '[[:cntrl:]\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]')) and (address_line2 is null or (char_length(address_line2) between 1 and 200 and address_line2 = btrim(address_line2) and address_line2 !~ '[[:cntrl:]\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]')) and (address_city is null or (char_length(address_city) between 1 and 100 and address_city = btrim(address_city) and address_city !~ '[[:cntrl:]\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]')) and (address_region is null or (char_length(address_region) between 1 and 100 and address_region = btrim(address_region) and address_region !~ '[[:cntrl:]\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]')) and (address_postal_code is null or (char_length(address_postal_code) between 1 and 20 and address_postal_code = btrim(address_postal_code) and address_postal_code !~ '[[:cntrl:]\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]')));
--> statement-breakpoint
-- Yönetici (sahip/yönetici; API organization.update) adresi değiştirebilir; satır yine RLS ile kendi kiracısında.
GRANT UPDATE (address_line1, address_line2, address_city, address_region, address_postal_code) ON public.organization TO accrora_app;
