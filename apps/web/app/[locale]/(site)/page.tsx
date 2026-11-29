import Link from 'next/link';
import { localeFrom } from '../../../lib/locale.ts';
import { siteContent } from '../../../lib/site/content.ts';
import { marketingMetadata } from '../../../lib/site/metadata.ts';
import type { Status } from '../../../lib/site/types.ts';
import { Icon, Mark, Wave, type IconName } from '../../../components/site/icons.tsx';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const c = siteContent[locale].home;
  return marketingMetadata(locale, '', c.title, c.description);
}

const tagClass: Record<Status, string> = { open: 'zm-tag zm-tag-b', partial: 'zm-tag zm-tag-a', paid: 'zm-tag zm-tag-g', draft: 'zm-tag zm-tag-s', recorded: 'zm-tag zm-tag-g' };
const roleTag = ['zm-tag zm-tag-b', 'zm-tag zm-tag-g', 'zm-tag zm-tag-s'];
const sideIcons: IconName[] = ['home', 'book', 'scale', 'doc', 'clip', 'clock', 'chart'];
const securityIcons: IconName[] = ['shield', 'lock', 'team', 'clip'];
const stepIcons: IconName[] = ['doc', 'clock', 'team', 'lock'];

/**
 * Ana sayfa ("Zümrüt" taslağı, K94). Ekranlardaki rakam ve adlar örnektir ve her örnek görünüm "Örnek veri" etiketi
 * taşır (data-sample). Yalnız kodda doğrulanmış özellikler anlatılır (K81); fiyat veya uyumluluk iddiası yoktur.
 */
export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const locale = await localeFrom(params);
  const s = siteContent[locale];
  const c = s.home;
  const sample = <span className="zm-tag zm-tag-s zm-sample">{s.common.sample}</span>;
  const { ledger, invoices, aging, receipts, team } = c.tiles;
  return (
    <>
      <section className="zm-hero zm-hero-home" aria-labelledby="hero-title">
        <div className="zm-grid-bg" aria-hidden="true" />
        <div className="zm-wrap zm-hero-body">
          <div>
            <span className="zm-pill"><b aria-hidden="true" />{c.eyebrow}</span>
            <h1 id="hero-title">{c.headline[0]}<span className="zm-hl">{c.headline[1]}</span>{c.headline[2]}</h1>
            <p className="zm-lead">{c.lead}</p>
            <div className="zm-acts">
              <Link className="zm-btn zm-btn-main" href={`/${locale}/sign-up`}>{c.primaryCta}</Link>
              <Link className="zm-btn zm-btn-ghost" href={`/${locale}/features`}>{c.secondaryCta}</Link>
            </div>
            <ul className="zm-ticks">
              {c.ticks.map((tick) => <li key={tick}><Icon name="ok" />{tick}</li>)}
            </ul>
          </div>

          <div className="zm-stage" role="img" aria-label={`${c.mock.label} (${s.common.sample})`} data-sample="hero">
            <div className="zm-window" aria-hidden="true">
              <div className="zm-bar"><i /><i /><i /><span>{c.mock.address}</span></div>
              <div className="zm-app">
                <div className="zm-side">
                  {c.mock.nav.map((item, i) => (
                    <div key={item} className={i === c.mock.active ? 'zm-on' : undefined}><Icon name={sideIcons[i] ?? 'doc'} />{item}</div>
                  ))}
                </div>
                <div className="zm-pane">
                  <h3>{c.mock.title} {sample}</h3>
                  <div className="zm-kpis">
                    {c.mock.kpis.map(([label, value], i) => (
                      <div key={label} className={`zm-kpi zm-k${i + 1}`}><small>{label}</small><strong>{value}</strong></div>
                    ))}
                  </div>
                  <table className="zm-mini">
                    <thead><tr><th>{c.mock.head[0]}</th><th className="zm-hide-s">{c.mock.head[1]}</th><th>{c.mock.head[2]}</th><th className="zm-n">{c.mock.head[3]}</th></tr></thead>
                    <tbody>
                      {c.mock.rows.map(([num, who, status, amount]) => (
                        <tr key={num + who}><td>{num}</td><td className="zm-hide-s">{who}</td><td><span className={tagClass[status]}>{c.status[status]}</span></td><td className="zm-n">{amount}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            <div className="zm-float zm-f1" aria-hidden="true"><span className="zm-dot"><Icon name="ok" /></span><span><b>{c.mock.balanced.title}</b>{c.mock.balanced.text}</span></div>
            <div className="zm-float zm-f2" aria-hidden="true"><span className="zm-dot"><Icon name="team" /></span><span><b>{c.mock.approval.title}</b>{c.mock.approval.text}</span></div>
          </div>
        </div>
        <Wave />
      </section>

      <section className="zm-s" aria-labelledby="features-title">
        <div className="zm-wrap">
          <div className="zm-head-block">
            <span className="zm-kicker">{c.featuresKicker}</span>
            <h2 id="features-title">{c.featuresTitle}</h2>
            <p>{c.featuresText}</p>
          </div>
          <div className="zm-bento">
            <article className="zm-tile zm-tile-w zm-c-g">
              <span className="zm-ic"><Icon name="scale" /></span>
              <h3>{ledger.title}</h3>
              <p>{ledger.text}</p>
              <div className="zm-viz" data-sample="ledger">
                {sample}
                <div className="zm-taccounts">
                  <div className="zm-ta zm-ta1"><small>{ledger.debit}</small>{ledger.amount}</div>
                  <div className="zm-ta zm-ta2"><small>{ledger.credit}</small>{ledger.amount}</div>
                  <div className="zm-eq"><Icon name="ok" />{ledger.balanced}</div>
                </div>
              </div>
            </article>
            <article className="zm-tile zm-tile-w zm-c-v">
              <span className="zm-ic"><Icon name="doc" /></span>
              <h3>{invoices.title}</h3>
              <p>{invoices.text}</p>
              <div className="zm-viz" data-sample="invoices">
                {sample}
                <table className="zm-mini">
                  <tbody>
                    {invoices.rows.map(([label, status, amount]) => (
                      <tr key={label}><td>{label}</td><td><span className={tagClass[status]}>{c.status[status]}</span></td><td className="zm-n">{amount}</td></tr>
                    ))}
                    <tr className="zm-total"><td colSpan={2}>{invoices.remaining}</td><td className="zm-n">{invoices.remainingAmount}</td></tr>
                  </tbody>
                </table>
              </div>
            </article>
            <article className="zm-tile zm-c-a">
              <span className="zm-ic"><Icon name="clock" /></span>
              <h3>{aging.title}</h3>
              <p>{aging.text}</p>
              <div className="zm-viz" data-sample="aging">
                {sample}
                <div className="zm-buckets" aria-hidden="true">{aging.buckets.map(([amount], i) => <div key={`${i}-${amount}`} className={`zm-bk${i + 1}`} />)}</div>
                <div className="zm-labels">{aging.buckets.map(([amount, label]) => <span key={label}><b>{amount}</b>{label}</span>)}</div>
              </div>
            </article>
            <article className="zm-tile zm-c-s">
              <span className="zm-ic"><Icon name="clip" /></span>
              <h3>{receipts.title}</h3>
              <p>{receipts.text}</p>
              <div className="zm-viz zm-files" data-sample="receipts">
                {sample}
                {receipts.files.map((f) => <div key={f} className="zm-file"><Icon name="doc" />{f}<span className="zm-tag zm-tag-g">{receipts.clean}</span></div>)}
              </div>
            </article>
            <article className="zm-tile zm-c-r">
              <span className="zm-ic"><Icon name="team" /></span>
              <h3>{team.title}</h3>
              <p>{team.text}</p>
              <div className="zm-viz" data-sample="team">
                {sample}
                {team.members.map(([initials, name, role], i) => (
                  <div key={name} className="zm-ava"><i className={`zm-av${i + 1}`} aria-hidden="true">{initials}</i>{name}<span className={roleTag[i] ?? 'zm-tag zm-tag-s'}>{role}</span></div>
                ))}
              </div>
            </article>
          </div>
          <p className="zm-more"><Link href={`/${locale}/features`}>{c.allFeatures}<Icon name="arrow" /></Link></p>
        </div>
      </section>

      <section className="zm-s zm-wash" aria-labelledby="flow-title">
        <div className="zm-wrap">
          <div className="zm-head-block">
            <span className="zm-kicker">{c.flowKicker}</span>
            <h2 id="flow-title">{c.flowTitle}</h2>
          </div>
          <ol className="zm-flow">
            {c.flow.map((step) => <li key={step.title}><h3>{step.title}</h3><p>{step.text}</p></li>)}
          </ol>
        </div>
      </section>

      <section className="zm-s" aria-labelledby="approval-title">
        <div className="zm-wrap">
          <div className="zm-row">
            <div>
              <span className="zm-kicker">{c.approval.kicker}</span>
              <h2 id="approval-title">{c.approval.title}</h2>
              <p>{c.approval.text}</p>
              <ul className="zm-checks">{c.approval.bullets.map((b) => <li key={b}><Icon name="ok" />{b}</li>)}</ul>
            </div>
            <div className="zm-panel">
              <div className="zm-sheet" data-sample="approval">
                <h3>{c.approval.sheetTitle} <span className="zm-tag zm-tag-g">{c.approval.sheetStatus}</span></h3>
                {sample}
                <ol className="zm-time">
                  {c.approval.steps.map(([what, who], i) => (
                    <li key={what}><span className={`zm-d zm-d${i + 1}`}><Icon name={stepIcons[i] ?? 'doc'} /></span><span>{what}<small>{who}</small></span></li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
          <div className="zm-row zm-row-rev">
            <div>
              <span className="zm-kicker">{c.reports.kicker}</span>
              <h2 id="reports-title">{c.reports.title}</h2>
              <p>{c.reports.text}</p>
              <ul className="zm-checks">{c.reports.bullets.map((b) => <li key={b}><Icon name="ok" />{b}</li>)}</ul>
            </div>
            <div className="zm-panel">
              <div className="zm-sheet" data-sample="reports">
                <h3>{c.reports.sheetTitle} {sample}</h3>
                <div className="zm-scroll">
                  <table className="zm-mini">
                    <thead><tr><th scope="col">{c.reports.head[0]}</th><th scope="col" className="zm-n">{c.reports.head[1]}</th><th scope="col" className="zm-n">{c.reports.head[2]}</th></tr></thead>
                    <tbody>
                      {c.reports.rows.map(([account, debit, credit]) => (
                        <tr key={account}><th scope="row">{account}</th><td className="zm-n">{debit}</td><td className="zm-n">{credit}</td></tr>
                      ))}
                      <tr className="zm-total"><th scope="row">{c.reports.total}</th><td className="zm-n">{c.reports.totals[0]}</td><td className="zm-n">{c.reports.totals[1]}</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="zm-s zm-dark" aria-labelledby="security-title">
        <div className="zm-wrap">
          <div className="zm-head-block">
            <span className="zm-kicker">{c.security.kicker}</span>
            <h2 id="security-title">{c.security.title}</h2>
            <p>{c.security.text}</p>
          </div>
          <div className="zm-sec">
            {c.security.items.map((item, i) => (
              <article key={item.title}><Icon name={securityIcons[i] ?? 'shield'} /><h3>{item.title}</h3><p>{item.text}</p></article>
            ))}
          </div>
        </div>
      </section>

      <section className="zm-s" aria-labelledby="honest-title">
        <div className="zm-wrap">
          <div className="zm-head-block">
            <span className="zm-kicker">{c.honestKicker}</span>
            <h2 id="honest-title">{c.honestTitle}</h2>
          </div>
          <ul className="zm-honest">{c.honest.map((h) => <li key={h}><Icon name="info" />{h}</li>)}</ul>
        </div>
      </section>

      <section className="zm-s zm-wash" aria-labelledby="faq-title">
        <div className="zm-wrap">
          <div className="zm-head-block">
            <span className="zm-kicker">{c.faqKicker}</span>
            <h2 id="faq-title">{c.faqTitle}</h2>
          </div>
          <div className="zm-faq">
            {c.faq.map((f, i) => <details key={f.q} open={i === 0}><summary>{f.q}</summary><p>{f.a}</p></details>)}
          </div>
        </div>
      </section>

      <section className="zm-s zm-s-cta" aria-labelledby="cta-title">
        <div className="zm-wrap">
          <div className="zm-cta">
            <Mark className="zm-mark-lg" />
            <h2 id="cta-title">{c.ctaTitle}</h2>
            <p>{c.ctaText}</p>
            <Link className="zm-btn zm-btn-light" href={`/${locale}/sign-up`}>{c.primaryCta}</Link>
          </div>
        </div>
      </section>
    </>
  );
}
