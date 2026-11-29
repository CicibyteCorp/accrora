import type { ReactNode } from 'react';
import type { Block, DocPage } from '../lib/site/content.ts';

/** Uzun metin bloğu: paragraf, liste veya tablo. */
export function BlockView({ block }: { block: Block }) {
  if (typeof block === 'string') return <p>{block}</p>;
  if ('list' in block) return <ul>{block.list.map((item) => <li key={item}>{item}</li>)}</ul>;
  return (
    <div className="scroll">
      <table className="doc-table">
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

/** Yasal ve bilgi sayfaları: başlık, tarih, içindekiler ve bölümler. */
export function DocView({
  doc, updatedLabel, version, onThisPage, children, toc = true,
}: { doc: DocPage; updatedLabel: string; version?: string; onThisPage: string; children?: ReactNode; toc?: boolean }) {
  return (
    <article className="doc">
      <header className="doc-head">
        <h1>{doc.title}</h1>
        <p className="muted">
          {version ? `${version} · ` : ''}{updatedLabel}: <time dateTime={doc.updated}>{doc.updated}</time>
        </p>
      </header>
      {doc.intro.map((p) => <p key={p} className="lead">{p}</p>)}
      {toc && doc.sections.length > 2 && (
        <nav aria-labelledby="toc-title" className="toc">
          <h2 id="toc-title">{onThisPage}</h2>
          <ol>{doc.sections.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.heading.replace(/^\d+\.\s*/, '')}</a></li>)}</ol>
        </nav>
      )}
      {children}
      {doc.sections.map((s) => (
        <section key={s.id} id={s.id} aria-labelledby={`${s.id}-h`}>
          <h2 id={`${s.id}-h`}>{s.heading}</h2>
          {s.body.map((b, i) => <BlockView key={i} block={b} />)}
        </section>
      ))}
    </article>
  );
}
