import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { parseUnits } from 'viem'
import { CONTRACT, IS_CONFIGURED, NETWORK_NAME, send, settlementReceipt } from './api'
import { POOL, POOL_CONFIGURED, USDC, deposit, readPool, withdraw, explorer as baseExplorer, type PoolSnapshot } from './evm'
import type { Book, Buyer, Invoice, Receipt } from './types'
import { Arrow, Guilloche, Seal } from './art'
import { GradeBadge, StatusBadge, LiveDot } from './ui'
import { dateFrom, daysLeft, pct, shortAddr, statusLabel, usdc } from './format'
import { useRoute, navigate } from './router'

type Note = { tone: 'ok' | 'err'; text: string } | null

const TABS = [
  { key: 'market', label: 'Market', route: '/desk' },
  { key: 'buyers', label: 'Buyers', route: '/desk/buyers' },
  { key: 'pool', label: 'Liquidity', route: '/desk/pool' },
] as const

function Sheet({
  title,
  kicker,
  onClose,
  children,
  wide = false,
}: {
  title: string
  kicker: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" style={wide ? { width: 'min(820px, 100%)' } : undefined} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet__head">
          <div>
            <p>{kicker}</p>
            <h2>{title}</h2>
          </div>
          <button className="x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="sheet__body">{children}</div>
      </div>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  placeholder = '',
  hint,
  type = 'text',
  disabled = false,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  hint?: string
  type?: string
  disabled?: boolean
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint ? <small>{hint}</small> : null}
    </label>
  )
}

function Metric({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <dl className="stat">
      <dt>{label}</dt>
      <dd>
        {value}
        {unit ? <small>{unit}</small> : null}
      </dd>
    </dl>
  )
}

function useAct(refresh: () => Promise<void> | void) {
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState<Note>(null)
  const run = async (label: string, fn: () => Promise<{ ok: boolean; error?: string; hash: string; status: string }>) => {
    setBusy(label)
    setNote(null)
    try {
      const result = await fn()
      if (result.ok) {
        setNote({ tone: 'ok', text: label + ' finalized — ' + result.status })
        await refresh()
      } else {
        setNote({ tone: 'err', text: label + ' did not finalize: ' + (result.error || result.status) })
      }
    } catch (err) {
      setNote({ tone: 'err', text: String((err as Error)?.message ?? err) })
    } finally {
      setBusy('')
    }
  }
  return { busy, note, setNote, run }
}

function StageLine({ stage }: { stage: string }) {
  if (!stage) return null
  return (
    <p className="mono mt-16" style={{ fontSize: 9, letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>
      {stage}
    </p>
  )
}

function InvoiceSheet({
  invoice,
  buyers,
  account,
  owner,
  relayer,
  onClose,
  refresh,
}: {
  invoice: Invoice
  buyers: Buyer[]
  account: string
  owner: string
  relayer: string
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [receiptError, setReceiptError] = useState('')
  const [fundingTx, setFundingTx] = useState(invoice.funding_tx || '')
  const { busy, note, run } = useAct(refresh)
  const buyer = buyers.find((b) => b.buyer_id === invoice.buyer_id)
  const me = account.toLowerCase()
  const isOwner = me && me === owner.toLowerCase()
  const isRelayer = me && me === relayer.toLowerCase()
  const canRelay = isOwner || isRelayer
  const isBuyer = !!buyer && me === buyer.wallet.toLowerCase()
  const accepted = invoice.buyer_accepted_at > 0
  const eligible = ['APPROVED', 'FUNDED', 'LATE', 'REPAID', 'DEFAULTED'].includes(invoice.status)
  const baseTx = (invoice.funding_tx || fundingTx).trim()
  const hasBaseTx = /^0x[0-9a-fA-F]{64}$/.test(baseTx)

  useEffect(() => {
    let live = true
    setReceipt(null)
    setReceiptError('')
    if (!eligible) return
    settlementReceipt(invoice.invoice_id)
      .then((r) => live && setReceipt(r))
      .catch((e) => live && setReceiptError(String((e as Error)?.message ?? e)))
    return () => {
      live = false
    }
  }, [invoice.invoice_id, eligible])

  const due = daysLeft(invoice.due_at)
  return (
    <Sheet wide title={invoice.invoice_id} kicker={'Invoice · ' + statusLabel(invoice.status)} onClose={onClose}>
      <div className="spread" style={{ alignItems: 'flex-start', gap: 18 }}>
        <div>
          <p style={{ fontFamily: 'var(--font-display)', fontSize: 24, lineHeight: 1.15 }}>{invoice.description || 'Unlabelled receivable'}</p>
          <p className="mono mt-8" style={{ fontSize: 9, letterSpacing: '0.1em', color: 'var(--ink-3)' }}>
            {shortAddr(invoice.supplier)} → {invoice.buyer_id}
          </p>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <GradeBadge grade={invoice.grade} />
          <StatusBadge status={invoice.status} />
        </div>
      </div>

      <div className="quote">
        <div>Face value<b>{usdc(invoice.amount)} USDC</b></div>
        <div>Advance<b>{usdc(invoice.advance_amount)} USDC</b></div>
        <div>Discount<b>{pct(invoice.discount_bps)}</b></div>
      </div>

      <dl className="kv mt-24">
        <dt>buyer</dt>
        <dd>{buyer ? buyer.name + ' · ' + buyer.buyer_id : invoice.buyer_id}</dd>
        <dt>tenor</dt>
        <dd>{invoice.tenor_days} days{invoice.status === 'FUNDED' && due !== null ? ' · due in ' + due + 'd' : ''}</dd>
        <dt>due date</dt>
        <dd>{dateFrom(invoice.due_at)}</dd>
        <dt>wallet listed</dt>
        <dd>{invoice.wallet_listed ? 'Yes — paying address found on treasury page' : 'No — flagged in evidence'}</dd>
        <dt>confidence</dt>
        <dd>{invoice.confidence} / 100</dd>
        <dt>risk flags</dt>
        <dd>{invoice.risk_flags || 'none'}</dd>
        <dt>rationale</dt>
        <dd>{invoice.rationale || '—'}</dd>
        <dt>evidence set</dt>
        <dd className="mono" style={{ wordBreak: 'break-all' }} title={invoice.evidence_urls || undefined}>
          {invoice.evidence_hash ? invoice.evidence_hash.slice(0, 12) + '…' + invoice.evidence_hash.slice(-8) : '—'}
        </dd>
        <dt>declined because</dt>
        <dd>{invoice.declined_reason || '—'}</dd>
        <dt>funding tx</dt>
        <dd>{invoice.funding_tx ? <a className="link" style={{ borderBottom: 'none' }} href={baseExplorer(invoice.funding_tx)} target="_blank" rel="noreferrer">{shortAddr(invoice.funding_tx)} ↗</a> : '—'}</dd>
        <dt>buyer acceptance</dt>
        <dd>
          {accepted
            ? 'Accepted ' + dateFrom(invoice.buyer_accepted_at) + ' by ' + shortAddr(invoice.buyer_accepted_by)
            : invoice.status === 'APPROVED'
              ? 'Pending — the buyer must accept these exact terms before funding'
              : '—'}
        </dd>
        <dt>repayment</dt>
        <dd>
          {invoice.status !== 'REPAID'
            ? '—'
            : invoice.repayment_source === 'MANUAL'
              ? 'Manual closure · buyer credit neutral'
              : invoice.buyer_paid
                ? 'Buyer wallet paid · credit recorded'
                : 'Third party paid · buyer credit unchanged'}
        </dd>
      </dl>

      <div className="mt-24" style={{ borderTop: '1px solid var(--rule)', paddingTop: 18 }}>
        <div className="spread">
          <span className="eyebrow eyebrow--plain">Settlement receipt</span>
          {receipt ? (
            <button className="link" style={{ borderBottom: 'none', background: 'none', padding: 0 }} onClick={() => navigator.clipboard?.writeText(JSON.stringify(receipt, null, 2))}>
              Copy JSON
            </button>
          ) : null}
        </div>
        {receipt ? (
          <pre style={{ margin: '12px 0 0', overflow: 'auto', background: 'rgba(20,32,47,.05)', padding: 14, fontFamily: 'var(--font-mono)', fontSize: 11, lineHeight: 1.6 }}>
            {JSON.stringify(receipt, null, 2)}
          </pre>
        ) : (
          <p className="muted mt-8" style={{ fontSize: 12.5 }}>
            {eligible ? (receiptError || 'Reading receipt…') : 'A receipt exists once the bill is approved for funding.'}
          </p>
        )}
      </div>

      {canRelay && invoice.status === 'APPROVED' && !invoice.funding_tx ? (
        <div className="mt-16">
          <Field
            label="Base Sepolia pool transaction"
            value={fundingTx}
            onChange={setFundingTx}
            placeholder="0x…"
            hint="Paste the finalized pool funding transaction. The contract re-reads its Funded event; a bare transfer or a guessed hash is rejected."
          />
        </div>
      ) : null}

      {note ? <div className={'notice ' + (note.tone === 'ok' ? 'notice--ok' : 'notice--err')}>{note.text}</div> : null}
      <StageLine stage={busy} />

      <div className="sheet__foot">
        <span className="mono" style={{ fontSize: 8.5, letterSpacing: '0.14em', color: 'var(--ink-3)' }}>
          {isOwner ? 'Owner key connected' : isRelayer ? 'Relayer key connected' : isBuyer ? 'Buyer wallet connected' : 'Observer'}
        </span>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {['DRAFT', 'DECLINED'].includes(invoice.status) && invoice.attempts < 4 ? (
            <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Underwrite', () => send('underwrite', [invoice.invoice_id]))}>
              Underwrite <Arrow />
            </button>
          ) : null}
          {isBuyer && invoice.status === 'APPROVED' && !accepted ? (
            <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Accept invoice', () => send('accept_invoice', [invoice.invoice_id]))}>
              Accept invoice <Arrow />
            </button>
          ) : null}
          {canRelay && invoice.status === 'APPROVED' ? (
            hasBaseTx ? (
              <button className="btn btn--sm" disabled={!!busy} onClick={() => run('Record funding', () => send('record_funding', [invoice.invoice_id, baseTx]))}>
                Record funding <Arrow />
              </button>
            ) : (
              <button className="btn btn--sm" disabled title="A finalized Base Sepolia pool transaction is required first.">
                Record funding <Arrow />
              </button>
            )
          ) : null}
          {isOwner && ['FUNDED', 'LATE'].includes(invoice.status) ? (
            <button className="btn btn--sm btn--ghost" disabled={!!busy} onClick={() => run('Adjudicate default', () => send('adjudicate_default', [invoice.invoice_id]))}>
              Adjudicate default
            </button>
          ) : null}
          <button className="btn btn--sm btn--ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </Sheet>
  )
}

function BuyerSheet({
  buyer,
  invoices,
  account,
  owner,
  onClose,
  refresh,
}: {
  buyer: Buyer
  invoices: Invoice[]
  account: string
  owner: string
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const { busy, note, run } = useAct(refresh)
  const me = account.toLowerCase()
  const mine = me && me === buyer.wallet.toLowerCase()
  const isOwner = me && me === owner.toLowerCase()
  const open = invoices.filter((i) => i.buyer_id === buyer.buyer_id && ['FUNDED', 'LATE', 'APPROVED'].includes(i.status))

  return (
    <Sheet wide title={buyer.name} kicker={'Obligor · ' + buyer.buyer_id} onClose={onClose}>
      <div className="spread" style={{ alignItems: 'flex-start' }}>
        <div className="row">
          <GradeBadge grade={buyer.grade} />
          <span className={'badge ' + (buyer.status === 'ACTIVE' ? 'badge--a' : buyer.status === 'SUSPENDED' ? 'badge--d' : 'badge--ghost')}>{buyer.status}</span>
          {buyer.defaults > 0 ? <span className="badge badge--d">{buyer.defaults} default</span> : null}
        </div>
        <span className="mono" style={{ fontSize: 9, color: 'var(--ink-3)' }}>{shortAddr(buyer.wallet)}</span>
      </div>

      <div className="quote">
        <div>Limit<b>{usdc(buyer.limit, { compact: true })}</b></div>
        <div>Outstanding<b>{usdc(buyer.outstanding, { compact: true })}</b></div>
        <div>Available<b>{usdc(buyer.available, { compact: true })}</b></div>
      </div>

      <dl className="kv mt-24">
        <dt>treasury</dt>
        <dd><a className="link" style={{ borderBottom: 'none', wordBreak: 'break-all' }} href={buyer.treasury_url} target="_blank" rel="noreferrer">{buyer.treasury_url} ↗</a></dd>
        <dt>governance</dt>
        <dd>{buyer.governance_url ? <a className="link" style={{ borderBottom: 'none', wordBreak: 'break-all' }} href={buyer.governance_url} target="_blank" rel="noreferrer">{buyer.governance_url} ↗</a> : '—'}</dd>
        <dt>chain</dt>
        <dd>{buyer.chain}</dd>
        <dt>invoices</dt>
        <dd>{buyer.invoices} drawn · {buyer.repaid} repaid · {buyer.late} late</dd>
        <dt>lifetime</dt>
        <dd>{usdc(buyer.lifetime_advanced, { compact: true })} advanced · {usdc(buyer.lifetime_repaid, { compact: true })} repaid</dd>
        <dt>grade source</dt>
        <dd>{buyer.grade_source || 'not yet underwritten'}</dd>
        <dt>registered</dt>
        <dd>{dateFrom(buyer.registered_at)}</dd>
        <dt>note</dt>
        <dd>{buyer.note || '—'}</dd>
      </dl>

      {open.length ? (
        <div className="mt-24">
          <span className="eyebrow eyebrow--plain">Open paper</span>
          <div className="mt-8">
            {open.map((inv) => (
              <div className="pool__row" key={inv.invoice_id}>
                <span className="mono" style={{ fontSize: 10 }}>{inv.invoice_id}</span>
                <b>{usdc(inv.amount)} USDC · {statusLabel(inv.status)}</b>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {note ? <div className={'notice ' + (note.tone === 'ok' ? 'notice--ok' : 'notice--err')}>{note.text}</div> : null}
      <StageLine stage={busy} />

      <div className="sheet__foot">
        <span className="mono" style={{ fontSize: 8.5, letterSpacing: '0.14em', color: 'var(--ink-3)' }}>
          {mine ? 'This is your listing' : isOwner ? 'Owner key connected' : 'Observer'}
        </span>
        <div className="row">
          {buyer.status === 'PENDING' && (mine || isOwner) ? (
            <button
              className="btn btn--sm"
              disabled={!!busy}
              onClick={() =>
                run(mine ? 'Confirm buyer' : 'Verify buyer', () =>
                  mine ? send('confirm_buyer', [buyer.buyer_id]) : send('verify_buyer', [buyer.buyer_id, 'Verified from the Wesel desk']),
                )
              }
            >
              {mine ? 'Confirm listing' : 'Verify buyer'}
            </button>
          ) : null}
          {isOwner && buyer.status === 'ACTIVE' ? (
            <button className="btn btn--sm btn--ghost" disabled={!!busy} onClick={() => run('Suspend buyer', () => send('set_buyer_status', [buyer.buyer_id, 'SUSPENDED', 'Suspended from the Wesel desk']))}>
              Suspend
            </button>
          ) : null}
          <button className="btn btn--sm btn--ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </Sheet>
  )
}

function DrawForm({
  buyers,
  config,
  onClose,
  refresh,
}: {
  buyers: Buyer[]
  config: Book['config']
  onClose: () => void
  refresh: () => Promise<void>
}) {
  const active = buyers.filter((b) => b.status === 'ACTIVE')
  const [buyerId, setBuyerId] = useState(active[0]?.buyer_id ?? '')
  const [id, setId] = useState('INV-' + String(Date.now()).slice(-6))
  const [amount, setAmount] = useState('')
  const [tenor, setTenor] = useState('30')
  const [description, setDescription] = useState('')
  const [po, setPo] = useState('')
  const [delivery, setDelivery] = useState('')
  const { busy, note, run } = useAct(refresh)

  const min = usdc(config.min_invoice, { digits: 0 })
  const max = usdc(config.max_invoice, { digits: 0 })

  const submit = () => {
    let base = 0n
    try {
      base = parseUnits(amount.trim(), 6)
    } catch {
      return
    }
    return run('Draw bill', () =>
      send('create_invoice', [id.trim(), buyerId, base, BigInt(Number(tenor) || 0), description.trim(), po.trim(), delivery.trim()]),
    )
  }

  return (
    <Sheet title="Draw a bill" kicker="New receivable · create_invoice" onClose={onClose}>
      {!active.length ? (
        <div className="notice">
          No active buyer yet. Register one, then confirm it from the listed wallet before drawing paper against it.
        </div>
      ) : null}
      <label className="field">
        <span>Obligor</span>
        <select value={buyerId} onChange={(e) => setBuyerId(e.target.value)} disabled={!active.length}>
          {!active.length ? <option value="">No confirmed obligor</option> : null}
          {active.map((b) => (
            <option key={b.buyer_id} value={b.buyer_id}>
              {b.name} · {b.buyer_id} · {b.grade}
            </option>
          ))}
        </select>
        <small>Only buyers confirmed by their wallet can be financed.</small>
      </label>
      <div className="field-row">
        <Field label="Invoice id" value={id} onChange={setId} hint="3–48 chars, unique on-chain" />
        <Field label="Face value · USDC" value={amount} onChange={setAmount} placeholder={min + ' – ' + max} type="number" hint={'Min ' + min + ' · max ' + max} />
      </div>
      <div className="field-row">
        <Field label="Tenor · days" value={tenor} onChange={setTenor} type="number" hint={'7–' + config.max_tenor_days + ' days'} />
        <Field label="Description" value={description} onChange={setDescription} placeholder="Retainer · Q1 delivery" />
      </div>
      <Field label="Purchase order URL" value={po} onChange={setPo} placeholder="https://…" hint="Public evidence of the order." />
      <Field label="Delivery proof URL" value={delivery} onChange={setDelivery} placeholder="https://…" hint="Optional but strengthens the file." />
      {note ? <div className={'notice ' + (note.tone === 'ok' ? 'notice--ok' : 'notice--err')}>{note.text}</div> : null}
      <StageLine stage={busy} />
      <div className="sheet__foot">
        <span className="mono" style={{ fontSize: 8.5, letterSpacing: '0.14em', color: 'var(--ink-3)' }}>
          Signed by your connected wallet
        </span>
        <div className="row">
          <button className="btn btn--sm btn--ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn--sm" disabled={!active.length || !amount || !!busy} onClick={() => void submit()}>
            Create invoice <Arrow />
          </button>
        </div>
      </div>
    </Sheet>
  )
}

function BuyerForm({ onClose, refresh }: { onClose: () => void; refresh: () => Promise<void> }) {
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [treasury, setTreasury] = useState('')
  const [governance, setGovernance] = useState('')
  const [chain, setChain] = useState('base')
  const [wallet, setWallet] = useState('')
  const { busy, note, run } = useAct(refresh)
  return (
    <Sheet title="Register an obligor" kicker="New buyer · register_buyer" onClose={onClose}>
      <p style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>
        A listing is a proposal until the buyer's own wallet confirms it. Bring public evidence: a treasury page
        showing the paying address, and a governance page for context.
      </p>
      <div className="field-row">
        <Field label="Buyer id" value={id} onChange={setId} placeholder="dao-treasury" hint="Lowercase slug, 3–40 chars." />
        <Field label="Display name" value={name} onChange={setName} placeholder="Lido DAO" />
      </div>
      <Field label="Treasury URL" value={treasury} onChange={setTreasury} placeholder="https://…" hint="Must list the paying wallet." />
      <Field label="Governance URL" value={governance} onChange={setGovernance} placeholder="https://…" />
      <div className="field-row">
        <Field label="Chain" value={chain} onChange={setChain} placeholder="base" />
        <Field label="Paying wallet" value={wallet} onChange={setWallet} placeholder="0x…" />
      </div>
      {note ? <div className={'notice ' + (note.tone === 'ok' ? 'notice--ok' : 'notice--err')}>{note.text}</div> : null}
      <StageLine stage={busy} />
      <div className="sheet__foot">
        <span className="mono" style={{ fontSize: 8.5, letterSpacing: '0.14em', color: 'var(--ink-3)' }}>Status starts PENDING</span>
        <div className="row">
          <button className="btn btn--sm btn--ghost" onClick={onClose}>Cancel</button>
          <button
            className="btn btn--sm"
            disabled={!id || !name || !treasury || !wallet || !!busy}
            onClick={() => void run('Register buyer', () => send('register_buyer', [id.trim(), name.trim(), treasury.trim(), governance.trim(), chain.trim(), wallet.trim()]))}
          >
            Register <Arrow />
          </button>
        </div>
      </div>
    </Sheet>
  )
}

function PoolPanel({ account, onConnect }: { account: string; onConnect: () => Promise<void> | void }) {
  const [snap, setSnap] = useState<PoolSnapshot | null>(null)
  const [error, setError] = useState('')
  const [amount, setAmount] = useState('')
  const { busy, note, setNote, run } = useAct(async () => {
    setSnap(await readPool(account))
  })

  useEffect(() => {
    if (!POOL_CONFIGURED) return
    let live = true
    readPool(account)
      .then((s) => live && setSnap(s))
      .catch((e) => live && setError(String((e as Error)?.message ?? e)))
    return () => {
      live = false
    }
  }, [account])

  const act = async (kind: 'deposit' | 'withdraw') => {
    if (!account) {
      setNote({ tone: 'err', text: 'Connect a wallet on Base Sepolia first.' })
      return
    }
    await run(kind === 'deposit' ? 'Deposit' : 'Withdraw', async () => {
      const hash = kind === 'deposit' ? await deposit(account, amount) : await withdraw(account, amount)
      setAmount('')
      return { ok: true, hash, status: 'CONFIRMED' }
    })
  }

  if (!POOL_CONFIGURED) {
    return (
      <>
        <div className="pool">
          <div className="pool__main">
            <span className="eyebrow">Liquidity · Base</span>
            <h3 className="mt-16">The vault is not deployed for this instrument.</h3>
            <p className="pool__note">
              The credit book on Studionet is live and points at a pool address of zero. Until the USDC vault is
              deployed on Base Sepolia and registered with <span className="mono">set_pool()</span>, no advance
              can settle — and this page will not invent one.
            </p>
            <div className="pool__rows">
              <div className="pool__row"><span>Pool address</span><b>{shortAddr(POOL)}</b></div>
              <div className="pool__row"><span>USDC</span><b>{shortAddr(USDC)}</b></div>
              <div className="pool__row"><span>Settlement chain</span><b>Base Sepolia</b></div>
            </div>
          </div>
          <div className="pool__side">
            <Seal size={54} />
            <h3 className="mt-16" style={{ fontSize: 22 }}>What a depositor gets</h3>
            <p className="pool__note">
              An ERC-4626-style share in the book. Funding does not lift the share price; the spread is booked
              only when the bill is paid at face. Defaults write off book value, never face.
            </p>
            <ul className="pool__points">
              <li>Funding moves USDC, not the share price</li>
              <li>The spread is booked when the face is paid</li>
              <li>A default writes off the advance, never the face</li>
            </ul>
          </div>
        </div>
      </>
    )
  }

  const s = snap
  return (
    <div className="pool">
      <div className="pool__main">
        <div className="spread">
          <span className="eyebrow">Liquidity · Base</span>
          <LiveDot state={s ? 'live' : 'idle'} />
        </div>
        <div className="pool__price">
          {s ? s.sharePrice.toFixed(4) : '—'} <small>USDC / share</small>
        </div>
        <div className="pool__rows">
          <div className="pool__row"><span>Total assets</span><b>{s ? usdc(s.assets * 1e6) : '—'} USDC</b></div>
          <div className="pool__row"><span>Book value</span><b>{s ? usdc(s.book * 1e6) : '—'} USDC</b></div>
          <div className="pool__row"><span>Idle liquidity</span><b>{s ? usdc(s.idle * 1e6) : '—'} USDC</b></div>
          <div className="pool__row"><span>Funding</span><b>{s?.paused ? 'Paused' : 'Open'}</b></div>
        </div>
        {error ? <div className="notice notice--err">{error}</div> : null}
      </div>
      <div className="pool__side">
        <span className="eyebrow">Your position</span>
        <div className="pool__rows">
          <div className="pool__row"><span>Shares</span><b>{s ? usdc(s.userShares * 1e6) : '—'}</b></div>
          <div className="pool__row"><span>USDC balance</span><b>{s ? usdc(s.userUsdc * 1e6) : '—'}</b></div>
          <div className="pool__row"><span>Allowance</span><b>{s ? usdc(s.allowance * 1e6) : '—'}</b></div>
        </div>
        <Field label="Amount · USDC" value={amount} onChange={setAmount} placeholder="0.00" type="number" />
        <div className="pool__actions">
          <button className="btn btn--sm" disabled={!amount || !!busy} onClick={() => void act('deposit')}>Deposit</button>
          <button className="btn btn--sm btn--ghost" disabled={!amount || !!busy} onClick={() => void act('withdraw')}>Withdraw</button>
        </div>
        {!account ? <button className="link mt-16" style={{ background: 'none', borderBottom: 'none', padding: 0 }} onClick={() => void onConnect()}>Connect wallet <Arrow /></button> : null}
        {note ? <div className={'notice ' + (note.tone === 'ok' ? 'notice--ok' : 'notice--err')}>{note.text}</div> : null}
        <StageLine stage={busy} />
      </div>
    </div>
  )
}

export function Desk({
  book,
  loading,
  error,
  account,
  onConnect,
  refresh,
}: {
  book: Book | null
  loading: boolean
  error: string
  account: string
  onConnect: () => Promise<void> | void
  refresh: () => Promise<void>
}) {
  const route = useRoute()
  const tab = route.includes('/buyers') ? 'buyers' : route.includes('/pool') ? 'pool' : 'market'
  const [filter, setFilter] = useState('ALL')
  const [selectedInvoice, setSelectedInvoice] = useState<string>('')
  const [selectedBuyer, setSelectedBuyer] = useState<string>('')
  const [sheet, setSheet] = useState<'draw' | 'buyer' | null>(null)

  const invoices = book?.invoices ?? []
  const buyers = book?.buyers ?? []
  const config = book?.config

  const filtered = useMemo(() => {
    if (filter === 'ALL') return invoices
    if (filter === 'OPEN') return invoices.filter((i) => ['APPROVED', 'FUNDED', 'LATE'].includes(i.status))
    return invoices.filter((i) => i.status === filter)
  }, [invoices, filter])

  const avgDiscount = useMemo(() => {
    const funded = invoices.filter((i) => i.discount_bps > 0)
    if (!funded.length) return '—'
    return pct(Math.round(funded.reduce((sum, i) => sum + i.discount_bps, 0) / funded.length))
  }, [invoices])

  const invoice = invoices.find((i) => i.invoice_id === selectedInvoice)
  const buyer = buyers.find((b) => b.buyer_id === selectedBuyer)
  const stats = book?.stats

  return (
    <div className="desk">
      <div className="wrap">
        <div className="desk__head">
          <div>
            <span className="eyebrow">Desk · {NETWORK_NAME}</span>
            <h1>The book.</h1>
            <p>Receivables, obligors and liquidity — read straight from the instrument. No fixtures.</p>
          </div>
          <div className="desk__head-right">
            <span className="net"><LiveDot state={error ? 'offline' : book ? 'live' : 'idle'} />{error ? 'Offline' : loading ? 'Syncing' : 'Live'}</span>
            <a className="btn btn--sm btn--ghost" href={'https://explorer-studio.genlayer.com/address/' + CONTRACT} target="_blank" rel="noreferrer">Contract ↗</a>
            {tab === 'pool' && !POOL_CONFIGURED ? (
              <button className="btn btn--sm btn--ghost" disabled title="No USDC vault is deployed for this instrument">
                Vault not deployed
              </button>
            ) : (
              <button className="btn btn--sm" onClick={() => setSheet(tab === 'buyers' ? 'buyer' : 'draw')}>
                {tab === 'buyers' ? 'Register buyer' : tab === 'pool' ? 'Deposit' : 'Draw a bill'}
              </button>
            )}
          </div>
        </div>

        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => navigate(t.route)}>
              {t.label}
            </button>
          ))}
          <span className="tabs__spacer" />
          <span className="mono" style={{ fontSize: 9, letterSpacing: '0.12em', color: 'var(--ink-3)', alignSelf: 'center' }}>
            {IS_CONFIGURED ? shortAddr(CONTRACT) : 'not configured'}
          </span>
        </div>

        {error ? (
          <div className="offline">
            <strong>Cannot read the book.</strong>
            <span>{error}</span>
          </div>
        ) : null}

        <div className="stats">
          <Metric label="Advanced · USDC" value={stats ? usdc(stats.advance_volume, { compact: true }) : '—'} />
          <Metric label="Bills funded" value={stats ? String(stats.funded) : '—'} />
          <Metric label="Written off" value={stats ? usdc(stats.write_off_volume, { compact: true }) : '—'} />
          <Metric label="Avg discount" value={avgDiscount} />
        </div>

        {tab === 'market' ? (
          <section className="panel">
            <div className="panel__bar">
              <h2>Receivables</h2>
              <div className="filter">
                {['ALL', 'OPEN', 'APPROVED', 'REPAID', 'DECLINED'].map((f) => (
                  <button key={f} data-on={filter === f} onClick={() => setFilter(f)}>{f}</button>
                ))}
              </div>
            </div>
            {loading && !book ? (
              <div style={{ padding: '30px 0' }}><div className="skeleton" style={{ width: '60%' }} /><div className="skeleton mt-16" style={{ width: '80%' }} /></div>
            ) : filtered.length ? (
              <div className="table">
                <div className="thead">
                  <span>Paper</span><span>Obligor / supplier</span><span>Status</span><span style={{ textAlign: 'right' }}>Face</span><span>Due</span><span style={{ textAlign: 'right' }}>Discount</span>
                </div>
                {filtered.map((inv) => (
                  <button className="tr" key={inv.invoice_id} onClick={() => setSelectedInvoice(inv.invoice_id)}>
                    <span className="tr__id">{inv.invoice_id}</span>
                    <span className="tr__main">
                      <strong>{buyers.find((b) => b.buyer_id === inv.buyer_id)?.name ?? inv.buyer_id}</strong>
                      <span>{inv.description || shortAddr(inv.supplier)}</span>
                    </span>
                    <span className="tr__status"><StatusBadge status={inv.status} /></span>
                    <span className="tr__amount">{usdc(inv.amount)}<span>USDC</span></span>
                    <span className="tr__date tr__due">{dateFrom(inv.due_at)}<span>{inv.tenor_days} days</span></span>
                    <span className="tr__date" style={{ textAlign: 'right' }}>{inv.discount_bps ? pct(inv.discount_bps) : '—'}<span>{inv.grade ? 'grade ' + inv.grade : 'ungraded'}</span></span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="empty">
                <Guilloche size={120} seed={2} tone="ink" className="mx-auto" />
                <h3>No paper on the book.</h3>
                <p>Draw the first bill. It will be priced by consensus, then funded from the USDC pool on Base.</p>
                <button className="btn btn--sm" onClick={() => setSheet('draw')}>Draw a bill <Arrow /></button>
              </div>
            )}
          </section>
        ) : null}

        {tab === 'buyers' ? (
          <section className="panel">
            <div className="panel__bar">
              <h2>Obligors</h2>
              <span className="mono">{(stats?.buyers_confirmed ?? 0) + ' confirmed · ' + (stats?.buyers_registered ?? 0) + ' registered'}</span>
            </div>
            {buyers.length ? (
              <div className="buyers">
                {buyers.map((b) => (
                  <div className="buyer" key={b.buyer_id} onClick={() => setSelectedBuyer(b.buyer_id)}>
                    <div className="buyer__top">
                      <div>
                        <h3>{b.name}</h3>
                        <div className="buyer__id">{b.buyer_id} · {b.chain}</div>
                      </div>
                      <div className="row">
                        <GradeBadge grade={b.grade} />
                      </div>
                    </div>
                    <div className="buyer__meta">
                      <div><dt>Limit</dt><dd>{usdc(b.limit, { compact: true })}</dd></div>
                      <div><dt>Outstanding</dt><dd>{usdc(b.outstanding, { compact: true })}</dd></div>
                      <div><dt>Available</dt><dd>{usdc(b.available, { compact: true })}</dd></div>
                    </div>
                    <div className="buyer__flags">
                      <span className={'badge ' + (b.status === 'ACTIVE' ? 'badge--a' : b.status === 'SUSPENDED' ? 'badge--d' : 'badge--ghost')}>{b.status}</span>
                      {b.defaults ? <span className="badge badge--d">{b.defaults} default</span> : null}
                      {b.late ? <span className="badge badge--c">{b.late} late</span> : null}
                      <span className="badge badge--ghost">{b.invoices} bills</span>
                    </div>
                    <span className="buyer__more">Open file <Arrow /></span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">
                <Seal size={64} />
                <h3>No obligors listed.</h3>
                <p>Register a treasury with public books. Its wallet confirms the listing before any paper can be drawn.</p>
                <button className="btn btn--sm" onClick={() => setSheet('buyer')}>Register buyer <Arrow /></button>
              </div>
            )}
          </section>
        ) : null}

        {tab === 'pool' ? <PoolPanel account={account} onConnect={onConnect} /> : null}

        <div className="cta__serial desk__serial" style={{ marginTop: 42 }}>
          <span>Instrument · {CONTRACT ? shortAddr(CONTRACT) : 'not deployed'}</span>
          <span>Reads on Studionet · gasless writes</span>
        </div>
      </div>

      {invoice ? (
        <InvoiceSheet
          invoice={invoice}
          buyers={buyers}
          account={account}
          owner={config?.owner ?? ''}
          relayer={config?.relayer ?? ''}
          onClose={() => setSelectedInvoice('')}
          refresh={refresh}
        />
      ) : null}
      {buyer ? (
        <BuyerSheet
          buyer={buyer}
          invoices={invoices}
          account={account}
          owner={config?.owner ?? ''}
          onClose={() => setSelectedBuyer('')}
          refresh={refresh}
        />
      ) : null}
      {sheet === 'draw' && config ? <DrawForm buyers={buyers} config={config} onClose={() => setSheet(null)} refresh={refresh} /> : null}
      {sheet === 'buyer' ? <BuyerForm onClose={() => setSheet(null)} refresh={refresh} /> : null}
    </div>
  )
}