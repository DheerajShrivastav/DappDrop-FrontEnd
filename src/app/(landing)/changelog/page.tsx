import type { Metadata } from 'next'
import { claims } from '@/config/claims'
import { explorerCodeUrl, network, networkLabel, repos } from '@/config/landing'
import { PageJsonLd } from '@/components/landing/page-json-ld'
import { AREAS, RELEASES, type Change, type Release } from './releases'

// 08-site: /changelog as a dated release log in the Monolith type. What it lists, and the rules for
// writing it, are in ./releases.ts. The area filter is radios and CSS (`.cl` in globals.css), so
// this stays a static server component: no script, no wallet code.
const TITLE = 'Changelog: what’s shipped in DappDrop'
const DESCRIPTION = `Dated releases of the DappDrop app and contracts, newest first. Public beta on ${networkLabel}.`

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/changelog' },
  openGraph: { type: 'website', siteName: 'DappDrop', title: TITLE, description: DESCRIPTION, url: '/changelog' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2025-09-20" → "20 Sep 2025" (fixed, locale-independent: the page is static). */
function Day({ date }: { date: string }) {
  const [y, m, d] = date.split('-').map(Number)
  return <time dateTime={date}>{`${d} ${MONTHS[m - 1]} ${y}`}</time>
}

function Out({ href, dest, children }: { href: string; dest: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="lp-link max-md:scroll-mt-12" data-dest={dest}>
      {children} ↗<span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

const mono = 'font-mono text-[0.8125rem] uppercase tracking-[0.06em]'

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] items-baseline gap-x-4 border-t border-rule py-3">
      <dt className={`${mono} text-ink-3`}>{name}</dt>
      <dd className="flex flex-wrap gap-x-4 gap-y-1 text-small text-ink">{children}</dd>
    </div>
  )
}

/** What's live today, beside the headline. */
function LiveNow() {
  const code = explorerCodeUrl(network.entrypoint)
  return (
    <dl className="border-b border-rule lg:col-span-5">
      <Fact name="Updated">
        <Day date={RELEASES[0].date} />
      </Fact>
      {claims.deployVersion && (
        <Fact name="Contracts">
          <span>{`v${claims.deployVersion} on ${networkLabel}`}</span>
          {code && (
            <Out href={code} dest="changelog_verified_source">
              Verified source
            </Out>
          )}
        </Fact>
      )}
      <Fact name="Every commit">
        <Out href={`${repos.app}/commits`} dest="changelog_commits">
          App
        </Out>
        <Out href={`${repos.contracts}/commits`} dest="changelog_contract_commits">
          Contracts
        </Out>
      </Fact>
    </dl>
  )
}

function Entry({ change: { area, title, items, source } }: { change: Change }) {
  return (
    <li className="cl-change gap-x-8 md:grid md:grid-cols-9 md:items-baseline" data-area={area}>
      <p className={`${mono} text-ink-3 md:col-span-2`}>{area}</p>
      <article className="mt-2 md:col-span-7 md:mt-0">
        <h3 className="mh-display text-[clamp(1.5rem,1.3rem+0.7vw,1.875rem)] leading-[1.14] text-ink">{title}</h3>
        {items.length === 1 ? (
          <p className="mt-3 max-w-[36rem] text-body text-ink-2">{items[0]}</p>
        ) : (
          <ul className="mt-3 max-w-[36rem] space-y-1.5 text-pretty text-body text-ink-2">
            {items.map((t) => (
              <li key={t} className="flex gap-3">
                <span aria-hidden="true" className="text-ink-3">
                  –
                </span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        )}
        {source && (
          <p className="mt-4 text-small">
            <Out href={`${repos.contracts}/tree/${source.tag}`} dest="changelog_contract_source">
              Source of {source.version}
            </Out>
          </p>
        )}
      </article>
    </li>
  )
}

/** One day. Its date stays in view while its changes scroll past: a strip under the header on phones,
 * and from 768 px a mark that rides down the rail. Gold is for "now" only: the newest day. */
function ReleaseDay({ release: { date, changes }, newest }: { release: Release; newest: boolean }) {
  return (
    <li className="cl-release gap-x-8 border-t border-rule md:grid md:grid-cols-12 md:border-t-0" data-areas={[...new Set(changes.map((c) => c.area))].join(' ')}>
      {/* On phones the wrapper has no box, so the date sticks for the whole day. Links scroll clear of it
          when focused (scroll-mt in Out). */}
      <div className="cl-rail max-md:contents md:col-span-3">
        <h2 className={`sticky top-16 flex items-baseline gap-4 text-ink max-md:z-10 max-md:border-b max-md:border-rule max-md:bg-paper max-md:py-3 md:pb-10 md:pt-[3.125rem] ${mono}`}>
          <span aria-hidden="true" className={`cl-mark ${newest ? 'border-signal bg-signal' : 'border-rule-strong bg-paper'}`} />
          <span className="flex flex-wrap gap-x-4 whitespace-nowrap">
            <Day date={date} />
            {newest && <span className="text-ink-3">Latest</span>}
          </span>
        </h2>
      </div>
      <ul className="grid gap-10 pb-12 pt-6 md:col-span-9 md:gap-12 md:border-t md:border-rule md:pb-14 md:pt-10">
        {changes.map((c) => (
          <Entry key={c.title} change={c} />
        ))}
      </ul>
    </li>
  )
}

export default function ChangelogPage() {
  return (
    <>
      <section aria-labelledby="hero-title" data-section="hero" className="lp-container grid gap-10 pb-12 pt-12 md:pb-16 md:pt-20 lg:grid-cols-12 lg:items-end lg:gap-8">
        <div className="lg:col-span-7">
          <p className="mh-eyebrow text-ink-3">Changelog</p>
          <h1 id="hero-title" className="mh-display mt-4 text-[clamp(2.5rem,1.6rem+3.6vw,4.75rem)] leading-[1.02] text-ink">
            What’s shipped.
          </h1>
          <p className="mt-6 max-w-[36rem] text-lead text-ink-2">Releases of the DappDrop app and contracts, newest first.</p>
        </div>
        <LiveNow />
      </section>

      <section aria-label="Releases" data-section="releases" className="cl lp-container pb-20 md:pb-28">
        <div role="radiogroup" aria-labelledby="cl-filter" className="gap-x-8 pb-10 md:grid md:grid-cols-12 md:items-center">
          <p id="cl-filter" className={`${mono} text-ink-3 md:col-span-3`}>
            Filter by area
          </p>
          {/* The app's Segmented control (/campaigns), here without script. */}
          <div className="mt-3 grid grid-cols-3 gap-0.5 rounded-[1.5rem] border border-rule-strong p-[3px] sm:inline-flex md:col-span-9 md:mt-0 md:justify-self-start">
            {['All', ...AREAS].map((area) => (
              <label key={area} className="relative cursor-pointer">
                <input type="radio" name="area" value={area} defaultChecked={area === 'All'} className="peer sr-only" />
                <span className="flex h-11 items-center justify-center rounded-full px-4 text-small text-ink-2 transition-colors [transition-duration:var(--dur-micro)] peer-checked:bg-ink peer-checked:text-paper peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-signal can-hover:hover:text-ink sm:h-[2.375rem]">
                  {area}
                </span>
              </label>
            ))}
          </div>
        </div>
        <ol className="border-b border-rule">
          {RELEASES.map((r, i) => (
            <ReleaseDay key={r.date} release={r} newest={i === 0} />
          ))}
        </ol>
      </section>
      <PageJsonLd path="/changelog" name="Changelog" description={DESCRIPTION} />
    </>
  )
}
