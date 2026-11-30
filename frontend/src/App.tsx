import { useCallback, useEffect, useMemo, useState } from 'react'
import { Buyers, Hero, Market, Pool } from './views'
import { Chip, Field, Modal, Spinner } from './ui'
import {
  CONTRACT,
  DEMO_MODE,
  IS_CONFIGURED,
  NETWORK_NAME,
  connectWallet,
  read,
  send,
  type Stage,
} from './api'
import { POOL, POOL_CONFIGURED, deposit, readPool, withdraw } from './evm'
import { demoBuyers, demoConfig, demoInvoices, demoStats } from './demo'
import { dateFrom, download, pct, shortAddr, usdc } from './format'
import type { Buyer, Config, Invoice, PoolLike, Receipt, Stats } from './types'

const TABS = [
  { id: 'market', label: 'Market' },
  { id: 'buyers', label: 'Buyers' },
  { id: 'pool', label: 'Pool' },
] as const

type TabId = (typeof TABS)[number]['id']
type ToastTone = 'good' | 'bad' | 'warn'
type Toast = { id: number; text: string; tone: ToastTone }

const EMPTY_STATS: Stats = {
  buyers_registered: 0,
  buyers_confirmed: 0,
  invoices_created: 0,
  underwriting_attempts: 0,
  underwritten: 0,
  approved: 0,
  declined: 0,
  funded: 0,
  repaid: 0,
  repaid_manual: 0,
  defaulted: 0,
  kept_open: 0,
  advance_volume: 0,
  write_off_volume: 0,
}

const EMPTY_POOL: PoolLike = {
  assets: 0,
  book: 0,
  face: 0,
  idle: 0,
  supply: 0,
  sharePrice: 1,
  paused: false,
  userShares: 0,
  userUsdc: 0,
  allowance: 0,
}

function message(err: unknown) {
  const shape = err as { shortMessage?: string; message?: string }
  return shape?.shortMessage ?? shape?.message ?? String(err)
}

function stageText(stage: Stage, detail?: string) {
  if (stage === 'SIGNING') return 'Confirm in wallet'
  if (stage === 'SUBMITTED') return 'Submitted to GenLayer'
  if (stage === 'CONSENSUS') return 'Validators deciding'
  if (stage === 'FINALIZED') return 'Finalized'
  return detail ?? 'Working'
}

export default function App() {
  const [tab, setTab] = useState<TabId>('market')
  const [account, setAccount] = useState<string>()
  const [buyers, setBuyers] = useState<Buyer[]>(DEMO_MODE ? demoBuyers : [])
  const [invoices, setInvoices] = useState<Invoice[]>(DEMO_MODE ? demoInvoices : [])
  const [stats, setStats] = useState<Stats>(DEMO_MODE ? demoStats : EMPTY_STATS)
  const [config, setConfig] = useState<Config | null>(DEMO_MODE ? demoConfig : null)
  const [pool, setPool] = useState<PoolLike>(
    DEMO_MODE
      ? {
          ...EMPTY_POOL,
          assets: 412_000_000_000,
          book: 188_000_000_000,
          face: 194_000_000_000,
          idle: 224_000_000_000,
          supply: 408_000_000_000,
          userUsdc: 12_500_000_000,
        }
      : EMPTY_POOL,
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [modal, setModal] = useState<'invoice' | 'buyer' | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const toast = useCallback((text: string, tone: ToastTone = 'good') => {
    const id = Date.now() + Math.random()
    setToasts((current) => [...current, { id, text, tone }])
    window.setTimeout(() => {
      setToasts((current) => current.filter((entry) => entry.id !== id))
    }, 6_500)
  }, [])

  const refresh = useCallback(async () => {
    if (!IS_CONFIGURED || DEMO_MODE) return
    setLoading(true)
    try {
      const [nextBuyers, nextInvoices, nextStats, nextConfig] = await Promise.all([
        read<Buyer[]>('get_buyers', [50, 0]),
        read<Invoice[]>('get_invoices', ['ALL', 50, 0]),
        read<Stats>('get_stats'),
        read<Config>('get_config'),
      ])
      setBuyers(nextBuyers)
      setInvoices(nextInvoices)
      setStats(nextStats)
      setConfig(nextConfig)
      setError(null)
    } catch (err) {
      setError(message(err))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadPool = useCallback(async () => {
    if (DEMO_MODE) return
    try {
      setPool(await readPool(account))
    } catch {
      // A pool that is not deployed yet should not break the market screen.
    }
  }, [account])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    void loadPool()
  }, [loadPool])

  const selected = useMemo(
    () => invoices.find((invoice) => invoice.invoice_id === selectedId) ?? null,
    [invoices, selectedId],
  )

  const run = useCallback(
    async (label: string, task: () => Promise<void>) => {
      if (DEMO_MODE) {
        toast('Preview data — deploy the contract to transact.', 'warn')
        return
      }
      setBusy(label)
      try {
        await task()
        await refresh()
        await loadPool()
        toast(label + ' complete', 'good')
      } catch (err) {
        toast(message(err), 'bad')
      } finally {
        setBusy(null)
      }
    },
    [refresh, loadPool, toast],
  )

  const connect = useCallback(async () => {
    try {
      const next = await connectWallet()
      setAccount(next)
      toast('Wallet connected', 'good')
    } catch (err) {
      toast(message(err), 'bad')
    }
  }, [toast])

  // ------------------------------------------------------------------
  // GenLayer writes
  // ------------------------------------------------------------------
  const underwrite = (invoiceId: string) =>
    run('Underwriting', async () => {
      const result = await send('underwrite', [invoiceId], (stage, detail) =>
        setBusy(stageText(stage, detail)),
      )
      if (result.status !== 'FINALIZED') throw new Error('Consensus ended ' + result.status)
      if (result.execution === 'ERROR') throw new Error('The validators rejected this round')
    })

  const adjudicate = (invoiceId: string) =>
    run('Default review', async () => {
      const result = await send('adjudicate_default', [invoiceId], (stage, detail) =>
        setBusy(stageText(stage, detail)),
      )
      if (result.status !== 'FINALIZED') throw new Error('Consensus ended ' + result.status)
    })

  const resubmit = (invoiceId: string, note: string) =>
    run('Resubmission', async () => {
      await send('resubmit_invoice', [invoiceId, '', note])
    })

  const fund = (invoiceId: string, tx: string) =>
    run('Funding recorded', async () => {
      await send('record_funding', [invoiceId, tx])
    })

  const repay = (invoiceId: string, tx: string) =>
    run('Repayment recorded', async () => {
      await send('record_repayment', [invoiceId, tx])
    })

  const confirmBuyer = (buyerId: string) =>
    run('Buyer confirmed', async () => {
      await send('confirm_buyer', [buyerId])
    })

  const createInvoice = async (payload: {
    invoice_id: string
    buyer_id: string
    amount: number
    tenor_days: number
    description: string
    po_url: string
    delivery_url: string
  }) => {
    await run('Invoice created', async () => {
      await send('create_invoice', [
        payload.invoice_id,
        payload.buyer_id,
        payload.amount,
        payload.tenor_days,
        payload.description,
        payload.po_url,
        payload.delivery_url,
      ])
      setModal(null)
    })
  }

  const registerBuyer = async (payload: {
    buyer_id: string
    name: string
    treasury_url: string
    governance_url: string
    chain: string
    wallet: string
  }) => {
    await run('Buyer listed', async () => {
      await send('register_buyer', [
        payload.buyer_id,
        payload.name,
        payload.treasury_url,
        payload.governance_url,
        payload.chain,
        payload.wallet,
      ])
      setModal(null)
    })
  }

  const exportReceipt = (invoiceId: string) =>
    run('Receipt exported', async () => {
      const receipt = await read<Receipt>('settlement_receipt', [invoiceId])
      download(invoiceId + '.receipt.json', {
        ...receipt,
        pool: POOL,
        chain_id: 84532,
      })
    })

  // ------------------------------------------------------------------
  // Base writes
  // ------------------------------------------------------------------
  const onDeposit = (amount: string) => {
    if (!account) return
    void run('Deposit', async () => {
      await deposit(account, amount, (stage) => setBusy(stage))
    })
  }

  const onWithdraw = (shares: string) => {
    if (!account) return
    void run('Withdrawal', async () => {
      await withdraw(account, shares, (stage) => setBusy(stage))
    })
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__left">
          <a className="brand" href="#top" aria-label="Wesel home">
            <Mark />
            <span>Wesel</span>
          </a>
          <nav className="nav" aria-label="Sections">
            {TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={tab === entry.id ? 'nav__item is-on' : 'nav__item'}
                onClick={() => setTab(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </nav>
        </div>
        <div className="topbar__right">
          <span className="network">
            <span className="network__dot" />
            {NETWORK_NAME}
          </span>
          {DEMO_MODE ? <Chip tone="quiet">Preview</Chip> : null}
          {account ? (
            <span className="account">{shortAddr(account)}</span>
          ) : (
            <button type="button" className="btn btn--primary btn--sm" onClick={connect}>
              Connect
            </button>
          )}
        </div>
      </header>

      <main id="top">
        {config?.paused ? (
          <div className="banner">
            The desk is paused by the owner. Reads still work; writes will revert.
          </div>
        ) : null}
        {error ? (
          <div className="banner banner--bad">
            Could not read the contract: {error}{' '}
            <button type="button" className="linkish" onClick={() => void refresh()}>
              Retry
            </button>
          </div>
        ) : null}

        {tab === 'market' ? (
          <>
            <Hero
              stats={stats}
              poolAssets={POOL_CONFIGURED ? pool.assets : null}
              demo={DEMO_MODE}
              onPrimary={() => setModal('invoice')}
              onSecondary={() => setTab('pool')}
            />
            <Market
              invoices={invoices}
              buyers={buyers}
              loading={loading}
              onCreate={() => setModal('invoice')}
              onSelect={(invoice) => setSelectedId(invoice.invoice_id)}
            />
          </>
        ) : null}

        {tab === 'buyers' ? (
          <Buyers
            buyers={buyers}
            account={account}
            busy={Boolean(busy)}
            onRegister={() => setModal('buyer')}
            onConfirm={confirmBuyer}
          />
        ) : null}

        {tab === 'pool' ? (
          <Pool
            snapshot={pool}
            account={account}
            busy={Boolean(busy)}
            configured={POOL_CONFIGURED && !DEMO_MODE}
            onConnect={connect}
            onDeposit={onDeposit}
            onWithdraw={onWithdraw}
          />
        ) : null}
      </main>

      <footer className="footer">
        <div>
          <Mark />
          <p className="footer__claim">
            Receivables finance where the credit decision is a public, reproducible
            consensus round instead of a private spreadsheet.
          </p>
        </div>
        <div>
          <p className="footer__head">Protocol</p>
          <p>GenLayer Intelligent Contract · {CONTRACT ? shortAddr(CONTRACT) : 'not deployed'}</p>
          <p>USDC pool on Base Sepolia</p>
          <p>Attestor-signed settlement receipts</p>
        </div>
        <div>
          <p className="footer__head">Read the design</p>
          <p>docs/UNDERWRITING.md</p>
          <p>docs/SETTLEMENT.md</p>
          <p>docs/SECURITY.md</p>
        </div>
      </footer>

      <Modal
        open={modal === 'invoice'}
        title="Sell a receivable"
        eyebrow="Supplier"
        onClose={() => setModal(null)}
        wide
      >
        <InvoiceForm
          buyers={buyers}
          config={config}
          busy={Boolean(busy)}
          onSubmit={createInvoice}
        />
      </Modal>

      <Modal
        open={modal === 'buyer'}
        title="List a buyer"
        eyebrow="Credit file"
        onClose={() => setModal(null)}
        wide
      >
        <BuyerForm busy={Boolean(busy)} onSubmit={registerBuyer} />
      </Modal>

      {selected ? (
        <Drawer
          invoice={selected}
          buyer={buyers.find((buyer) => buyer.buyer_id === selected.buyer_id)}
          account={account}
          busy={Boolean(busy)}
          onClose={() => setSelectedId(null)}
          onUnderwrite={underwrite}
          onResubmit={resubmit}
          onFund={fund}
          onRepay={repay}
          onAdjudicate={adjudicate}
          onExport={exportReceipt}
        />
      ) : null}

      <div className="toasts" aria-live="polite">
        {toasts.map((entry) => (
          <div key={entry.id} className={'toast toast--' + entry.tone}>
            {entry.text}
          </div>
        ))}
      </div>

      {busy ? (
        <div className="busy" role="status">
          <Spinner />
          <span>{busy}</span>
        </div>
      ) : null}
    </div>
  )
}

function Mark() {
  return (
    <svg className="mark" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="1.5" width="21" height="21" rx="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6 18 18 6" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6 9v9h9" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function InvoiceForm({
  buyers,
  config,
  busy,
  onSubmit,
}: {
  buyers: Buyer[]
  config: Config | null
  busy: boolean
  onSubmit: (payload: {
    invoice_id: string
    buyer_id: string
    amount: number
    tenor_days: number
    description: string
    po_url: string
    delivery_url: string
  }) => Promise<void>
}) {
  const active = buyers.filter((buyer) => buyer.status === 'ACTIVE')
  const [buyerId, setBuyerId] = useState(active[0]?.buyer_id ?? '')
  const [invoiceId, setInvoiceId] = useState('inv-' + Math.random().toString(36).slice(2, 7))
  const [amount, setAmount] = useState('')
  const [tenor, setTenor] = useState('45')
  const [description, setDescription] = useState('')
  const [poUrl, setPoUrl] = useState('')
  const [deliveryUrl, setDeliveryUrl] = useState('')

  const min = (config?.min_invoice ?? 50_000_000) / 1e6
  const max = (config?.max_invoice ?? 250_000_000_000) / 1e6
  const maxTenor = config?.max_tenor_days ?? 180
  const valid =
    buyerId &&
    invoiceId.length >= 3 &&
    Number(amount) >= min &&
    Number(amount) <= max &&
    Number(tenor) >= 7 &&
    Number(tenor) <= maxTenor &&
    description.trim().length >= 12

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault()
        if (!valid) return
        void onSubmit({
          invoice_id: invoiceId,
          buyer_id: buyerId,
          amount: Math.round(Number(amount) * 1e6),
          tenor_days: Number(tenor),
          description: description.trim(),
          po_url: poUrl.trim(),
          delivery_url: deliveryUrl.trim(),
        })
      }}
    >
      <div className="form__grid">
        <Field label="Buyer" hint="Only buyers whose wallet confirmed a listing.">
          <select value={buyerId} onChange={(event) => setBuyerId(event.target.value)}>
            {active.length === 0 ? <option value="">No active buyer yet</option> : null}
            {active.map((buyer) => (
              <option key={buyer.buyer_id} value={buyer.buyer_id}>
                {buyer.name} · grade {buyer.grade}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Invoice reference" hint="Lower-case, unique. Becomes the on-chain key.">
          <input value={invoiceId} onChange={(event) => setInvoiceId(event.target.value)} />
        </Field>
        <Field label="Face value (USDC)" hint={'Between ' + min + ' and ' + max + ' USDC.'}>
          <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="42000" />
        </Field>
        <Field label="Tenor (days)" hint={'7 to ' + maxTenor + ' days.'}>
          <input inputMode="numeric" value={tenor} onChange={(event) => setTenor(event.target.value)} />
        </Field>
      </div>
      <Field label="What was delivered?" hint="At least 12 characters. This is what validators read.">
        <textarea
          rows={3}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Indexer migration and three months of managed operations."
        />
      </Field>
      <div className="form__grid">
        <Field label="Purchase order URL" hint="https only. Optional, but it helps.">
          <input value={poUrl} onChange={(event) => setPoUrl(event.target.value)} placeholder="https://…" />
        </Field>
        <Field label="Delivery evidence URL" hint="https only. Signed report, repo, or acceptance note.">
          <input value={deliveryUrl} onChange={(event) => setDeliveryUrl(event.target.value)} placeholder="https://…" />
        </Field>
      </div>
      <footer className="form__foot">
        <p className="fineprint">
          Underwriting reads public pages. It never moves money by itself: approval only
          sets a price and a limit.
        </p>
        <button type="submit" className="btn btn--primary" disabled={!valid || busy}>
          {busy ? 'Working…' : 'List for underwriting'}
        </button>
      </footer>
    </form>
  )
}

function BuyerForm({
  busy,
  onSubmit,
}: {
  busy: boolean
  onSubmit: (payload: {
    buyer_id: string
    name: string
    treasury_url: string
    governance_url: string
    chain: string
    wallet: string
  }) => Promise<void>
}) {
  const [form, setForm] = useState({
    buyer_id: '',
    name: '',
    treasury_url: '',
    governance_url: '',
    chain: 'base',
    wallet: '',
  })
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }))

  const valid =
    /^[a-z0-9][a-z0-9._-]{2,39}$/.test(form.buyer_id) &&
    form.name.trim().length >= 2 &&
    /^https:\/\//.test(form.treasury_url) &&
    /^0x[0-9a-fA-F]{40}$/.test(form.wallet)

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault()
        if (valid) void onSubmit(form)
      }}
    >
      <div className="form__grid">
        <Field label="Buyer id" hint="Lower-case slug, e.g. acme.">
          <input value={form.buyer_id} onChange={set('buyer_id')} placeholder="acme" />
        </Field>
        <Field label="Display name">
          <input value={form.name} onChange={set('name')} placeholder="Acme DAO" />
        </Field>
      </div>
      <Field label="Treasury page" hint="A public page that lists the buyer's wallet and balances.">
        <input value={form.treasury_url} onChange={set('treasury_url')} placeholder="https://…" />
      </Field>
      <Field label="Governance page" hint="Optional. Forum, Snapshot space, or proposal index.">
        <input value={form.governance_url} onChange={set('governance_url')} placeholder="https://…" />
      </Field>
      <div className="form__grid">
        <Field label="Chain">
          <input value={form.chain} onChange={set('chain')} />
        </Field>
        <Field label="Buyer wallet" hint="This wallet must confirm the listing before financing.">
          <input value={form.wallet} onChange={set('wallet')} placeholder="0x…" />
        </Field>
      </div>
      <footer className="form__foot">
        <p className="fineprint">
          Listing a buyer does not grant credit. The wallet confirms from its own address,
          and each invoice is still underwritten on its own evidence.
        </p>
        <button type="submit" className="btn btn--primary" disabled={!valid || busy}>
          {busy ? 'Working…' : 'List buyer'}
        </button>
      </footer>
    </form>
  )
}

function Drawer({
  invoice,
  buyer,
  account,
  busy,
  onClose,
  onUnderwrite,
  onResubmit,
  onFund,
  onRepay,
  onAdjudicate,
  onExport,
}: {
  invoice: Invoice
  buyer?: Buyer
  account?: string
  busy: boolean
  onClose: () => void
  onUnderwrite: (id: string) => void
  onResubmit: (id: string, note: string) => void
  onFund: (id: string, tx: string) => void
  onRepay: (id: string, tx: string) => void
  onAdjudicate: (id: string) => void
  onExport: (id: string) => void
}) {
  const [tx, setTx] = useState('')
  const [note, setNote] = useState('')
  const now = Math.floor(Date.now() / 1000)
  const open = invoice.status === 'FUNDED' || invoice.status === 'LATE'
  const pastGrace = invoice.due_at > 0 && now > invoice.due_at + (configGrace(invoice) ?? 7) * 86_400

  return (
    <div className="overlay overlay--drawer" onClick={onClose} role="presentation">
      <aside className="drawer" onClick={(event) => event.stopPropagation()} aria-label="Invoice detail">
        <header className="drawer__head">
          <div>
            <p className="eyebrow">{invoice.invoice_id}</p>
            <h2>{buyer?.name ?? invoice.buyer_id}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <div className="drawer__status">
          <Chip tone={invoice.status === 'DEFAULTED' || invoice.status === 'DECLINED' ? 'bad' : invoice.status === 'REPAID' ? 'quiet' : 'good'}>
            {invoice.status}
          </Chip>
          {invoice.grade ? <Chip tone="neutral">Grade {invoice.grade}</Chip> : null}
          {invoice.discount_bps ? <Chip tone="quiet">{pct(invoice.discount_bps)} discount</Chip> : null}
        </div>

        <div className="drawer__money">
          <div>
            <span>Face value</span>
            <strong className="mono">{usdc(invoice.amount)}</strong>
          </div>
          <div>
            <span>Advance</span>
            <strong className="mono">{invoice.advance_amount ? usdc(invoice.advance_amount) : '—'}</strong>
          </div>
          <div>
            <span>Supplier receives</span>
            <strong className="mono">{invoice.advance_amount ? usdc(invoice.advance_amount) : '—'}</strong>
          </div>
        </div>

        <p className="drawer__desc">{invoice.description}</p>

        <dl className="drawer__facts">
          <div>
            <dt>Tenor</dt>
            <dd>{invoice.tenor_days} days</dd>
          </div>
          <div>
            <dt>Created</dt>
            <dd>{dateFrom(invoice.created_at)}</dd>
          </div>
          <div>
            <dt>Due</dt>
            <dd>{invoice.due_at ? dateFrom(invoice.due_at) : 'on funding'}</dd>
          </div>
          <div>
            <dt>Confidence</dt>
            <dd>{invoice.confidence ? invoice.confidence + '/100' : '—'}</dd>
          </div>
          <div>
            <dt>Attempts</dt>
            <dd>
              {invoice.attempts} / 3 · {invoice.resubmissions} resubmissions
            </dd>
          </div>
          <div>
            <dt>Wallet on treasury page</dt>
            <dd>{invoice.wallet_listed ? 'yes' : 'not found'}</dd>
          </div>
        </dl>

        {invoice.rationale ? (
          <blockquote className="drawer__quote">{invoice.rationale}</blockquote>
        ) : null}

        {invoice.risk_flags ? (
          <div className="flags">
            {invoice.risk_flags.split(',').filter(Boolean).map((flag) => (
              <Chip key={flag} tone="quiet">
                {flag}
              </Chip>
            ))}
          </div>
        ) : null}

        {invoice.declined_reason ? (
          <p className="drawer__alert">Declined: {invoice.declined_reason}</p>
        ) : null}

        <div className="drawer__links">
          {invoice.po_url ? (
            <a href={invoice.po_url} target="_blank" rel="noreferrer">
              Purchase order ↗
            </a>
          ) : null}
          {invoice.delivery_url ? (
            <a href={invoice.delivery_url} target="_blank" rel="noreferrer">
              Delivery evidence ↗
            </a>
          ) : null}
          {buyer?.treasury_url ? (
            <a href={buyer.treasury_url} target="_blank" rel="noreferrer">
              Treasury ↗
            </a>
          ) : null}
        </div>

        <div className="drawer__actions">
          {(invoice.status === 'DRAFT' || invoice.status === 'DECLINED') && invoice.attempts < 3 ? (
            <>
              <button type="button" className="btn btn--primary btn--block" disabled={busy} onClick={() => onUnderwrite(invoice.invoice_id)}>
                {invoice.grade ? 'Underwrite again' : 'Start underwriting'}
              </button>
              {invoice.status === 'DECLINED' ? (
                <div className="inline-form">
                  <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="What changed? New evidence URL, context…" />
                  <button type="button" className="btn btn--ghost" disabled={busy || note.trim().length < 8} onClick={() => onResubmit(invoice.invoice_id, note)}>
                    Resubmit
                  </button>
                </div>
              ) : null}
            </>
          ) : null}

          {invoice.status === 'APPROVED' ? (
            <>
              <button type="button" className="btn btn--primary btn--block" disabled={busy} onClick={() => onExport(invoice.invoice_id)}>
                Export signed receipt
              </button>
              <div className="inline-form">
                <input value={tx} onChange={(event) => setTx(event.target.value)} placeholder="Funding tx hash (relayer)" />
                <button type="button" className="btn btn--ghost" disabled={busy || tx.length < 10} onClick={() => onFund(invoice.invoice_id, tx)}>
                  Mark funded
                </button>
              </div>
            </>
          ) : null}

          {open ? (
            <>
              <div className="inline-form">
                <input value={tx} onChange={(event) => setTx(event.target.value)} placeholder="Base tx hash of the USDC repayment" />
                <button type="button" className="btn btn--primary" disabled={busy || tx.length < 10} onClick={() => onRepay(invoice.invoice_id, tx)}>
                  Record repayment
                </button>
              </div>
              {pastGrace ? (
                <button type="button" className="btn btn--ghost btn--block" disabled={busy} onClick={() => onAdjudicate(invoice.invoice_id)}>
                  Review default
                </button>
              ) : null}
            </>
          ) : null}

          {invoice.status === 'REPAID' && invoice.repayment_tx ? (
            <a className="btn btn--ghost btn--block" href={'https://sepolia.basescan.org/tx/' + invoice.repayment_tx} target="_blank" rel="noreferrer">
              View settlement on BaseScan ↗
            </a>
          ) : null}

          {invoice.status === 'DEFAULTED' ? (
            <button type="button" className="btn btn--ghost btn--block" disabled={busy} onClick={() => onExport(invoice.invoice_id)}>
              Export loss receipt
            </button>
          ) : null}
        </div>

        <p className="drawer__foot">
          {account ? 'Connected as ' + shortAddr(account) : 'Connect a wallet to act on this invoice.'}
        </p>
      </aside>
    </div>
  )
}

function configGrace(invoice: Invoice) {
  return invoice.status === 'FUNDED' || invoice.status === 'LATE' ? 7 : 7
}
