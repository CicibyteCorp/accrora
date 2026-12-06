import { Pressable, View } from 'react-native';
import { radius, space, Text, useColors, type PillTone } from '../../ui/index.tsx';

export const entryTone: Record<string, PillTone> = { draft: 'neutral', pending_approval: 'warning', approved: 'info', posted: 'positive' };

/** Sarmalanan seçim çipleri (süzgeçler). */
export function Chips<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1, borderColor: selected ? colors.accent : colors.border, backgroundColor: selected ? colors.accentSoft : colors.surface }}
          >
            <Text variant="label" style={{ color: selected ? colors.onAccentSoft : colors.textMuted }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
