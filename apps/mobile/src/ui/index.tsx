// Paylaşılan arayüz bileşenleri. Ekranlar stil yazmak yerine bunları birleştirir.
import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, Animated, FlatList, Modal, Pressable, RefreshControl, ScrollView, Text as RNText, TextInput, View,
  useColorScheme, useWindowDimensions, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native';
import { SafeAreaView, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { dark, elevation, font, light, motion, radius, space, touchTarget, type, type Palette, type TypeVariant } from '../theme/tokens.ts';

export { space, radius };
export type IconName = ComponentProps<typeof Ionicons>['name'];

const ThemeContext = createContext<Palette>(light);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  return <ThemeContext.Provider value={scheme === 'dark' ? dark : light}>{children}</ThemeContext.Provider>;
}

export const useColors = () => useContext(ThemeContext);

type Tone = 'default' | 'muted' | 'faint' | 'accent' | 'positive' | 'negative' | 'warning' | 'inverse';

function toneColor(colors: Palette, tone: Tone) {
  return {
    default: colors.text, muted: colors.textMuted, faint: colors.textFaint, accent: colors.accent,
    positive: colors.positive, negative: colors.negative, warning: colors.warning, inverse: colors.heroText,
  }[tone];
}

export function Text({ variant = 'body', tone = 'default', tabular, align, style, ...props }: TextProps & {
  variant?: TypeVariant; tone?: Tone; tabular?: boolean; align?: TextStyle['textAlign'];
}) {
  const colors = useColors();
  return (
    <RNText
      {...props}
      maxFontSizeMultiplier={variant === 'display' ? 1.4 : 2}
      style={[type[variant] as TextStyle, { color: toneColor(colors, tone) }, tabular && { fontVariant: ['tabular-nums'] }, align && { textAlign: align }, style]}
    />
  );
}

export function Icon({ name, size = 22, tone = 'default', color }: { name: IconName; size?: number; tone?: Tone; color?: string }) {
  const colors = useColors();
  return <Ionicons name={name} size={size} color={color ?? toneColor(colors, tone)} importantForAccessibility="no" />;
}

/** Ekran kabı: güvenli alan, kaydırma, çekerek yenileme ve sabit alt eylem çubuğu. */
export function Screen({ children, scroll = true, refreshing, onRefresh, footer, edges = [], padded = true, contentStyle }: {
  children: ReactNode; scroll?: boolean; refreshing?: boolean; onRefresh?: () => void; footer?: ReactNode;
  edges?: Edge[]; padded?: boolean; contentStyle?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const content = [{ padding: padded ? space.lg : 0, gap: space.md, paddingBottom: space.xxl }, contentStyle];
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        {scroll ? (
          <ScrollView
            contentContainerStyle={content}
            keyboardShouldPersistTaps="handled"
            refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} progressBackgroundColor={colors.surface} /> : undefined}
          >
            {children}
          </ScrollView>
        ) : <View style={[{ flex: 1 }, padded && { padding: space.lg, gap: space.md }, contentStyle]}>{children}</View>}
        {footer ? (
          <View style={{ padding: space.lg, paddingBottom: space.lg + insets.bottom, gap: space.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface }}>
            {footer}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const colors = useColors();
  return (
    <View style={[{ backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' }, padded && { padding: space.lg, gap: space.sm }, style]}>
      {children}
    </View>
  );
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm, gap: space.md }}>
      <Text variant="overline" tone="faint" accessibilityRole="header" style={{ flex: 1 }}>{title}</Text>
      {action && onAction ? (
        <Pressable onPress={onAction} hitSlop={12} accessibilityRole="button">
          <Text variant="label" tone="accent">{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function Row({ title, subtitle, value, valueNote, valueTone = 'default', icon, right, onPress, divider = true, accessibilityLabel, indent = 0 }: {
  title: string; subtitle?: string; value?: string; valueNote?: string; valueTone?: Tone; icon?: IconName; right?: ReactNode;
  onPress?: () => void; divider?: boolean; accessibilityLabel?: string; indent?: number;
}) {
  const colors = useColors();
  // Büyük yazıda tutar başlığı ezip kesmesin diye altına iner.
  const stacked = useWindowDimensions().fontScale >= 1.3;
  const align = stacked ? 'left' : 'right';
  const amount = value !== undefined || valueNote ? (
    <View style={{ alignItems: stacked ? 'flex-start' : 'flex-end', maxWidth: stacked ? '100%' : '55%', gap: space.xxs }}>
      {value !== undefined ? <Text variant="bodyStrong" tone={valueTone} tabular align={align}>{value}</Text> : null}
      {valueNote ? <Text variant="caption" tone="faint" align={align}>{valueNote}</Text> : null}
    </View>
  ) : null;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      android_ripple={onPress ? { color: colors.surfaceSunken } : undefined}
      style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingHorizontal: space.lg, paddingLeft: space.lg + indent, borderBottomWidth: divider ? 1 : 0, borderBottomColor: colors.border }}
    >
      {icon ? (
        <View style={{ width: 36, height: 36, borderRadius: radius.md, backgroundColor: colors.surfaceSunken, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={18} tone="muted" />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: space.xxs }}>
        <Text variant="bodyStrong" numberOfLines={stacked ? undefined : 2}>{title}</Text>
        {subtitle ? <Text variant="caption" tone="muted" numberOfLines={stacked ? undefined : 2}>{subtitle}</Text> : null}
        {stacked ? amount : null}
      </View>
      {stacked ? null : amount}
      {right}
      {onPress && !right ? <Icon name="chevron-forward" size={16} tone="faint" /> : null}
    </Pressable>
  );
}

export type PillTone = 'neutral' | 'positive' | 'negative' | 'warning' | 'info';

export function Pill({ label, tone = 'neutral' }: { label: string; tone?: PillTone }) {
  const colors = useColors();
  const [bg, fg] = {
    neutral: [colors.surfaceSunken, colors.textMuted],
    positive: [colors.accentSoft, colors.onAccentSoft],
    negative: [colors.negativeSoft, colors.negative],
    warning: [colors.warningSoft, colors.warning],
    info: [colors.infoSoft, colors.info],
  }[tone] as [string, string];
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: space.xxs }}>
      <Text variant="caption" style={{ color: fg, fontFamily: font.semibold }}>{label}</Text>
    </View>
  );
}

export function Button({ label, onPress, kind = 'primary', icon, loading, disabled, haptic }: {
  label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'ghost' | 'danger'; icon?: IconName; loading?: boolean; disabled?: boolean; haptic?: boolean;
}) {
  const colors = useColors();
  const off = disabled || loading;
  const [bg, fg, border] = {
    primary: [colors.accent, colors.accentText, colors.accent],
    secondary: [colors.surface, colors.text, colors.borderStrong],
    ghost: ['transparent', colors.accent, 'transparent'],
    danger: [colors.negativeSoft, colors.negative, colors.negativeSoft],
  }[kind] as [string, string, string];
  return (
    <Pressable
      onPress={() => {
        if (haptic) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        onPress();
      }}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      accessibilityLabel={label}
      style={({ pressed }) => ({
        minHeight: touchTarget, borderRadius: radius.md, paddingHorizontal: space.lg, paddingVertical: space.sm, flexDirection: 'row', alignItems: 'center',
        justifyContent: 'center', gap: space.sm, backgroundColor: bg, borderWidth: 1, borderColor: border,
        opacity: off ? 0.5 : pressed ? 0.85 : 1, transform: [{ scale: pressed ? motion.pressScale : 1 }],
      })}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text variant="bodyStrong" style={{ color: fg, flexShrink: 1 }} align="center">{label}</Text>
    </Pressable>
  );
}

export function IconButton({ name, label, onPress, tone = 'default' }: { name: IconName; label: string; onPress: () => void; tone?: Tone }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={{ width: touchTarget, height: touchTarget, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} tone={tone} />
    </Pressable>
  );
}

export function TextField({ label, error, hint, style, secure, revealLabel, ...props }: TextInputProps & {
  label: string; error?: string | null; hint?: string; secure?: boolean; revealLabel?: string;
}) {
  const colors = useColors();
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="label" tone="muted">{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: focused || error ? 2 : 1, borderColor: error ? colors.negative : focused ? colors.accent : colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.surface }}>
        <TextInput
          {...props}
          secureTextEntry={secure && !revealed}
          accessibilityLabel={error ? `${label}. ${error}` : label}
          placeholderTextColor={colors.textFaint}
          onFocus={(e) => { setFocused(true); props.onFocus?.(e); }}
          onBlur={(e) => { setFocused(false); props.onBlur?.(e); }}
          style={[{ flex: 1, minHeight: touchTarget, paddingHorizontal: space.md, paddingVertical: space.sm, color: colors.text, fontFamily: font.regular, fontSize: 16 }, props.multiline && { minHeight: 96, textAlignVertical: 'top' }, style]}
        />
        {secure && revealLabel ? <IconButton name={revealed ? 'eye-off-outline' : 'eye-outline'} label={revealLabel} onPress={() => setRevealed((v) => !v)} tone="muted" /> : null}
      </View>
      {error ? <Text variant="caption" tone="negative" accessibilityLiveRegion="polite">{error}</Text> : hint ? <Text variant="caption" tone="faint">{hint}</Text> : null}
    </View>
  );
}

/** Alttan açılan sayfa. */
export function Sheet({ visible, onClose, title, closeLabel, children }: { visible: boolean; onClose: () => void; title: string; closeLabel: string; children: ReactNode }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay }}>
        <Pressable style={{ flex: 1, minHeight: 64 }} onPress={onClose} accessibilityLabel={closeLabel} />
        <View style={{ maxHeight: '85%', backgroundColor: colors.surfaceRaised, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingBottom: insets.bottom }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.xs, paddingTop: space.sm }}>
            <Text variant="heading" accessibilityRole="header" style={{ flex: 1 }}>{title}</Text>
            <IconButton name="close" label={closeLabel} onPress={onClose} />
          </View>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export interface Option { value: string; label: string; detail?: string }

/** Seçim alanı: aranabilir alt sayfa. */
export function SelectField({ label, value, options, onChange, placeholder, error, searchLabel, closeLabel, emptyLabel }: {
  label: string; value: string | null; options: Option[]; onChange: (value: string) => void; placeholder: string; error?: string | null;
  searchLabel: string; closeLabel: string; emptyLabel: string;
}) {
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = options.find((o) => o.value === value);
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? options.filter((o) => `${o.label} ${o.detail ?? ''}`.toLocaleLowerCase().includes(needle)) : options;
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="label" tone="muted">{label}</Text>
      <Pressable
        onPress={() => { setQuery(''); setOpen(true); }}
        accessibilityRole="combobox"
        accessibilityLabel={`${label}: ${selected?.label ?? placeholder}${error ? `. ${error}` : ''}`}
        style={{ minHeight: touchTarget, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderWidth: error ? 2 : 1, borderColor: error ? colors.negative : colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.surface }}
      >
        <Text tone={selected ? 'default' : 'faint'} style={{ flex: 1 }} numberOfLines={1}>{selected?.label ?? placeholder}</Text>
        <Icon name="chevron-down" size={16} tone="faint" />
      </Pressable>
      {error ? <Text variant="caption" tone="negative">{error}</Text> : null}
      <Sheet visible={open} onClose={() => setOpen(false)} title={label} closeLabel={closeLabel}>
        {options.length > 8 ? <View style={{ paddingHorizontal: space.lg, paddingBottom: space.sm }}><TextField label={searchLabel} value={query} onChangeText={setQuery} autoCorrect={false} /></View> : null}
        <FlatList
          data={shown}
          keyExtractor={(o) => o.value}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={16}
          ListEmptyComponent={<Text tone="muted" align="center" style={{ padding: space.xl }}>{emptyLabel}</Text>}
          renderItem={({ item: o }) => (
            <Row
              title={o.label}
              {...(o.detail ? { subtitle: o.detail } : {})}
              onPress={() => { onChange(o.value); setOpen(false); }}
              right={o.value === value ? <Icon name="checkmark" tone="accent" /> : <View style={{ width: 22 }} />}
            />
          )}
        />
      </Sheet>
    </View>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  const colors = useColors();
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: colors.surfaceSunken, borderRadius: radius.md, padding: space.xxs }}>
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => { if (!selected) { void Haptics.selectionAsync().catch(() => {}); onChange(o.value); } }}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            style={{ flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, paddingHorizontal: space.xs, backgroundColor: selected ? colors.surface : 'transparent', ...(selected ? elevation.card : {}) }}
          >
            <Text variant="label" tone={selected ? 'default' : 'muted'} align="center" numberOfLines={2}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SearchField({ value, onChange, label, clearLabel }: { value: string; onChange: (v: string) => void; label: string; clearLabel: string }) {
  const colors = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, minHeight: touchTarget }}>
      <Icon name="search" size={18} tone="faint" />
      <TextInput value={value} onChangeText={onChange} placeholder={label} accessibilityLabel={label} placeholderTextColor={colors.textFaint} autoCorrect={false} returnKeyType="search" style={{ flex: 1, color: colors.text, fontFamily: font.regular, fontSize: 15, paddingVertical: space.sm }} />
      {value ? <IconButton name="close-circle" label={clearLabel} onPress={() => onChange('')} tone="faint" /> : null}
    </View>
  );
}

/** Yüklenirken içerik yer tutucusu; "hareketi azalt" açıksa sabit durur. */
export function Skeleton({ lines = 4, label }: { lines?: number; label: string }) {
  const colors = useColors();
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (reduce) return;
      loop = Animated.loop(Animated.sequence([
        Animated.timing(opacity, { toValue: 0.45, duration: 600, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 600, useNativeDriver: true }),
      ]));
      loop.start();
    });
    return () => loop?.stop();
  }, [opacity]);
  return (
    <Animated.View accessible accessibilityLabel={label} accessibilityState={{ busy: true }} style={{ opacity, gap: space.md }}>
      {Array.from({ length: lines }, (_, i) => <View key={i} style={{ height: 56, borderRadius: radius.md, backgroundColor: colors.surfaceSunken }} />)}
    </Animated.View>
  );
}

export function EmptyState({ icon, title, body, action, onAction }: { icon: IconName; title: string; body?: string; action?: string; onAction?: () => void }) {
  const colors = useColors();
  return (
    <View style={{ alignItems: 'center', padding: space.xl, gap: space.sm }}>
      <View style={{ width: 56, height: 56, borderRadius: radius.lg, backgroundColor: colors.surfaceSunken, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={26} tone="muted" />
      </View>
      <Text variant="heading" align="center">{title}</Text>
      {body ? <Text tone="muted" align="center">{body}</Text> : null}
      {action && onAction ? <View style={{ marginTop: space.sm }}><Button label={action} onPress={onAction} /></View> : null}
    </View>
  );
}

export function Banner({ message, tone = 'warning', icon = 'alert-circle-outline' }: { message: string; tone?: 'warning' | 'negative' | 'positive' | 'info'; icon?: IconName }) {
  const colors = useColors();
  const [bg, fg] = {
    warning: [colors.warningSoft, colors.warning], negative: [colors.negativeSoft, colors.negative],
    positive: [colors.accentSoft, colors.onAccentSoft], info: [colors.infoSoft, colors.info],
  }[tone] as [string, string];
  return (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: bg }}>
      <Icon name={icon} size={18} color={fg} />
      <Text variant="label" style={{ color: fg, flex: 1 }}>{message}</Text>
    </View>
  );
}

/** Etiket–değer satırı (ayrıntı ekranları). */
export function Field({ label, value, tone = 'default' }: { label: string; value: string; tone?: Tone }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: space.lg }}>
      <Text variant="label" tone="muted" style={{ flexShrink: 0, maxWidth: '45%' }}>{label}</Text>
      <Text variant="body" tone={tone} tabular align="right" style={{ flex: 1 }} selectable>{value}</Text>
    </View>
  );
}
