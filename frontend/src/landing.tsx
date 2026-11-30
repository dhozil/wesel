import { CONTRACT, IS_CONFIGURED } from './api'
import type { Book } from './types'
import { Arrow, Guilloche } from './art'
import { CoinWorld } from './hero'
import { Reveal, LiveDot } from './ui'
import { shortAddr, usdc } from './format'
import { href } from './router'

function Tape({ book, error }: { book: Book | null; error: string }) {
  const stats = book?.stats
  const cells = [
    { label: 'Buyers graded', value: stats ? String(stats.buyers_confirmed) : '—', unit: stats ? 'of ' + stats.buyers_registered + ' listed' : '' },
    { label: 'Bills drawn', value: stats ? String(stats.invoices_created) : '—', unit: stats ? stats.funded + ' funded' : '' },
    { label: 'USDC advanced', value: stats ? usdc(stats.advance_volume, { compact: true }) : '—', unit: 'USDC' },
    { label: 'Settled at face', value: stats ? String(stats.repaid) : '—', unit: stats ? 'of ' + stats.funded + ' funded' : '' },
  ]
  return (
    <section className="tape" aria-label="Live book">
      <div className="wrap tape__inner">
        <div className="tape__lead">
          <strong className="row">
            <LiveDot state={error ? 'offline' : book ? 'live' : 'idle'} />
            {error ? 'Node unreachable' : book ? 'The book, live' : 'Reading the book'}
          </strong>
          <span>
            {error
              ? 'Studionet did not answer. The ledger below is still the source of truth.'
              : 'Every figure is read from the contract — no cache, no fixtures.'}
          </span>
        </div>
        {cells.map((cell) => (
          <dl className="tape__cell" key={cell.label}>
            <dt>{cell.label}</dt>
            <dd>
              {cell.value}
              {cell.unit ? (
                <small>
                  <span aria-hidden="true"> · </span>
                  {cell.unit}
                </small>
              ) : null}
            </dd>
          </dl>
        ))}
      </div>
    </section>
  )
}

export function Landing({ book, loading, error }: { book: Book | null; loading: boolean; error: string }) {
  const config = book?.config
  return (
    <>
      <section className="hero">
        <div className="hero__watermark" aria-hidden="true">WESEL</div>
        <div className="hero__glow" aria-hidden="true" />
        <div className="wrap hero__grid">
          <div className="hero__copy">
            <div className="hero__serial">
              <span>Instrument No. 001 · Studionet</span>
              <span>Drawn 2026 · Payable in USDC</span>
            </div>
            <h1>
              Sell the wait.
              <em>Keep the work.</em>
            </h1>
            <p className="hero__lede">
              Wesel buys invoices from crypto-native vendors and advances <strong>USDC today</strong>. GenLayer
              validators read the buyer's public books — treasury, governance, payment history — and agree on
              what the paper is worth before a cent moves.
            </p>
            <div className="hero__actions">
              <a className="btn" href={href('/desk')}>
                Open the desk <Arrow />
              </a>
              <a className="link" href={href('/how')}>
                Read the mechanism <Arrow />
              </a>
            </div>
            <dl className="hero__meta">
              <div>
                <dt>Advance rate</dt>
                <dd>{config ? `≤ ${Math.floor((10_000 - config.max_discount_bps) / 100)}%` : '—'}</dd>
              </div>
              <div>
                <dt>Tenor</dt>
                <dd>{config ? `${config.min_tenor_days}–${config.max_tenor_days}d` : '—'}</dd>
              </div>
              <div>
                <dt>Settlement</dt>
                <dd>Base</dd>
              </div>
            </dl>
          </div>

          <div className="hero__stage-wrap">
            <div className="stage">
              <div className="stage__aura" aria-hidden="true" />
              <div className="stage__orbit" aria-hidden="true" />
              <Guilloche size={720} seed={3} className="stage__rosette" />
              <Guilloche size={540} seed={7} tone="light" className="stage__rosette stage__rosette--inner" />
              <CoinWorld />
              <span className="stage__tag stage__tag--a"><i /> Obligor · DAO treasury</span>
              <span className="stage__tag stage__tag--b"><i /> Face value · USDC</span>
              <span className="stage__tag stage__tag--c"><i /> Grade A · {config ? config.base_discount_bps.A : '—'} bps</span>
              <span className="stage__stamp">Wesel<br />verified<br />on chain</span>
              <div className={`stage__live ${book ? 'is-live' : error ? 'is-offline' : 'is-idle'}`}>
                <span>{book ? 'Book · live' : error ? 'Book · offline' : 'Reading the book'}</span>
                <b>
                  {book ? usdc(book.stats.advance_volume, { compact: true }) : '—'}
                  <small>USDC advanced</small>
                </b>
              </div>
            </div>
            <div className="stage__caption">
              <span>Fig. 01 — the instrument</span>
              <span>Engraved in the browser, not a video</span>
            </div>
          </div>
        </div>
      </section>

      <Tape book={book} error={error} />

      {!IS_CONFIGURED ? (
        <div className="wrap">
          <div className="offline">
            <strong>Instrument offline.</strong>
            <span>No contract address in this build. Set VITE_CONTRACT_ADDRESS to read the live book.</span>
          </div>
        </div>
      ) : null}

      <section className="section" id="instrument">
        <div className="wrap">
          <Reveal className="sec-head">
            <div className="sec-head__aside">
              <span className="eyebrow">The instrument</span>
              <p>Three parties, one bill, no committee.</p>
            </div>
            <div>
              <h2>A bill of exchange, <em>not a promise.</em></h2>
              <p className="sec-head__body">
                A vendor has delivered the work and will be paid in ninety days. A treasury owes the bill and
                keeps its books in public. Wesel turns that gap into a priced, tradeable advance — and the
                evidence stays attached to the paper.
              </p>
            </div>
          </Reveal>

          <div className="parties">
            {[
              {
                no: '01 / DRAWER',
                title: 'The vendor',
                body: 'Delivered the work. Holds a receivable and a due date. Wants the cash now, not the wait.',
                fig: 'receivable',
              },
              {
                no: '02 / DRAWEE',
                title: 'The buyer',
                body: 'Owes the bill. A DAO or protocol whose treasury, votes and payment history are public by design.',
                fig: 'evidence',
              },
              {
                no: '03 / HOLDER',
                title: 'The pool',
                body: 'USDC on Base buys the bill below face and holds it to maturity. The discount is the yield.',
                fig: 'pool',
              },
            ].map((party, i) => (
              <Reveal className="party" key={party.no} delay={i * 90}>
                <div className="party__no">{party.no}</div>
                <h3>{party.title}</h3>
                <p>{party.body}</p>
                <svg className="party__fig" viewBox="0 0 220 66" fill="none" aria-hidden="true">
                  {party.fig === 'receivable' ? (
                    <>
                      <path d="M4 8h50v40H4z" fill="rgba(243,234,215,.55)" stroke="currentColor" strokeOpacity=".55" />
                      <path d="M12 18h34M12 25h26M12 32h30M12 39h16" stroke="currentColor" strokeOpacity=".35" />
                      <path d="M60 28h42" stroke="var(--brass)" />
                      <path d="m97 24 5 4-5 4" stroke="var(--brass)" />
                      <circle cx="122" cy="28" r="14" stroke="var(--brass)" />
                      <text x="122" y="33" textAnchor="middle" className="fig-mark">$</text>
                      <text x="4" y="62" className="fig-cap">Receivable · 90d</text>
                      <text x="146" y="62" className="fig-cap">USDC today</text>
                    </>
                  ) : party.fig === 'evidence' ? (
                    <>
                      <rect x="4" y="8" width="56" height="40" fill="rgba(243,234,215,.55)" stroke="currentColor" strokeOpacity=".55" />
                      <path d="M12 18h40M12 25h40M12 32h28M12 39h34" stroke="currentColor" strokeOpacity=".35" />
                      <circle cx="46" cy="34" r="10" stroke="var(--usdc)" />
                      <path d="m53 41 8 8" stroke="var(--usdc)" />
                      <path d="M70 28h40" stroke="var(--usdc)" strokeDasharray="3 4" />
                      <rect x="116" y="12" width="76" height="32" stroke="currentColor" strokeOpacity=".35" strokeDasharray="2 3" />
                      <text x="124" y="26" className="fig-cap">Public books</text>
                      <path d="M124 34h40" stroke="var(--usdc)" strokeOpacity=".7" />
                      <text x="4" y="62" className="fig-cap">Treasury · governance</text>
                    </>
                  ) : (
                    <>
                      <rect x="4" y="8" width="48" height="40" fill="rgba(243,234,215,.55)" stroke="currentColor" strokeOpacity=".55" />
                      <path d="M12 18h30M12 25h22M12 32h26M12 39h14" stroke="currentColor" strokeOpacity=".35" />
                      <path d="M56 28h24" stroke="var(--brass)" />
                      <circle cx="102" cy="28" r="15" stroke="var(--brass)" />
                      <text x="102" y="32" textAnchor="middle" className="fig-cap">LP</text>
                      <path d="M120 28h20" stroke="var(--brass)" />
                      <ellipse cx="162" cy="35" rx="16" ry="4.6" stroke="var(--brass)" />
                      <ellipse cx="162" cy="27" rx="16" ry="4.6" stroke="var(--brass)" />
                      <ellipse cx="162" cy="19" rx="16" ry="4.6" stroke="var(--brass)" />
                      <text x="4" y="62" className="fig-cap">USDC pool · Base</text>
                      <text x="146" y="62" className="fig-cap">Discount = yield</text>
                    </>
                  )}
                </svg>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section section--tight" id="mechanism">
        <div className="wrap">
          <Reveal className="sec-head">
            <div className="sec-head__aside">
              <span className="eyebrow">Mechanism</span>
              <p>Four movements, each one checkable on-chain.</p>
            </div>
            <div>
              <h2>Evidence first. <em>Money second.</em></h2>
            </div>
          </Reveal>

          <div className="steps">
            {[
              {
                no: '01',
                title: 'Register the obligor',
                sub: 'Treasury + governance URLs',
                body: 'The buyer is recorded with two public sources. Validators fetch both, then return a grade and whether the paying wallet is actually listed. Deterministic code applies the caps.',
                aside: ['Input · public URLs', 'Output · grade A–D', 'Cap · 750k at A'],
              },
              {
                no: '02',
                title: 'Draw the bill',
                sub: 'Face, tenor, evidence',
                body: 'The vendor names a face value and a due date and attaches the purchase order and delivery proof. Pricing is a formula: base discount by grade, scaled by tenor, hard-capped at 18%.',
                aside: ['Face · 50–250,000 USDC', 'Tenor · 7–180 days', 'Discount ≤ 18%'],
              },
              {
                no: '03',
                title: 'Advance in USDC',
                sub: 'Pool funds, book at cost',
                body: 'The Base pool wires USDC to the vendor and books the position at the advance, never at face. Depositors’ share price does not jump on funding — profit is only booked when the bill is paid.',
                aside: ['Network · Base', 'Book value · advance', 'Yield · at maturity'],
              },
              {
                no: '04',
                title: 'Settle — or write off',
                sub: 'Receipt signed by the attestor',
                body: 'The buyer repays face by the due date and the pool books the spread. If the bill runs past due plus grace, the contract emits a loss receipt and the pool writes off book value, not an imaginary face.',
                aside: ['On time · profit', 'Late · grace 7d', 'Default · book loss'],
              },
            ].map((step, i) => (
              <Reveal className="step" key={step.no} delay={i * 60}>
                <div className="step__no">{step.no}</div>
                <div>
                  <h3>
                    {step.title}
                    <span>{step.sub}</span>
                  </h3>
                </div>
                <div>
                  <p>{step.body}</p>
                  <div className="step__aside">
                    {step.aside.map((line) => (
                      <span key={line}>{line}</span>
                    ))}
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
          <div className="mt-32">
            <a className="link" href={href('/how')}>
              The full mechanism, including failure modes <Arrow />
            </a>
          </div>
        </div>
      </section>

      <section className="section vault">
        <div className="wrap">
          <Reveal className="vault__head">
            <h2>Consensus is the <em>credit committee.</em></h2>
            <p>
              No oracle to bribe, no analyst to flatter. Independent validators read the same public pages
              and must agree on two facts before pricing is allowed to run. The model can be wrong; the
              structure around it cannot be captured.
            </p>
          </Reveal>
          <div className="vault__grid">
            {[
              {
                term: 'Agreement surface',
                title: 'Two facts, not prose',
                body: 'Validators compare only the grade and whether the wallet is listed. Rationale can differ; the verdict cannot.',
              },
              {
                term: 'Deterministic caps',
                title: 'Code owns the limits',
                body: 'An unlisted wallet forces grade C. One prior default forces C. Utilisation above half forces B. No capacity means decline.',
              },
              {
                term: 'Loss accounting',
                title: 'Write off the book',
                body: 'A default writes off exactly what the pool paid, never the face value. The remainder is not an asset.',
              },
            ].map((cell, i) => (
              <Reveal className="vault__cell" key={cell.term} delay={i * 90} as="div">
                <dt>{cell.term}</dt>
                <dd>{cell.title}</dd>
                <p>{cell.body}</p>
              </Reveal>
            ))}
          </div>
          <div className="vault__rule" />
          <div className="vault__note">
            <span>{config ? `Grades · A ${config.base_discount_bps.A} bps / B ${config.base_discount_bps.B} / C ${config.base_discount_bps.C} / D —` : 'Grades · reading the book'}</span>
            <span>{config ? `Grace ${config.grace_days} days · max tenor ${config.max_tenor_days} days` : 'Grace 7 days · max tenor 180 days'}</span>
          </div>
        </div>
      </section>

      <section className="cta">
        <div className="wrap">
          <Reveal className="cta__grid">
            <h2>
              Bring your <em>receivables.</em>
            </h2>
            <div className="cta__side">
              <p>
                The desk is open on Studionet. Draw the first bill, grade a treasury, or supply USDC to the
                pool on Base Sepolia.
              </p>
              <a className="btn" href={href('/desk')}>
                Open the desk <Arrow />
              </a>
            </div>
          </Reveal>
          <div className="cta__serial">
            <span>Contract · {IS_CONFIGURED ? shortAddr(CONTRACT) : 'not configured'}</span>
            <span>{loading ? 'Reading chain…' : 'Live on Studionet · gasless'}</span>
          </div>
        </div>
      </section>
    </>
  )
}