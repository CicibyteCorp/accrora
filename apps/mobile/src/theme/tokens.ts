// Accrora mobil tasarım belirteçleri: web'in Zümrüt kimliği (lacivert mürekkep + zümrüt) üzerine.
// Ekranlar renk/boşluk/yazı değerini yalnız buradan alır.

export interface Palette {
  bg: string;
  surface: string;
  surfaceRaised: string;
  surfaceSunken: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  onAccentSoft: string;
  positive: string;
  negative: string;
  negativeSoft: string;
  warning: string;
  warningSoft: string;
  info: string;
  infoSoft: string;
  hero: string;
  heroText: string;
  heroMuted: string;
  overlay: string;
}

export const light: Palette = {
  bg: '#F4F6F8',
  surface: '#FFFFFF',
  surfaceRaised: '#FFFFFF',
  surfaceSunken: '#EDF0F4',
  border: '#E3E8EF',
  borderStrong: '#8791A1',
  text: '#0D1B2A',
  textMuted: '#4A5A70',
  textFaint: '#66758A',
  accent: '#047857',
  accentText: '#FFFFFF',
  accentSoft: '#E1F5EC',
  onAccentSoft: '#05603F',
  positive: '#047857',
  negative: '#B42318',
  negativeSoft: '#FDECEA',
  warning: '#92400E',
  warningSoft: '#FEF3C7',
  info: '#1E40AF',
  infoSoft: '#E0EBFD',
  hero: '#0B1F2E',
  heroText: '#FFFFFF',
  heroMuted: '#A9C4C0',
  overlay: 'rgba(7, 14, 24, 0.5)',
};

export const dark: Palette = {
  bg: '#0B1017',
  surface: '#131A23',
  surfaceRaised: '#1A222D',
  surfaceSunken: '#0F151D',
  border: '#232E3B',
  borderStrong: '#5A6A80',
  text: '#EEF2F6',
  textMuted: '#A8B4C3',
  textFaint: '#8795A8',
  accent: '#34D399',
  accentText: '#042A1D',
  accentSoft: '#0F3328',
  onAccentSoft: '#8EE8C4',
  positive: '#4ADE9F',
  negative: '#FF8A80',
  negativeSoft: '#3A1B1B',
  warning: '#FCD34D',
  warningSoft: '#362A0E',
  info: '#9DBBFF',
  infoSoft: '#17243F',
  hero: '#10262F',
  heroText: '#FFFFFF',
  heroMuted: '#9FBDB8',
  overlay: 'rgba(0, 0, 0, 0.6)',
};

export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 } as const;
/** En küçük dokunma hedefi (Android erişilebilirlik). */
export const touchTarget = 48;

export const font = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export const type = {
  display: { fontFamily: font.bold, fontSize: 32, lineHeight: 40, letterSpacing: -0.6 },
  title: { fontFamily: font.bold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 },
  heading: { fontFamily: font.semibold, fontSize: 17, lineHeight: 24, letterSpacing: -0.1 },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontFamily: font.semibold, fontSize: 15, lineHeight: 22 },
  label: { fontFamily: font.medium, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: font.regular, fontSize: 12, lineHeight: 16 },
  // Büyük harfe çevrilmez: Android cihaz diline göre çevirir ve Türkçe "i" noktasız "I" olur.
  overline: { fontFamily: font.semibold, fontSize: 13, lineHeight: 18, letterSpacing: 0.2 },
} as const;
export type TypeVariant = keyof typeof type;

export const elevation = {
  none: {},
  card: { elevation: 1, shadowColor: '#0D1B2A', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
  floating: { elevation: 6, shadowColor: '#0D1B2A', shadowOpacity: 0.18, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } },
} as const;

/** Hareket yalnız durum değişimini anlatır; sistem "hareketi azalt" derse süre sıfırlanır. */
export const motion = { fast: 120, base: 200, slow: 320, pressScale: 0.98 } as const;
