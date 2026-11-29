// Denetim kaydında işlem adı (K107): `audit.action.<kod>` çevirisi; bilinmeyen kod ham haliyle gösterilir.
import { catalogs, type Locale, type MessageKey } from '@accrora/i18n';

export function auditActionLabel(locale: Locale, code: string): string {
  const key = `audit.action.${code}`;
  const catalog = catalogs[locale] as Readonly<Record<string, string>>;
  return Object.hasOwn(catalog, key) ? catalog[key as MessageKey]! : code;
}
