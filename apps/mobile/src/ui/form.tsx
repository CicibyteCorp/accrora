// Form alanları: tarih ve tutar. Sunucu her kuralı ayrıca uygular.
import { View } from 'react-native';
import { useI18n } from '../i18n/index.tsx';
import { addDays } from '../lib/dates.ts';
import { normalizeAmount } from '../lib/amounts.ts';
import { date as formatDate, money } from '../lib/format.ts';
import { Button, space, TextField } from './index.tsx';

export function DateField({ label, value, onChange, today, error }: { label: string; value: string; onChange: (v: string) => void; today: string; error?: string | null }) {
  const { t, lang } = useI18n();
  const shown = formatDate(value, lang);
  return (
    <View style={{ gap: space.xs }}>
      <TextField label={label} value={value} onChangeText={onChange} keyboardType="numbers-and-punctuation" placeholder={t('m.common.dateHint')} maxLength={10} error={error ?? null} hint={shown === value ? t('m.common.dateHint') : shown} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button kind="ghost" label={t('m.common.today')} onPress={() => onChange(today)} />
        <Button kind="ghost" label={t('m.common.yesterday')} onPress={() => onChange(addDays(today, -1))} />
      </View>
    </View>
  );
}

export function AmountField({ label, value, onChange, currency, error }: { label: string; value: string; onChange: (v: string) => void; currency: string; error?: string | null }) {
  const { lang } = useI18n();
  const normalized = normalizeAmount(value, currency);
  return (
    <TextField label={`${label} (${currency})`} value={value} onChangeText={onChange} keyboardType="decimal-pad" error={error ?? null} {...(normalized ? { hint: money(normalized, currency, lang) } : {})} />
  );
}
