import { defineConfig } from 'drizzle-kit';

// Yalnız SQL üretmek için: `pnpm --filter @accrora/api db:generate`. Migrasyonlar uygulama
// tarafından src/db/migrate.ts ile tablo sahibi rolle uygulanır (drizzle-kit migrate kullanılmaz).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  strict: true,
});
