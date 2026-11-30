# Wesel

**Receivables finance where the credit decision is a GenLayer consensus round, not a private spreadsheet.**

A *wesel* is a bill of exchange: a written order to pay a fixed sum on a fixed date. This
project rebuilds that instrument for crypto-native vendors who invoice DAOs, foundations,
and protocols, and then wait ninety days to be paid.

Wesel buys the invoice. A USDC pool on Base advances the supplier today at a discount set
by the buyer's public on-chain and public-web credit evidence. The buyer repays face value
on the original due date. The difference is the pool's yield.

---

## The problem

A vendor delivers work to a DAO. The DAO is good for the money, but its treasury is a
multisig with a monthly governance cadence. The vendor has payroll next week and no
collateral to pledge. Two things are missing:

1. **A credit opinion.** Someone has to read the treasury, the governance history, and the
   payment record, and decide what this buyer's promise is worth. Today that is a human in
   a back office, or nobody at all.
2. **A settlement layer.** Even with an opinion, the money has to move against a signed
   commitment, and a default has to be provable.

GenLayer is the only chain where the first part can be *on-chain*: validators independently
fetch the same public pages and must agree on the same grade before a price exists. The
second part is ordinary EVM work: an EIP-712 receipt, a USDC transfer, a write-off bound to
the pool's book value.

## How a deal flows

```
supplier                GenLayer IC (wesel.py)                  Base (WeselPool.sol)
   |                             |                                        |
   |-- register_buyer ---------->|  listing, wallet must confirm          |
   |-- confirm_buyer ----------->|  (from the buyer's own wallet)         |
   |-- create_invoice ---------->|  hash + duplicate + self-deal guards   |
   |-- underwrite -------------->|  read treasury + governance,           |
   |                             |  LLM grades A-D, validators must agree |
   |                             |  deterministic caps + pricing apply    |
   |<-- APPROVED + advance ------|                                        |
   |                             |-- settlement_receipt (JSON) ---------->|  attestor signs
   |                                                                      |  EIP-712 Funding
   |<-------------------------- advance USDC (pool.fund) ----------------|
   |                             |                                        |
   |   ... tenor elapses, buyer pays face value in USDC ..................|
   |                             |<-- record_repayment(tx_hash) ----------|  RPC-verified
   |                             |    USDC Transfer log to the pool,      |
   |                             |    summing to at least face value      |
   |                             |                                        |
   |                             |    on default: adjudicate_default      |
   |                             |    -> LossReceipt -> writeOff ---------|
```

The supplier is paid at funding, not at maturity. The buyer's obligation is unchanged: it
still owes the full face value, on the original date, to the pool instead of the vendor.

## Why GenLayer is load-bearing

The underwriting evidence is the open web: a treasury page, a governance forum, a Snapshot
space. That is not something a Solidity oracle can read. It is exactly what an Intelligent
Contract is for.

- **Non-deterministic read, deterministic money.** Validators each fetch the pages and ask
  a model for a grade and one boolean (`wallet_listed`), and bind the result to the exact
  evidence URL set through a SHA-256 digest. They must agree on all three values exactly
  (`strict_eq`). Everything after that — caps, discount, limit checks, duplicate detection —
  is plain Python arithmetic that every node executes identically.
- **The model cannot move funds.** A grade only sets a price and a ceiling. A grade D
  declines. A wallet that is not listed on the treasury page is capped at C. Two prior
  defaults decline outright, no matter what the model says.
- **Defaults are adjudicated, not asserted.** `adjudicate_default` re-reads the buyer's
  public pages before writing the loss. A buyer that quietly paid gets `kept_open`; a buyer
  that defaulted twice gets suspended. The pool's write-off is bounded by the advance.

## Trust boundaries

Wesel does not ask you to trust a backend. It does ask you to trust a small, explicit set of
things, and the contracts enforce the rest:

- **Underwriting is evidence-bound.** Every validator fetches the treasury, governance and
  delivery pages itself. They compare the grade, the wallet-listing boolean, and a SHA-256
  digest of the exact URL set that entered the round. The leader's rationale and flags are
  stored for the desk, never used for pricing. A changed URL set cannot be replayed as the
  old approval.
- **Funding is receipt-verified.** The relayer submits the Base transaction hash; the
  contract re-reads that receipt and requires a successful USDC `Transfer` from the pool to
  the supplier of at least the stored advance. A relayer cannot invent a position, and the
  pool independently refuses to fund the same invoice twice.
- **Repayment requires a real transfer.** The contract sums USDC transfers into the pool and
  requires a successful receipt for every caller, including the owner. The owner-only
  `record_repayment_manual` path is stamped `MANUAL` and exists for RPC outages, not for
  routine settlement.
- **Defaults terminate.** Grace period, review cooldown, and a hard 180-day workout window
  mean a receivable cannot stay open forever. A write-off is bounded by the pool's book
  value, not the face value.
- **The UI distinguishes accepted from final.** A write is reported as successful only when
  the transaction is `FINALIZED` and the leader execution result is `SUCCESS`. Pending or
  accepted work remains visibly pending.

Deliberate trust assumptions: the owner can pause, set limits, rotate the relayer and
attestor, and point the book at a different pool/RPC; the attestor signs EIP-712 funding and
loss receipts; repayment proofs use one Base RPC. These are listed with their consequences in
[`docs/SECURITY.md`](docs/SECURITY.md). The pool charges no protocol fee, so there is no fee
withdrawal path to secure.
## Repository layout

```
wesel/
  contracts/
    wesel.py               GenLayer Intelligent Contract (underwriting, lifecycle, settlement)
    evm/WeselPool.sol      USDC pool: fund, repay, writeOff, LP shares (ERC-4626-style)
    evm/MockUSDC.sol       6-decimal test dollar
  tests/
    test_wesel.py          35 direct-mode tests (consensus, guards, settlement, defaults)
    evm/WeselPool.t.sol    21 Foundry tests (shares, receipts, replay, caps, write-off)
  script/Deploy.s.sol      Base Sepolia + local deploy script
  scripts/attest.mjs       reads settlement_receipt, signs EIP-712, optionally submits
  frontend/                React + Vite desk (market, buyers, pool)
    src/landing.tsx        editorial landing: live tape, parties, mechanism, vault
    src/how.tsx            the full mechanism, pricing table, settlement and failure modes
    src/desk.tsx           market / obligors / liquidity, sheets for every write
    src/hero.tsx           Three.js engraved USDC coin, pointer parallax, reduced-motion still
    src/styles.css         intaglio design system (paper, ink, brass, stamp red)
    scripts/deploy-genlayer.mjs  deploys the IC with explicit fee allocations
    scripts/live-adversarial.mjs replays the live rejection suite against an approved invoice
  docs/                    architecture, underwriting, settlement, security, live verification
```

## Quickstart

Prerequisites: Python 3.12, Node 20+, Foundry, and the GenLayer CLI.

### 1. Contract tests

```bash
cd wesel
python -m venv .venv && . .venv/Scripts/activate     # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python -m pytest tests -x -q
```

The tests run in `gltest` direct mode: no network, deterministic, about ten seconds.

### 2. Pool tests

```bash
forge test
```

### 3. Lint the Intelligent Contract

```bash
$env:PYTHONIOENCODING='utf-8'      # PowerShell; avoids a Unicode crash in the linter
genvm-lint check contracts/wesel.py
```

### 4. Deploy the pool (Base Sepolia)

```bash
export USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e
export ATTESTOR_ADDRESS=<your signer>
export DEPLOYER_PRIVATE_KEY=<key>
forge script script/Deploy.s.sol --rpc-url https://sepolia.base.org --broadcast
```

### 5. Deploy the Intelligent Contract

The CLI's default fee fields can revert on Studionet (`FeeValueMustBeNonZero`). The bundled
deploy script asks the RPC for an estimate and passes the distribution, allocations, and
`feeValue` explicitly:

```bash
cd frontend
npm install
$env:GENLAYER_KEY='0x…'                       # funded Studionet key
node scripts/deploy-genlayer.mjs \
  --pool 0x0000000000000000000000000000000000000000 \
  --rpc https://sepolia.base.org \
  --usdc 0x036CbD53842c5426634e7929541eC2318f3dCF7e
```

It prints the contract address and the transaction hash. The same values can be passed to
`genlayer deploy --contract contracts/wesel.py --args …` if the CLI accepts the fee flags
in your version.

### 6. Run the desk

```bash
cd frontend
npm install
cp .env.example .env      # set VITE_CONTRACT_ADDRESS and, when live, VITE_POOL_ADDRESS
npm run dev               # http://localhost:5174   (PowerShell: Copy-Item .env.example .env)
```

The frontend has **no demo mode and no fixtures**. Every number, buyer, invoice, grade and
configuration limit is read from `get_config`, `get_stats`, `get_buyers` and `get_invoices`;
when the book is empty the pages show designed empty states, and when the RPC is down they
say so instead of inventing data. Reads are throttled to three concurrent calls and retried
once on a transient RPC error.

## Live deployment (Studionet)

| Item | Value |
| --- | --- |
| Contract | [`0x249eB0Eb4231321b614a35ED797a44dd4eF72001`](https://explorer-studio.genlayer.com/address/0x249eB0Eb4231321b614a35ED797a44dd4eF72001) |
| Deploy tx | `0xea748a6ae0488f32f154ce6dd2482f8df7a742d9db24c83c8dc53c0bf75d0e7e` (FINALIZED) |
| Owner / deployer | `0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0` |
| Relayer | same account |
| Pool | [`0xaac665b2410ce6ed760c5c1b7a236e590a5021dc`](https://sepolia.basescan.org/address/0xaac665b2410ce6ed760c5c1b7a236e590a5021dc) |
| Pool deploy tx | `0x0d2f2bf94030c690f2ee3e240d0831f15de546d1c0227f33865c0c0d98d8a68d` |
| Attestor | `0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0` |
| USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| Base RPC | `https://sepolia.base.org` |

The credit book is live. It carries two labelled integration buyers, `Integration Buyer A` and
`Integration Buyer B`, and three real invoices: two approved (100 and 101 USDC) and one 20 USDC
receivable that was funded at 19.65 and repaid at face. The 20 USDC invoice was created while
the invoice floor was temporarily lowered to 10 for the integration run; the floor is back at 50.
These are on-chain rows created by the live test, not fixtures, and they give the read paths and
the desk a stable target. The liquidity tab reads the vault directly: share price 1.0178,
`totalAssets` 20 USDC, `totalBook` 0, with 19.65 shares held by the deployer.

To draw a normal bill, the vault needs more Base Sepolia USDC: send it to
`0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0` (Circle's faucet issues it), deposit from the
Liquidity tab, then register a buyer and draw a bill. Funding is only accepted once
`record_funding` can see the vault's USDC transfer.

### Live verification

On 30 November 2026 the deployed pair was exercised directly: nine read methods, the full IC
write surface (registration, activation, evidence refresh, suspension, invoice creation,
resubmission, underwriting, funding, repayment, pause, relayer, pool wiring, and configuration),
and eleven adversarial submissions that were mined and rolled back by the contracts. Three
underwriting rounds returned `APPROVED` at grade C.

The Base pool then ran a complete money cycle: 20 USDC deposited, a 20 USDC invoice funded with
19.65 USDC, and the position repaid at face for a 0.35 USDC discount. The IC accepted both
legs only after re-reading the Base receipts. The full transaction table, observed values, and
the one deliberate limitation of that repayment are in
[`docs/VERIFICATION.md`](docs/VERIFICATION.md).

The adversarial set covers a paused book, a second underwrite, a wrong buyer wallet, repayment
and default on an unfunded invoice, a fake Base receipt, a real Base receipt with no USDC
transfer, duplicate fingerprints, amount bounds, self-financing, and an unknown config key. A
successful write-off and a buyer-paid (rather than LP-funded) repayment remain Foundry-only;
the 21 Foundry tests cover both.

## Parameters

| Knob | Value | Where |
| --- | --- | --- |
| Invoice range | 50 – 250,000 USDC | `config.min_invoice`, `config.max_invoice` |
| Tenor | 7 – 180 days | `config.min_tenor_days`, `config.max_tenor_days` |
| Base discount, per 30 days | A 45 bps · B 90 bps · C 175 bps · D 0 | `BASE_DISCOUNT_BPS` |
| Discount bounds | clamped to 30 – 1,800 bps | `_discount_bps` |
| Buyer limits | A 750k · B 250k · C 75k · D 0 | `GRADE_LIMIT` |
| Default surcharge | +120 bps | `DEFAULTER_LOAD_BPS` |
| Clean record rebate | -20 bps after 3 repaid | `RELIABLE_DISCOUNT_BPS` |
| Underwriting attempts | 3 per invoice | `MAX_ATTEMPTS` |
| Resubmissions | 2 per invoice | `MAX_RESUBMISSIONS` |
| Grace period | 7 days after due | `GRACE_DAYS` |
| Default cooldown | 7 days between adjudications | `DEFAULT_COOLDOWN_SECONDS` |

Pricing is arithmetic, not judgement: `discount = base x tenor / 30`, clamped, then adjusted
for record, and `advance = face - face x discount / 10,000`. A 42,000 USDC invoice at 45 days
for a grade B buyer advances **41,433 USDC** (135 bps). The pool earns 567 USDC in 45 days,
about 11% annualised on capital actually at work.

## Deploy and settle a demo deal

1. `register_buyer` for a DAO with a public treasury page (a Snapshot space plus a treasury
   dashboard URL, for example).
2. Connect as that buyer's wallet and call `confirm_buyer`.
3. `create_invoice` as the supplier: 42,000 USDC face, 45-day tenor, PO and delivery URLs.
4. `underwrite`. Watch the validators fetch. Approved invoices carry a grade, a discount,
   and a `due_at`.
5. Run `node scripts/attest.mjs <receipt.json> --send`. The attestor signs the EIP-712
   Funding receipt and calls `pool.fund`, which transfers the advance to the supplier.
6. On the due date the buyer transfers face value to the pool and calls
   `record_repayment(<tx_hash>)`. The contract reads the Base receipt and checks that USDC
   `Transfer` logs emitted by the configured token paid the pool at least the face value. The
   payer is deliberately unconstrained: a grants committee or an operations wallet can settle
   the invoice, because the money only has to arrive.
7. If the buyer never pays, anyone can call `adjudicate_default` after the grace period.
   GenLayer re-reads the evidence. A confirmed default produces a `LossReceipt`, and the
   attestor calls `writeOff` to move the position out of the pool's book at cost — never at
   face value.

## What is deliberately not here

- **No collateral and no recourse.** This is unsecured trade credit. The grade is a
  probability, not a guarantee; the pool absorbs losses and prices them.
- **No fiat rails.** USDC in, USDC out. Off-ramping is the supplier's business.
- **No secondary market.** Positions are not transferable; that is a v2 concern.
- **The attestor is a trusted relayer today.** The production path is an Intelligent
  Contract emitting to Base via `gl.evm.contract_interface.emit()` on finality, with the
  attestor kept only as a fallback. See `docs/SETTLEMENT.md`.

## Documentation

| Document | Contents |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, state machine, storage, consensus boundary |
| [docs/UNDERWRITING.md](docs/UNDERWRITING.md) | Evidence, prompt, grades, caps, worked pricing |
| [docs/SETTLEMENT.md](docs/SETTLEMENT.md) | Funding, RPC repayment proofs, defaults, EIP-712 |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, invariants, production checklist |
| [information_needed.md](information_needed.md) | What a real deployment still needs |

## Frontend

Routes are hash-based so the build works on any static host:

| Route | Page |
| --- | --- |
| `#/` | Landing: 3D engraved USDC coin, live book tape, the three parties, the four movements, the dark consensus band, CTA |
| `#/how` | Mechanism: two-ledger flow figure, live grade table and pricing, method sequence, settlement vs write-off, specimen loss receipt, trust boundaries |
| `#/desk` | Market: book stats, filterable receivables, invoice sheet, underwrite / fund / adjudicate actions |
| `#/desk/buyers` | Obligors: registration, wallet confirmation, verification, suspension |
| `#/desk/pool` | Liquidity: live Base reads, ERC-4626-style deposit and withdraw, or a clear unconfigured-vault state |

The visual system is a banknote: warm paper, intaglio ink, brass rules, stamp red, Bodoni Moda
display type, Instrument Sans text, JetBrains Mono for evidence and addresses, procedural
guilloche rosettes, engraved hairline rules. Motion is CSS-only except for the Three.js coin
(canvas textures, pointer parallax, pause when hidden, a static frame under
`prefers-reduced-motion`). Fonts are bundled from `@fontsource`, not fetched at runtime.

## Status

Contracts and tests are complete and green (35 Python, 21 Foundry). The Intelligent Contract
and the Base pool are deployed on testnets, and the deployed pair has been exercised live on
both chains: reads, writes, adversarial rollbacks, and a full 20 USDC deposit → fund → repay
cycle ([`docs/VERIFICATION.md`](docs/VERIFICATION.md)). The pool holds 20 USDC and no open
position; write-off remains Foundry-only. The frontend builds cleanly and reads the contracts
directly. Nothing here is audited. Do not point real money at it.
