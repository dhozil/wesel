import { useMemo, useState, type FormEvent } from 'react'
import type { Buyer, Invoice, PoolLike, Stats } from './types'
import { Chip, Empty, GradeBadge, Meter, Stat } from './ui'
import { dateFrom, pct, shortAddr, statusLabel, usdc } from './format'

type Filter = 'ALL' | 'REVIEW' | 'APPROVED' | 'FUNDED' | 'CLOSED'

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'REVIEW', label: 'Needs review' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'FUNDED', label: 'Funded' },
  { id: 'CLOSED', label: 'Closed' },
]

function matches(invoice: Invoice, filter: Filter) {
  if (filter === 'ALL') return true
  if (filter === 'REVIEW') return invoice.status === 'DRAFT' || invoice.status === 'DECLINED'
  if (filter === 'APPROVED') return invoice.status === 'APPROVED'
  if (filter === 'FUNDED') return invoice.status === 'FUNDED' || invoice.status === 'LATE'
  return invoice.status === 'REPAID' || invoice.status === 'DEFAULTED'
}

function statusTone(status: Invoice['status']) {
  if (status === 'FUNDED' || status === 'APPROVED') return 'good' as const
  if (status === 'LATE' || status === 'DRAFT') return 'warn' as const
  if (status === 'DECLINED' || status === 'DEFAULTED') return 'bad' as const
  return 'quiet' as const
}

export function Hero({
  stats,
  poolAssets,
  onPrimary,
  onSecondary,
  demo,
}: {
  stats: Stats
  poolAssets: number | null
  onPrimary: () => void
  onSecondary: () => void
  demo: boolean
}) {
  return (
    <section className="hero">
      <div className="hero__copy">
        <p className="eyebrow">Receivables finance · settled in USDC</p>
        <h1>
          Get paid today.
          <br />
          <em>Not in ninety days.</em>
        </h1>
        <p className="hero__lede">
          Wesel buys invoices from crypto-native vendors at a discount. GenLayer
          consensus underwrites the buyer, reads the treasury and governance
          evidence, and prices the risk before a single dollar moves.
        </p>
        <div className="hero__actions">
          <button type="button" className="btn btn--primary" onClick={onPrimary}>
            Sell a receivable
          </button>
          <button type="button" className="btn btn--ghost" onClick={onSecondary}>
            Supply USDC
          </button>
        </div>
        {demo ? (
          <p className="hero__note">
            Preview data. Set <code>VITE_CONTRACT_ADDRESS</code> to read the live book.
          </p>
        ) : null}
      </div>
      <div className="hero__stats">
        <Stat
          label="Pool assets"
          value={poolAssets === null ? '—' : usdc(poolAssets, { compact: true })}
          hint="USDC on Base"
          accent
        />
        <Stat label="Advance volume" value={usdc(stats.advance_volume, { compact: true })} hint="lifetime, USDC" />
        <Stat label="Receivables" value={stats.invoices_created} hint={stats.approved + ' approved'} />
        <Stat
          label="Written off"
          value={usdc(stats.write_off_volume, { compact: true })}
          hint={stats.defaulted + ' of ' + stats.funded + ' funded'}
        />
      </div>
    </section>
  )
}

export function Market({
  invoices,
  buyers,
  onSelect,
  onCreate,
  loading,
}: {
  invoices: Invoice[]
  buyers: Buyer[]
  onSelect: (invoice: Invoice) => void
  onCreate: () => void
  loading: boolean
}) {
  const [filter, setFilter] = useState<Filter>('ALL')
  const byId = useMemo(() => new Map(buyers.map((buyer) => [buyer.buyer_id, buyer])), [buyers])
  const rows = useMemo(() => invoices.filter((invoice) => matches(invoice, filter)), [invoices, filter])

  return (
    <section className="section" id="market">
      <header className="section__head">
        <div>
          <p className="eyebrow">The book</p>
          <h2>Open receivables</h2>
        </div>
        <button type="button" className="btn btn--primary btn--sm" onClick={onCreate}>
          + New invoice
        </button>
      </header>

      <div className="filters" role="tablist" aria-label="Filter receivables">
        {FILTERS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={filter === entry.id}
            className={'filter' + (filter === entry.id ? ' filter--on' : '')}
            onClick={() => setFilter(entry.id)}
          >
            {entry.label}
            <span className="filter__count">{invoices.filter((i) => matches(i, entry.id)).length}</span>
          </button>
        ))}
      </div>

      {loading && rows.length === 0 ? (
        <div className="table-skeleton" aria-hidden="true">
          {[0, 1, 2].map((n) => (
            <span key={n} />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <Empty
          title="Nothing here yet"
          body="Create the first receivable, or clear the filter to see the rest of the book."
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Receivable</th>
                <th>Buyer</th>
                <th className="num">Face</th>
                <th className="num">Advance</th>
                <th>Tenor</th>
                <th>Grade</th>
                <th>Status</th>
                <th aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {rows.map((invoice) => {
                const buyer = byId.get(invoice.buyer_id)
                const due = invoice.due_at ? dateFrom(invoice.due_at) : invoice.tenor_days + 'd from funding'
                return (
                  <tr key={invoice.invoice_id} onClick={() => onSelect(invoice)} tabIndex={0}>
                    <td>
                      <span className="cell-id">{invoice.invoice_id}</span>
                      <span className="cell-sub">{invoice.description}</span>
                    </td>
                    <td>
                      <span className="cell-main">{buyer?.name ?? invoice.buyer_id}</span>
                      <span className="cell-sub">{shortAddr(buyer?.wallet ?? invoice.supplier)}</span>
                    </td>
                    <td className="num">
                      <span className="cell-main">{usdc(invoice.amount)}</span>
                      <span className="cell-sub">USDC</span>
                    </td>
                    <td className="num">
                      <span className="cell-main">
                        {invoice.advance_amount ? usdc(invoice.advance_amount) : '—'}
                      </span>
                      <span className="cell-sub">
                        {invoice.discount_bps ? pct(invoice.discount_bps) + ' fee' : 'not priced'}
                      </span>
                    </td>
                    <td>
                      <span className="cell-main">{invoice.tenor_days}d</span>
                      <span className="cell-sub">{due}</span>
                    </td>
                    <td>
                      <GradeBadge grade={invoice.grade} />
                    </td>
                    <td>
                      <Chip tone={statusTone(invoice.status)}>{statusLabel(invoice.status)}</Chip>
                    </td>
                    <td className="chev" aria-hidden="true">
                      →
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function Buyers({
  buyers,
  account,
  onRegister,
  onConfirm,
  busy,
}: {
  buyers: Buyer[]
  account?: string
  onRegister: () => void
  onConfirm: (id: string) => void
  busy: boolean
}) {
  return (
    <section className="section" id="buyers">
      <header className="section__head">
        <div>
          <p className="eyebrow">Credit file</p>
          <h2>Buyers on file</h2>
          <p className="section__lede">
            A wallet confirms its own listing, then the desk reads its treasury and
            governance pages before every advance. Limits are set by grade, not by
            negotiation.
          </p>
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRegister} disabled={busy}>
          + List a buyer
        </button>
      </header>

      {buyers.length === 0 ? (
        <Empty
          title="No buyers yet"
          body="List a DAO or protocol with a public treasury page. Its wallet has to confirm before it can be financed."
        />
      ) : (
        <div className="buyer-grid">
          {buyers.map((buyer) => {
            const mine = account?.toLowerCase() === buyer.wallet.toLowerCase()
            return (
              <article key={buyer.buyer_id} className="buyer">
                <header className="buyer__head">
                  <div>
                    <h3>{buyer.name}</h3>
                    <p className="buyer__id">
                      {buyer.buyer_id} · {buyer.chain}
                    </p>
                  </div>
                  <GradeBadge grade={buyer.grade} />
                </header>

                <div className="buyer__linkrow">
                  <a href={buyer.treasury_url} target="_blank" rel="noreferrer">
                    Treasury ↗
                  </a>
                  {buyer.governance_url ? (
                    <a href={buyer.governance_url} target="_blank" rel="noreferrer">
                      Governance ↗
                    </a>
                  ) : null}
                  <span className={'buyer__verified' + (buyer.verified ? ' is-on' : '')}>
                    {buyer.verified ? 'Wallet confirmed' : 'Unconfirmed'}
                  </span>
                </div>

                <div className="buyer__limit">
                  <div className="buyer__limitrow">
                    <span>Limit used</span>
                    <span className="mono">
                      {usdc(buyer.outstanding, { compact: true })} / {usdc(buyer.limit, { compact: true })}
                    </span>
                  </div>
                  <Meter used={buyer.outstanding} total={buyer.limit} />
                </div>

                <dl className="buyer__facts">
                  <div>
                    <dt>Repaid</dt>
                    <dd>{buyer.repaid}</dd>
                  </div>
                  <div>
                    <dt>Late</dt>
                    <dd>{buyer.late}</dd>
                  </div>
                  <div>
                    <dt>Defaults</dt>
                    <dd>{buyer.defaults}</dd>
                  </div>
                  <div>
                    <dt>Available</dt>
                    <dd className="mono">{usdc(buyer.available, { compact: true })}</dd>
                  </div>
                </dl>

                {buyer.status === 'PENDING' && mine ? (
                  <button
                    type="button"
                    className="btn btn--primary btn--sm btn--block"
                    onClick={() => onConfirm(buyer.buyer_id)}
                    disabled={busy}
                  >
                    Confirm this wallet
                  </button>
                ) : (
                  <p className="buyer__wallet">{shortAddr(buyer.wallet)}</p>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}

export function Pool({
  snapshot,
  account,
  onConnect,
  onDeposit,
  onWithdraw,
  busy,
  configured,
}: {
  snapshot: PoolLike
  account?: string
  onConnect: () => void
  onDeposit: (amount: string) => void
  onWithdraw: (shares: string) => void
  busy: boolean
  configured: boolean
}) {
  const [mode, setMode] = useState<'deposit' | 'withdraw'>('deposit')
  const [amount, setAmount] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!amount) return
    if (mode === 'deposit') onDeposit(amount)
    else onWithdraw(amount)
    setAmount('')
  }

  return (
    <section className="section" id="pool">
      <header className="section__head">
        <div>
          <p className="eyebrow">Liquidity</p>
          <h2>The USDC pool</h2>
          <p className="section__lede">
            LPs fund the advances. Every position is carried at its purchase price,
            never at face value, so the share price only moves when a buyer actually
            pays.
          </p>
        </div>
      </header>

      <div className="pool-grid">
        <div className="panel">
          <div className="panel__head">
            <h3>{mode === 'deposit' ? 'Supply USDC' : 'Withdraw'}</h3>
            <div className="segmented">
              <button
                type="button"
                className={mode === 'deposit' ? 'is-on' : ''}
                onClick={() => setMode('deposit')}
              >
                Supply
              </button>
              <button
                type="button"
                className={mode === 'withdraw' ? 'is-on' : ''}
                onClick={() => setMode('withdraw')}
              >
                Withdraw
              </button>
            </div>
          </div>

          <form onSubmit={submit} className="pool-form">
            <label className="field">
              <span className="field__label">
                {mode === 'deposit' ? 'Amount (USDC)' : 'Shares (wLP)'}
              </span>
              <div className="amount-row">
                <input
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ''))}
                />
                <button
                  type="button"
                  className="linkish"
                  onClick={() =>
                    setAmount(
                      String(mode === 'deposit' ? snapshot.userUsdc.toFixed(2) : snapshot.userShares.toFixed(2)),
                    )
                  }
                >
                  Max
                </button>
              </div>
            </label>

            {!account ? (
              <button type="button" className="btn btn--primary btn--block" onClick={onConnect}>
                Connect wallet
              </button>
            ) : (
              <button type="submit" className="btn btn--primary btn--block" disabled={busy || !configured || !amount}>
                {configured ? (mode === 'deposit' ? 'Deposit USDC' : 'Redeem shares') : 'Pool not configured'}
              </button>
            )}
            <p className="fineprint">
              Base Sepolia · {shortAddr(account ?? '')} · idle liquidity {usdc(snapshot.idle, { compact: true })} USDC
            </p>
          </form>

          <ul className="pool-notes">
            <li>
              <span>Funding</span>
              Cash becomes a receivable at cost. The share price does not move.
            </li>
            <li>
              <span>Repayment</span>
              Face value arrives, and the discount is booked as profit on the spot.
            </li>
            <li>
              <span>Default</span>
              The advance is written off. Face value is never counted as an asset.
            </li>
          </ul>
        </div>

        <div className="panel panel--quiet">
          <h3>Pool anatomy</h3>
          <dl className="ledger">
            <div>
              <dt>Total assets</dt>
              <dd className="mono">{usdc(snapshot.assets)}</dd>
            </div>
            <div>
              <dt>Carried at cost</dt>
              <dd className="mono">{usdc(snapshot.book)}</dd>
            </div>
            <div>
              <dt>Face outstanding</dt>
              <dd className="mono">{usdc(snapshot.face)}</dd>
            </div>
            <div>
              <dt>Idle USDC</dt>
              <dd className="mono">{usdc(snapshot.idle)}</dd>
            </div>
            <div>
              <dt>Share price</dt>
              <dd className="mono">{snapshot.sharePrice.toFixed(4)}</dd>
            </div>
            <div>
              <dt>Your shares</dt>
              <dd className="mono">{usdc(snapshot.userShares)}</dd>
            </div>
          </dl>
          <p className="fineprint">
            Withdrawals are limited to idle USDC. Money already advanced to a supplier
            returns when the buyer settles, not on demand.
          </p>
        </div>
      </div>

      <div className="steps">
        <article>
          <span className="steps__n">01</span>
          <h4>Supplier lists</h4>
          <p>
            A vendor uploads the invoice, the purchase order, and proof of delivery.
            Duplicate terms are rejected in code before any model sees them.
          </p>
        </article>
        <article>
          <span className="steps__n">02</span>
          <h4>Consensus prices it</h4>
          <p>
            Validators each re-read the buyer's public treasury and governance pages.
            They must agree on the grade; the discount is then pure arithmetic.
          </p>
        </article>
        <article>
          <span className="steps__n">03</span>
          <h4>USDC moves</h4>
          <p>
            The pool pays the supplier the advance. The buyer repays face value on the
            original date, and the difference is the LPs' yield.
          </p>
        </article>
      </div>
    </section>
  )
}
