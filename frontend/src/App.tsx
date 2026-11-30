import { useCallback, useEffect, useState } from 'react'
import { IS_CONFIGURED, NETWORK_NAME, connectWallet, loadBook, silentAccount, shortAddr } from './api'
import type { Book } from './types'
import { useRoute, href } from './router'
import { Seal } from './art'
import { Atmosphere } from './atmosphere'

import { Landing } from './landing'
import { How } from './how'
import { Desk } from './desk'

function Masthead({ account, onConnect }: { account: string; onConnect: () => void }) {
  const route = useRoute()
  const current = route.startsWith('/desk') ? 'desk' : route.startsWith('/how') ? 'how' : 'home'
  return (
    <header className="masthead">
      <div className="wrap masthead__inner">
        <a className="brand" href="#/" aria-label="Wesel — home">
          <Seal size={38} className="brand__seal" />
          <span>
            <span className="brand__name">WESEL</span>
            <span className="brand__sub">BILL OF EXCHANGE</span>
          </span>
        </a>
        <nav className="nav" aria-label="Primary">
          <a href={href('/')} aria-current={current === 'home' ? 'page' : undefined}><span>01</span>Ledger</a>
          <a href={href('/how')} aria-current={current === 'how' ? 'page' : undefined}><span>02</span>Mechanism</a>
          <a href={href('/desk')} aria-current={current === 'desk' ? 'page' : undefined}><span>03</span>Desk</a>
        </nav>
        <div className="masthead__right">
          <span className="net">
            <i className="dot dot--live" />
            {NETWORK_NAME === 'studionet' ? 'Studionet' : NETWORK_NAME}
          </span>
          <button className="btn btn--sm btn--ghost" onClick={onConnect}>
            {account ? shortAddr(account) : 'Connect'}
          </button>
        </div>
      </div>
    </header>
  )
}

function Footer() {
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer__grid">
          <div className="footer__brand">
            <span className="eyebrow">Wesel · No. 001</span>
            <p>A bill of exchange for crypto-native trade. Underwritten in the open, settled in USDC on Base.</p>
          </div>
          <div>
            <h4>Instrument</h4>
            <ul>
              <li><a href={href('/how')}>Mechanism</a></li>
              <li><a href={href('/how')}>Underwriting</a></li>
              <li><a href={href('/how')}>Settlement</a></li>
            </ul>
          </div>
          <div>
            <h4>Desk</h4>
            <ul>
              <li><a href={href('/desk')}>Market</a></li>
              <li><a href={href('/desk/buyers')}>Buyers</a></li>
              <li><a href={href('/desk/pool')}>Liquidity</a></li>
            </ul>
          </div>
          <div>
            <h4>Network</h4>
            <ul>
              <li><a href="https://docs.genlayer.com" target="_blank" rel="noreferrer">GenLayer docs</a></li>
              <li><a href="https://sepolia.basescan.org" target="_blank" rel="noreferrer">Base Sepolia</a></li>
              <li><a href="https://github.com/dhozil" target="_blank" rel="noreferrer">Source</a></li>
            </ul>
          </div>
        </div>
        <div className="footer__bottom">
          <span>© 2026 Wesel — unaudited, testnet only</span>
          <span>Public evidence · agreed in consensus · paid in USDC</span>
        </div>
      </div>
    </footer>
  )
}

export default function App() {
  const route = useRoute()
  const [book, setBook] = useState<Book | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [account, setAccount] = useState('')

  const refresh = useCallback(async (quiet = false) => {
    if (!IS_CONFIGURED) {
      setError('No contract address is configured for this build.')
      setLoading(false)
      return
    }
    if (!quiet) setLoading(true)
    try {
      const next = await loadBook()
      setBook(next)
      setError('')
    } catch (err) {
      setError(String((err as Error)?.message ?? err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
    void silentAccount().then(setAccount)
    const tick = () => {
      if (document.visibilityState === 'visible') void refresh(true)
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh(true)
    }
    const id = window.setInterval(tick, 90_000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [route])

  const onConnect = useCallback(async () => {
    try {
      setAccount(await connectWallet())
    } catch (err) {
      window.alert(String((err as Error)?.message ?? err))
    }
  }, [])

  return (
    <>
      <Atmosphere />
      <Masthead account={account} onConnect={() => void onConnect()} />
      <main>
        {route.startsWith('/how') ? (
          <How config={book?.config ?? null} />
        ) : route.startsWith('/desk') ? (
          <Desk
            book={book}
            loading={loading}
            error={error}
            account={account}
            onConnect={onConnect}
            refresh={() => refresh(true)}
          />
        ) : (
          <Landing book={book} loading={loading} error={error} />
        )}
      </main>
      <Footer />
    </>
  )
}