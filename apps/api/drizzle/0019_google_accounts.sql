-- Google ile giriş (DECISIONS K87, K90). 0000–0018 değiştirilmez.
-- 1) Bir sağlayıcı hesabı (provider_id + account_id, Google'da `sub`) en çok bir kullanıcıya bağlanır: eşzamanlı iki
--    ilk girişte ikinci bağlama veritabanında düşer. Mevcut satırlar: yalnız `credential` (account_id = kullanıcı
--    kimliği, zaten tekil); yükseltmede çakışma olmaz.
-- 2) Parola dışı (sosyal) hesap satırında sağlayıcı belirteci saklanmaz: erişim, yenileme ve kimlik belirteci ile
--    süreleri boş olmak zorunda. Uygulama da yazmadan önce boşaltır (auth.ts); kısıt ikinci savunmadır.
CREATE UNIQUE INDEX "auth_account_provider_account_uq" ON "auth_account" USING btree ("provider_id", "account_id");--> statement-breakpoint
ALTER TABLE "auth_account" ADD CONSTRAINT "auth_account_no_provider_tokens" CHECK (
  "provider_id" = 'credential'
  OR ("access_token" IS NULL AND "refresh_token" IS NULL AND "id_token" IS NULL
      AND "access_token_expires_at" IS NULL AND "refresh_token_expires_at" IS NULL)
);
