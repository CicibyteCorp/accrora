-- Rehberlerin "Bu rehber yanlış/eksik mi? Bildir" bağlantısı (DECISIONS K141): destek talebinin düzeltme referansı
-- `rule:<kimlik>` yanında `guide:<kimlik>` de olabilir. 0000–0024 değiştirilmez; yalnız CHECK genişler (mevcut satırlar
-- zaten `rule:` desenine uyar, hiçbir veri değişmez). Desen `@accrora/core` SUPPORT_REF_SQL ile aynıdır.
ALTER TABLE app.support_ticket DROP CONSTRAINT support_ticket_ref_check;
--> statement-breakpoint
ALTER TABLE app.support_ticket ADD CONSTRAINT support_ticket_ref_check
  CHECK (ref IS NULL OR (type = 'correction' AND ref ~ '^(rule|guide):[a-z0-9]([a-z0-9_.-]{0,62}[a-z0-9])?$' AND ref !~ '\.\.'));
