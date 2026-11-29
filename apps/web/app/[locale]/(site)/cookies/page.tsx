import { localeFrom } from '../../../../lib/locale.ts';
import { siteContent } from '../../../../lib/site/content.ts';
import { marketingMetadata } from '../../../../lib/site/metadata.ts';
import { BlockView, DocView } from '../../../../components/site/doc.tsx';
import { authProviders } from '../../../../lib/auth-providers.ts';
import { cookieRows } from '../../../../lib/site/providers.ts';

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
    <DocView doc={{ ...c, sections: rest }} kicker={s.common.kickers.legal} updatedLabel={s.common.updatedLabel} version={s.common.version} onThisPage={s.common.onThisPage} toc={false}>
      {list && (
        <section id={list.id} aria-labelledby={`${list.id}-h`}>
          <h2 id={`${list.id}-h`}>{list.heading}</h2>
          {list.body.map((b, i) => <BlockView key={i} block={b} />)}
          <div className="zm-scroll">
            <table className="zm-doc-table">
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
    </DocView>
  );
}
