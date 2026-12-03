// Kullanıcı türü seçimi (DECISIONS K147): kayıt formunda, ilk açılışta ve hesap ayarlarında aynı alan. Tür yalnız
// ekranları düzenler; hiçbir yetki vermez (not her yerde görünür).
import { t, type Locale } from '@accrora/i18n';
import { userTypes, type UserType } from '@accrora/api-client';

export function AccountTypeChoice({ locale, value, onChange, required = true }: {
  locale: Locale; value?: UserType | null; onChange?: (v: UserType) => void; required?: boolean;
}) {
  const id = 'account-type-legend';
  return (
    <fieldset className="za-account-type" role="radiogroup" aria-labelledby={id}>
      <legend id={id}>{t(locale, 'accountType.legend')}</legend>
      {userTypes.map((type) => (
        <label key={type} className="check">
          <input type="radio" name="accountType" value={type} required={required}
            {...(onChange ? { checked: value === type, onChange: () => onChange(type) } : {})} />
          {t(locale, `accountType.${type}`)}
        </label>
      ))}
      <p className="muted" data-account-type-note>{t(locale, 'accountType.noPermissions')}</p>
    </fieldset>
  );
}
