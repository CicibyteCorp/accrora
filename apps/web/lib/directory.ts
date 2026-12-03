// Muhasebeci / mali müşavir rehberi (DECISIONS K149–K152): "Bildir" bağlantısı düzeltme türünde, directory:<kimlik>
// referanslı yeni destek talebi formunu açar (K116/K141 deseni).
import { supportNewTicketHref } from '@accrora/core';
import type { Locale } from '@accrora/i18n';

export function directoryReportHref(locale: Locale, id: string): string {
  return supportNewTicketHref(locale, { type: 'correction', ref: `directory:${id}` });
}
