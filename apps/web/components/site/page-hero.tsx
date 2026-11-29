import type { ReactNode } from 'react';
import { Wave } from './icons.tsx';

/** Alt sayfaların koyu zümrüt başlık bandı: küçük etiket, sayfa başlığı (h1), giriş metni. */
export function PageHero({ kicker, title, lead, meta, children }: { kicker: string; title: string; lead?: string; meta?: ReactNode; children?: ReactNode }) {
  return (
    <section className="zm-hero zm-hero-page" aria-labelledby="page-title">
      <div className="zm-grid-bg" aria-hidden="true" />
      <div className="zm-wrap zm-hero-page-body">
        <span className="zm-pill"><b aria-hidden="true" />{kicker}</span>
        <h1 id="page-title">{title}</h1>
        {lead && <p className="zm-lead">{lead}</p>}
        {meta && <p className="zm-hero-meta">{meta}</p>}
        {children}
      </div>
      <Wave />
    </section>
  );
}
