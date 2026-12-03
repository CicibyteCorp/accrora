import type { GuideId } from './ids.ts';

/**
 * Rehber metni. Adımlarda `{{anahtar}}` ekrandaki etiketin katalog anahtarıdır (@accrora/i18n): sayfada o dilin etiketi
 * kalın yazılır, test anahtarın iki katalogda bulunduğunu ve bir ekran dosyasında kullanıldığını denetler (K142).
 */
export interface GuideSection {
  heading: string;
  steps: string[];
  note?: string;
}

export interface GuideText {
  title: string;
  summary: string;
  sections: GuideSection[];
}

export type GuideContent = Record<GuideId, GuideText>;
