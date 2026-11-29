import type { ReactNode } from 'react';
import type { Block, DocPage } from '../../lib/site/content.ts';
import { PageHero } from './page-hero.tsx';

/** Uzun metin bloğu: paragraf, liste veya tablo (tablo dar ekranda kendi içinde kayar). */
export function BlockView({ block }: { block: Block }) {
  if (typeof block === 'string') return <p>{block}</p>;
  if ('list' in block) return <ul>{block.list.map((item) => <li key={item}>{item}</li>)}</ul>;
  return (
    <div className="zm-scroll">
      <table className="zm-doc-table">
        <thead><tr>{block.table.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {block.table.rows.map((row) => (
            <tr key={row.join('|')}>{row.map((cell, i) => (i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i}>{cell}</td>))}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Yasal ve bilgi sayfaları: zümrüt başlık bandı (başlık, sürüm ve tarih), geniş ekranda yapışkan "Bu sayfada"
 * içindekiler sütunu, okunaklı genişlikte bölümler. `children` ilk bölümden önce (ör. çerez tablosu sayfası).
 */
export function DocView({
  doc, kicker, updatedLabel, version, onThisPage, children, toc = true,
}: { doc: DocPage; kicker: string; updatedLabel: string; version?: string; onThisPage: string; children?: ReactNode; toc?: boolean }) {
  const showToc = toc && doc.sections.length > 2;
  return (
    <>
      <PageHero
        kicker={kicker}
        title={doc.title}
        meta={<>{version ? `${version} · ` : ''}{updatedLabel}: <time dateTime={doc.updated}>{doc.updated}</time></>}
      />
      <div className={showToc ? 'zm-wrap zm-doc-layout' : 'zm-wrap zm-doc-layout zm-doc-single'}>
        {showToc && (
          <nav aria-labelledby="toc-title" className="zm-toc">
            <h2 id="toc-title">{onThisPage}</h2>
            <ol>{doc.sections.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.heading.replace(/^\d+\.\s*/, '')}</a></li>)}</ol>
          </nav>
        )}
        <article className="zm-doc">
          {doc.intro.map((p) => <p key={p} className="zm-doc-lead">{p}</p>)}
          {children}
          {doc.sections.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`}>
              <h2 id={`${s.id}-h`}>{s.heading}</h2>
              {s.body.map((b, i) => <BlockView key={i} block={b} />)}
            </section>
          ))}
        </article>
      </div>
    </>
  );
}
