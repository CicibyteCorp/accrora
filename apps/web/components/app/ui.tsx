// Uygulama ekranlarının ortak parçaları (K99–K103): durum etiketi, özet kartları, boş durum, kaydırılabilir tablo kabı
// ve sayfa başlığı. Satır içi stil yok; görünüm app/app.css'te (.za altında).
import type { ReactNode } from 'react';
import { t, type Locale } from '@accrora/i18n';
import type { Card } from '../../lib/app/cards.ts';
import { formatAmount } from '../../lib/app/format.ts';
import { statusLabelKey, statusTone, type StatusKind } from '../../lib/app/status.ts';
import { AppIcon, type AppIconName } from './icons.tsx';

/** Gerçek API durumunun renkli etiketi; metin mevcut çeviri anahtarından, `data-status` ham durum. */
export function StatusBadge({ locale, kind, status }: { locale: Locale; kind: StatusKind; status: string }) {
  return <span className={`za-badge za-badge-${statusTone(status)}`} data-status={status}>{t(locale, statusLabelKey(kind, status))}</span>;
}

/** API'nin hesapladığı `overdue` alanı doğruysa gösterilir. */
export function OverdueBadge({ locale }: { locale: Locale }) {
  return <span className={`za-badge za-badge-${statusTone('overdue')}`} data-status="overdue">{t(locale, 'inv.overdue')}</span>;
}

/** Renkli özet kartları; kart listesi boşsa (veri yok) hiçbir şey çizilmez. */
export function SummaryCards({ locale, cards }: { locale: Locale; cards: readonly Card[] }) {
  if (cards.length === 0) return null;
  return (
    <ul className="za-cards" aria-label={t(locale, 'app.cards.label')}>
      {cards.map((card) => (
        <li key={card.key} className={`za-card za-card-${card.tone}`} data-card={card.key}>
          <span className="za-card-label">{t(locale, card.label)}</span>
          <span className="za-card-value">{card.currency ? formatAmount(locale, card.value) : card.value}{card.currency ? <span className="za-card-cur"> {card.currency}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

/** Boş liste ekranı: simge, mevcut "henüz yok" metni ve (varsa) sayfanın kendi eylemi. */
export function EmptyState({ icon = 'empty', text, children }: { icon?: AppIconName; text: string; children?: ReactNode }) {
  return (
    <div className="za-empty">
      <span className="za-empty-ic"><AppIcon name={icon} /></span>
      <p className="muted">{text}</p>
      {children}
    </div>
  );
}

/**
 * Geniş tablolar kendi kabında yatay kayar; sayfa 375 px'te kaymaz. Kap klavyeyle odaklanır (oklarla kaydırılır) ve
 * adlandırılmış bir bölgedir (axe: scrollable-region-focusable).
 */
export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  return <div className="za-scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

/** Sayfa başlığı: h1, isteğe bağlı açıklama satırı ve sağda sayfanın kendi eylemleri. */
export function PageHead({ title, meta, actions, icon }: { title: ReactNode; meta?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="za-head">
      {icon ? <div className="za-head-icon">{icon}</div> : null}
      <div className="za-head-text">
        <h1>{title}</h1>
        {meta}
      </div>
      {actions ? <div className="actions">{actions}</div> : null}
    </div>
  );
}
