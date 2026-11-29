import { localeFrom } from '../../../lib/locale.ts';
import { siteContent } from '../../../lib/site/content.ts';
import { marketingMetadata } from '../../../lib/site/metadata.ts';
import { BlockView } from '../../../components/site-doc.tsx';
import { authProviders } from '../../../lib/auth-providers.ts';
import { cookieRows } from '../../../lib/site/providers.ts';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].cookies;
  return marketingMetadata(locale, 'cookies', c.title, c.description);
}

// Yalnız kesinlikle gerekli kimlik çerezleri (K83); liste site.test.ts ve Playwright'ta gerçek çerezlerle denetlenir.
export default async function Cookies({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const s = siteContent[locale];
  const c = s.cookies;
  const [list, ...rest] = c.sections;
  // Google ile girişin durum çerezi yalnız Google açıkken listelenir (K93).
  const rows = cookieRows(c.cookieTable, await authProviders());
  return (
    <article className="doc">
      <header className="doc-head">
        <h1>{c.title}</h1>
        <p className="muted">{s.common.version} · {s.common.updatedLabel}: <time dateTime={c.updated}>{c.updated}</time></p>
      </header>
      {c.intro.map((p) => <p key={p} className="lead">{p}</p>)}
      {list && (
        <section id={list.id} aria-labelledby={`${list.id}-h`}>
          <h2 id={`${list.id}-h`}>{list.heading}</h2>
          {list.body.map((b, i) => <BlockView key={i} block={b} />)}
          <div className="scroll">
            <table className="doc-table">
              <thead><tr>{c.tableHead.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((k) => (
                  <tr key={k.name}><th scope="row"><code>{k.name}</code></th><td>{k.purpose}</td><td>{k.duration}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {rest.map((sec) => (
        <section key={sec.id} id={sec.id} aria-labelledby={`${sec.id}-h`}>
          <h2 id={`${sec.id}-h`}>{sec.heading}</h2>
          {sec.body.map((b, i) => <BlockView key={i} block={b} />)}
        </section>
      ))}
    </article>
  );
}
