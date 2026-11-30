import type { Config } from './types'
import { Arrow, Guilloche, Rule } from './art'
import { Reveal } from './ui'
import { usdc } from './format'
import { href } from './router'

export function How({ config }: { config: Config | null }) {
  const limits = config?.grade_limits
  const base = config?.base_discount_bps

  return (
    <>
      <section className="section" style={{ paddingBottom: 0 }}>
        <div className="wrap">
          <Reveal>
            <span className="eyebrow">Mechanism · No. 002</span>
            <h1
              style={{
                fontFamily: 'var(--font-display)',
                fontWeight: 500,
                fontSize: 'clamp(48px, 7vw, 94px)',
                lineHeight: 0.9,
                letterSpacing: '-0.035em',
                marginTop: 22,
                maxWidth: '15ch',
              }}
            >
              How a bill becomes <em style={{ color: 'var(--ink-2)', fontStyle: 'italic', fontWeight: 400 }}>USDC.</em>
            </h1>
            <p className="lede" style={{ maxWidth: '58ch', marginTop: 24, color: 'var(--ink-2)', fontSize: 16.5 }}>
              Wesel is two ledgers and one bridge between them. GenLayer holds the credit book and the
              underwriting verdict; a USDC pool on Base holds the money. A signed receipt is the only thing
              that crosses.
            </p>
          </Reveal>

          <Reveal className="flow" delay={120}>
            <svg className="flow__svg" viewBox="0 0 1000 360" role="img" aria-label="Fund and evidence flows between vendor, GenLayer, pool and buyer">
              <defs>
                <marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0 0 8 4 0 8z" fill="var(--brass)" />
                </marker>
                <marker id="ahb" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0 0 8 4 0 8z" fill="var(--usdc)" />
                </marker>
              </defs>
              <rect x="44" y="96" width="190" height="110" fill="none" stroke="var(--ink)" opacity=".5" />
              <text x="60" y="122" className="lbl">VENDOR</text>
              <text x="60" y="142" className="note">drawer · holds receivable</text>
              <path d="M60 160h120M60 172h88M60 184h104" stroke="var(--ink)" opacity=".25" />

              <rect x="390" y="40" width="220" height="222" fill="none" stroke="var(--ink)" opacity=".5" />
              <text x="408" y="66" className="lbl">GENLAYER</text>
              <text x="408" y="86" className="note">intelligent contract · credit book</text>
              <path d="M408 102h184" stroke="var(--rule-strong)" />
              {['register_buyer', 'create_invoice', 'underwrite', 'settlement_receipt'].map((m, i) => (
                <text x="408" y={128 + i * 22} key={m} style={{ fontFamily: 'var(--font-mono)', fontSize: 9, fill: 'var(--ink)', letterSpacing: '0.02em' }}>
                  {m}()
                </text>
              ))}
              <text x="408" y="238" style={{ fontFamily: 'var(--font-mono)', fontSize: 8, letterSpacing: '0.16em' }}>EVIDENCE · CONSENSUS · GRADE</text>

              <rect x="760" y="96" width="196" height="110" fill="none" stroke="var(--ink)" opacity=".5" />
              <text x="776" y="122" className="lbl">POOL · BASE</text>
              <text x="776" y="142" className="note">USDC · ERC-4626 shares</text>
              <path d="M776 160h120M776 172h88M776 184h104" stroke="var(--ink)" opacity=".25" />

              <rect x="760" y="266" width="196" height="58" fill="none" stroke="var(--ink)" opacity=".35" strokeDasharray="3 4" />
              <text x="776" y="290" className="lbl">BUYER</text>
              <text x="776" y="308" className="note">treasury · owes the face</text>

              <path d="M234 140h148" className="money" stroke="var(--brass)" strokeWidth="1.2" markerEnd="url(#ah)" />
              <text x="244" y="130" className="note">bill + evidence</text>
              <path d="M610 116h142" className="money" stroke="var(--brass)" strokeWidth="1.2" markerEnd="url(#ah)" />
              <text x="628" y="106" className="note">FUND receipt</text>
              <path d="M610 180h142" className="money" stroke="var(--brass)" strokeWidth="1.2" markerEnd="url(#ah)" />
              <text x="846" y="232" textAnchor="end" className="note">LOSS receipt</text>

              <path d="M856 262v-48" className="money" stroke="var(--brass)" strokeWidth="1.2" markerEnd="url(#ah)" />
              <text x="866" y="246" className="note">face at maturity</text>
              <path d="M810 266c-116 10-186-18-186-70" stroke="var(--usdc)" strokeWidth="1" strokeDasharray="3 4" fill="none" markerEnd="url(#ahb)" />
              <text x="690" y="230" style={{ fill: 'var(--usdc)' }}>repayment proof</text>

              <path d="M500 262v46h260" className="evidence" stroke="var(--usdc)" strokeWidth="1" strokeDasharray="3 4" fill="none" markerEnd="url(#ahb)" />
              <text x="512" y="324" className="note" style={{ fill: 'var(--usdc)' }}>public treasury · governance pages</text>

              <text x="40" y="26" style={{ fill: 'var(--ink)', fontSize: 9, letterSpacing: '0.22em' }}>FIG. 1 — TWO LEDGERS, ONE SIGNED RECEIPT</text>
            </svg>
            <div className="legend">
              <span><i /> Money · USDC</span>
              <span className="e"><i /> Evidence · public web</span>
              <span>Receipts · EIP-712, signed by the attestor</span>
            </div>
          </Reveal>

          <Reveal className="flow-mobile" delay={120}>
            <div className="flow-mobile__head">
              <span>FIG. 1 · TWO LEDGERS</span>
              <span>ONE SIGNED RECEIPT</span>
            </div>
            {[
              {
                no: '01',
                who: 'Vendor',
                title: 'Delivers the bill',
                body: 'Invoice, purchase order and delivery proof are hashed into one evidence set.',
              },
              {
                no: '02',
                who: 'GenLayer',
                title: 'Grades the buyer',
                body: 'Validators read the treasury and governance pages; the contract signs the receipt.',
              },
              {
                no: '03',
                who: 'Pool · Base',
                title: 'Advances the USDC',
                body: 'The pool pays the vendor at a discount and holds the receivable at book value.',
              },
              {
                no: '04',
                who: 'Buyer',
                title: 'Repays the face',
                body: 'Face value returns at maturity. A default becomes a bounded loss receipt, not a guess.',
              },
            ].map((node) => (
              <div className="flow-mobile__node" key={node.no}>
                <span className="flow-mobile__no">{node.no}</span>
                <div>
                  <span className="flow-mobile__who">{node.who}</span>
                  <b>{node.title}</b>
                  <p>{node.body}</p>
                </div>
              </div>
            ))}
            <div className="flow-mobile__legend">
              <span><i /> Money · USDC</span>
              <span className="e"><i /> Evidence · public web</span>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="section">
        <div className="wrap split">
          <Reveal>
            <span className="eyebrow">Sequence</span>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(34px,4vw,50px)', lineHeight: 1, marginTop: 18, fontWeight: 500 }}>
              Four calls, <em>one truth.</em>
            </h2>
            <p style={{ marginTop: 18, color: 'var(--ink-2)', fontSize: 14.5, maxWidth: '40ch' }}>
              Everything below is a method on the contract. Reads are free; writes settle on Studionet.
            </p>
            <div className="grades">
              {(['A', 'B', 'C', 'D'] as const).map((g) => (
                <div className="grade" key={g}>
                  <b>{g}</b>
                  <span>{limits ? usdc(limits[g], { compact: true }) : '—'} limit</span>
                  <em>{g === 'D' ? 'decline' : base ? base[g] + ' bps base' : '— bps base'}</em>
                </div>
              ))}
            </div>
            <p style={{ marginTop: 12, fontSize: 11.5, color: 'var(--ink-3)' }}>
              Base discount is annualised and scaled by tenor; the contract clamps the result between 30 and 1,800 bps.
            </p>
          </Reveal>

          <Reveal delay={100}>
            <ol style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: '1px solid var(--rule-strong)' }}>
              {[
                {
                  n: '01',
                  t: 'register_buyer',
                  d: 'Name, treasury URL, governance URL, chain and paying wallet. The buyer starts PENDING; the owner must confirm it before anything can be drawn.',
                  tag: 'write · owner',
                },
                {
                  n: '02',
                  t: 'underwrite',
                  d: 'Validators fetch both URLs, ask a model for a grade, a wallet-listed flag, confidence and flags, and must agree on the two deterministic facts. Caps are applied afterwards in plain Python.',
                  tag: 'nondet · consensus',
                },
                {
                  n: '03',
                  t: 'record_funding',
                  d: 'The pool pays the vendor on Base and reports the transaction. The contract verifies the USDC transfer and books the position at the advance amount.',
                  tag: 'write · relayer',
                },
                {
                  n: '04',
                  t: 'record_repayment',
                  d: 'The buyer pays face to the pool. The contract checks the transfer, emits a receipt, and the pool books the spread at maturity. Late bills wait out the grace period.',
                  tag: 'write · relayer',
                },
              ].map((row) => (
                <li key={row.n} style={{ display: 'grid', gridTemplateColumns: '48px 1fr', gap: 18, padding: '22px 0', borderBottom: '1px solid var(--rule)' }}>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--brass)', letterSpacing: '0.2em', paddingTop: 4 }}>{row.n}</span>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
                      <code style={{ fontFamily: 'var(--font-mono)', fontSize: 13.5 }}>{row.t}()</code>
                      <span className="mono" style={{ fontSize: 8, letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>{row.tag}</span>
                    </div>
                    <p style={{ marginTop: 8, fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>{row.d}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Reveal>
        </div>
      </section>

      <section className="section section--glass" style={{ borderTop: '1px solid var(--rule)', borderBottom: '1px solid var(--rule)' }}>
        <div className="wrap">
          <Reveal className="sec-head">
            <div className="sec-head__aside">
              <span className="eyebrow">Determinism</span>
              <p>The model proposes. The contract disposes.</p>
            </div>
            <div>
              <h2>What the validators <em>cannot</em> decide.</h2>
            </div>
          </Reveal>
          <div className="rules">
            {[
              {
                k: '01 · Wallet',
                h: 'An unlisted wallet is never better than C.',
                p: 'If the paying address does not appear on the treasury page, the grade is forced to C and the evidence flag is recorded — regardless of what the model said.',
              },
              {
                k: '02 · History',
                h: 'One prior default caps the grade at C.',
                p: 'Two or more defaults, a suspended buyer, or zero available capacity declines the bill outright. History lives on-chain, not in a prompt.',
              },
              {
                k: '03 · Utilisation',
                h: 'Half the limit used forces grade B.',
                p: 'Concentration is managed by the contract: outstanding above 50% of the buyer limit caps the grade at B and shrinks the advance.',
              },
              {
                k: '04 · Pricing',
                h: 'Discount is a formula, not a negotiation.',
                p: 'Base bps by grade, scaled linearly by tenor, clamped to 30–1,800 bps. The UI previews the same number through preview_quote().',
              },
            ].map((card, i) => (
              <Reveal className="rule-card" key={card.k} delay={i * 70} as="article">
                <h4>{card.k}</h4>
                <h3>{card.h}</h3>
                <p>{card.p}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap split split--settle">
          <Reveal className="prose">
            <span className="eyebrow">Settlement</span>
            <h2 style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(34px,4.2vw,54px)', lineHeight: 0.98, marginTop: 18, fontWeight: 500 }}>
              Default is an <em>accounting event,</em> not a surprise.
            </h2>
            <p style={{ marginTop: 22 }}>
              A bill that passes its due date plus the grace window can be adjudicated. The contract reads the
              chain, finds no repayment, marks the invoice <code>DEFAULTED</code> and emits a <code>LOSS</code>
              receipt whose <b>loss amount equals the advance</b> — the book value the pool actually paid.
            </p>
            <p>
              The pool writes that amount off against assets. Face value never enters the loss calculation,
              because face value was never an asset: it was the consideration the buyer still owes. Mixing the
              two is how receivables desks lie to themselves.
            </p>
            <h3>Why a signed receipt?</h3>
            <p>
              GenLayer does not execute Base transactions. It produces a deterministic, typed receipt —
              invoice, parties, face, advance, discount, tenor, due date — signed with EIP-712 by the attestor
              key. The pool verifies the signature and the nonce before moving a dollar. One signature, one
              funding; one signature, one write-off.
            </p>
          </Reveal>

          <Reveal delay={120}>
            <div className="specimen">
              <div className="spread">
                <span className="eyebrow eyebrow--plain">Loss receipt · specimen</span>
                <Guilloche size={92} seed={5} tone="light" />
              </div>
              <div className="kv" style={{ gridTemplateColumns: '110px 1fr', marginTop: 18 }}>
                <dt>schema</dt><dd className="mono">wesel.v1</dd>
                <dt>kind</dt><dd className="mono">LOSS</dd>
                <dt>invoice</dt><dd className="mono">INV-0007</dd>
                <dt>face</dt><dd className="mono">120,000.00 USDC</dd>
                <dt>advance</dt><dd className="mono">110,400.00 USDC</dd>
                <dt>loss_amount</dt><dd className="mono">110,400.00 USDC</dd>
                <dt>due_at</dt><dd className="mono">set at funding</dd>
                <dt>nonce</dt><dd className="mono">monotonic per invoice</dd>
              </div>
              <p style={{ marginTop: 18, fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.55 }}>
                Illustration of field shape only. Live values come from settlement_receipt(invoice_id).
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <Rule label="Trust boundaries" />
          <div className="rules" style={{ marginTop: 32 }}>
            {[
              { k: 'Owner', h: 'Can pause, configure, rotate keys.', p: 'Cannot move pool funds, mint receipts, or force an underwrite. Every privileged call is logged by the chain.' },
              { k: 'Attestor', h: 'Signs receipts after finality.', p: 'A hot key in this build. It can withhold a settlement but cannot forge amounts: the pool checks every field against its own book.' },
              { k: 'RPC', h: 'One Base endpoint for proofs.', p: 'Repayment checks read a single RPC. A lying endpoint could fake a transfer; production needs multiple providers and a challenge window.' },
              { k: 'This build', h: 'Unaudited, testnet, no real money.', p: 'No audit, no insurance, no legal wrapper. Read it as a working instrument, not a licensed desk.' },
            ].map((card, i) => (
              <Reveal className="rule-card" key={card.k} delay={i * 60} as="article">
                <h4>{card.k}</h4>
                <h3>{card.h}</h3>
                <p>{card.p}</p>
              </Reveal>
            ))}
          </div>
          <div className="cta__serial mt-32">
            <span>Mechanism · v1</span>
            <a className="link" href={href('/desk')} style={{ borderBottom: 'none' }}>
              Take it to the desk <Arrow />
            </a>
          </div>
        </div>
      </section>
    </>
  )
}