<div align="center">

# W E S E L

### Sell the wait. Keep the work.

Receivables finance where the credit decision is a **GenLayer consensus round**,
and the money moves as **USDC on Base**.

[![GenLayer Studionet](https://img.shields.io/badge/GenLayer-Studionet-6cadff?style=flat-square)](https://explorer-studio.genlayer.com/address/0x249eB0Eb4231321b614a35ED797a44dd4eF72001)
[![Base Sepolia](https://img.shields.io/badge/Base-Sepolia-0052ff?style=flat-square)](https://sepolia.basescan.org/address/0xaac665b2410ce6ed760c5c1b7a236e590a5021dc)
[![Python tests](https://img.shields.io/badge/python_tests-35_passing-3f8f63?style=flat-square)](tests/test_wesel.py)
[![Foundry tests](https://img.shields.io/badge/foundry_tests-21_passing-9d7b3c?style=flat-square)](tests/evm/WeselPool.t.sol)
[![status](https://img.shields.io/badge/status-unaudited_testnet-e07a6a?style=flat-square)](#status)

<sub>An on-chain bill of exchange for vendors who cannot wait ninety days for a DAO to pay.</sub>

</div>

![Wesel landing page: an engraved USDC coin on a dark guilloche field](docs/assets/landing.jpg)

> [!IMPORTANT]
> This is a working testnet instrument, not a fund. The contracts are unaudited, the credit
> book is on Studionet, and the liquidity pool is on Base Sepolia. Do not point real money at it.

## At a glance

| | |
| --- | --- |
| **Instrument** | A bill of exchange: a supplier delivers work now, a buyer owes face value later. |
| **What Wesel does** | Advances USDC against that bill today, at a discount priced from public credit evidence. |
| **Credit decision** | GenLayer validators read the buyer’s treasury, governance and payment pages, then agree on grade A–D. |
| **Settlement** | EIP-712 funding and loss receipts; USDC transfers verified against Base receipts. |
| **Collateral** | None. This is unsecured trade credit; the pool prices and absorbs the risk. |
| **Today** | 35 Python tests, 21 Foundry tests, a live book on Studionet and a live pool on Base Sepolia. |

## The thesis

A vendor delivers work to a DAO. The DAO is good for the money, but its treasury is a
multisig with a monthly governance cadence. The vendor has payroll next week and no
collateral to pledge. Two things are missing: **a credit opinion** and **a settlement layer**.

GenLayer makes the first part on-chain. Validators independently fetch the same public pages
and must agree on the same grade, wallet flag and evidence digest before a price exists.
Base makes the second part ordinary EVM work: a signed receipt, a USDC transfer, a write-off
bounded by the pool’s book value.

## How a bill moves

```mermaid
flowchart LR
  V["Vendor / supplier"] -->|"invoice + delivery evidence"| IC["GenLayer IC<br/>wesel.py"]
  B["Buyer / DAO"] -->|"treasury + governance URLs"| IC
  IC -->|"grade + EIP-712 funding receipt"| R["Attestor / relayer"]
  R -->|"pool.fund"| P["WeselPool<br/>Base Sepolia"]
  P -->|"advance USDC"| V
  B -->|"face value at maturity"| P
  P -.->|"repayment tx hash"| IC
  IC -->|"loss receipt on default"| R
  R -->|"writeOff at book value"| P
```

The supplier is paid at funding, not at maturity. The buyer’s obligation is unchanged: it
still owes the full face value on the original date — now to the pool instead of the vendor.

## Why GenLayer is load-bearing

- **Non-deterministic read, deterministic money.** Validators fetch the evidence and ask a
  model for a grade and one boolean (`wallet_listed`), bound to the exact URL set through a
  SHA-256 digest. They must agree on all three values exactly (`strict_eq`). Caps, discount,
  limit checks and duplicate detection are plain Python that every node executes identically.
- **The model cannot move funds.** A grade only sets a price and a ceiling. Grade D declines.
  An unlisted wallet is capped at C. Two prior defaults decline outright, regardless of what
  the model says.
- **Defaults are adjudicated, not asserted.** `adjudicate_default` re-reads the buyer’s public
  pages. A buyer that quietly paid gets `kept_open`; a repeat defaulter is suspended. The
  write-off is bounded by the advance, never by face value.
- **The UI does not rehearse success.** A write is only reported as successful when the
  transaction is `FINALIZED` and the leader result is `SUCCESS`. Pending stays pending.

## Live on testnet

**Frontend:** [wesel.vercel.app](https://wesel.vercel.app)

| Component | Address | Network |
| --- | --- | --- |
| Credit book | [`0x249eB0Eb4231321b614a35ED797a44dd4eF72001`](https://explorer-studio.genlayer.com/address/0x249eB0Eb4231321b614a35ED797a44dd4eF72001) | GenLayer Studionet (`61999`) |
| Liquidity pool | [`0xaac665b2410ce6ed760c5c1b7a236e590a5021dc`](https://sepolia.basescan.org/address/0xaac665b2410ce6ed760c5c1b7a236e590a5021dc) | Base Sepolia (`84532`) |
| Owner / relayer / attestor | [`0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0`](https://sepolia.basescan.org/address/0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0) | both chains |
| USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | Base Sepolia |
| IC deploy tx | `0xea748a6ae0488f32f154ce6dd2482f8df7a742d9db24c83c8dc53c0bf75d0e7e` | `FINALIZED` |
| Pool deploy tx | `0x0d2f2bf94030c690f2ee3e240d0831f15de546d1c0227f33865c0c0d98d8a68d` | success |

The book currently carries **3 registered buyers, 5 invoices, 2 funded positions**. The latest
10 USDC, 7-day invoice advanced **9.96 USDC** at a 40 bps discount and was repaid at face by
the buyer's own Base Sepolia wallet. The earlier 20 USDC position advanced 19.65 USDC at 175 bps
and settled at face; together they leave **0.39 USDC** of pool yield. The liquidity tab reads the
vault directly: share price **1.0198**, `totalAssets` **20.04 USDC**, `totalSupply` **19.65**,
`totalBook` **0**.

Both sides are separate keys, not the same test address: seller `0x99bF…5Db3` created and
underwrote the invoice; buyer `0x0Eb9…44bc` confirmed its own registration, approved USDC and
called `repay`; the owner only relayed the funding mirror. The buyer paid 10 USDC and its balance
fell from 14.90 to 4.90; the pool received the face value. The underwriting evidence was the
labelled `example.com` test fixture, so the model returned grade C with explicit
`PLACEHOLDER_EVIDENCE` flags. The full provenance and every transaction hash live in
[`docs/VERIFICATION.md`](docs/VERIFICATION.md).

## The desk

The frontend is not a dashboard wrapper around fake JSON. Every figure, buyer, invoice, grade
and limit is read from `get_config`, `get_stats`, `get_buyers` and `get_invoices`. Empty books
show designed empty states; a failed RPC says it is offline instead of inventing a number.

| Route | What it is for |
| --- | --- |
| `#/` | Landing: the engraved USDC coin, live book tape, the three parties, four movements, consensus, CTA |
| `#/how` | Mechanism: two-ledger flow, live grade table, method sequence, settlement vs write-off, loss-receipt specimen |
| `#/desk` | Market: book stats, filterable receivables, invoice sheet, underwrite / fund / adjudicate |
| `#/desk/buyers` | Obligors: registration, wallet confirmation, verification, suspension |
| `#/desk/pool` | Liquidity: live Base reads, ERC-4626-style deposit and withdraw, or a clear unconfigured-vault state |

![Wesel desk: live liquidity position on Base Sepolia](docs/assets/desk.jpg)

## Architecture

| Layer | File | Responsibility |
| --- | --- | --- |
| Credit book | [`contracts/wesel.py`](contracts/wesel.py) | Buyer registry, evidence-bound underwriting, invoice lifecycle, EIP-712 receipts, default adjudication |
| Liquidity | [`contracts/evm/WeselPool.sol`](contracts/evm/WeselPool.sol) | USDC pool, ERC-4626-style shares, `fund`, `repay`, `writeOff`, replay protection |
| Attestor | [`scripts/attest.mjs`](scripts/attest.mjs) | Reads a settlement receipt, signs EIP-712, optionally submits the Base transaction |
| Desk | [`frontend/`](frontend) | React 19 + Vite 7 + TypeScript, viem, genlayer-js, Three.js |

```text
wesel/
├─ contracts/            wesel.py · evm/WeselPool.sol · evm/MockUSDC.sol
├─ tests/                35 direct-mode Python tests · 21 Foundry tests
├─ scripts/              attest.mjs · deploy helpers · live adversarial replay
├─ frontend/             landing · mechanism · desk · 3D coin · design system
├─ docs/                 architecture · underwriting · settlement · security · verification
└─ script/Deploy.s.sol   Base Sepolia + local pool deployment
```

## Quickstart

**Prerequisites:** Python 3.12, Node 20+, Foundry, and the GenLayer CLI.

### 1 · Contract tests

```bash
cd wesel
python -m venv .venv
. .venv/Scripts/activate          # Windows; use source .venv/bin/activate elsewhere
pip install -r requirements.txt
python -m pytest tests/test_wesel.py -q
```

### 2 · Pool tests and lint

```bash
forge test

# PowerShell: avoid the linter Unicode crash
$env:PYTHONIOENCODING='utf-8'
genvm-lint check contracts/wesel.py
```

### 3 · Run the desk

```bash
cd frontend
npm install
Copy-Item .env.example .env      # PowerShell; cp on macOS/Linux
npm run dev                      # http://localhost:5174
```

Set `VITE_CONTRACT_ADDRESS` and, when the pool is wired, `VITE_POOL_ADDRESS` in `.env`.
The app reads contracts directly; no indexer or backend is required.

### 4 · Deploy

```bash
# Base Sepolia pool
export USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e
export ATTESTOR_ADDRESS=<signer>
export DEPLOYER_PRIVATE_KEY=<key>
forge script script/Deploy.s.sol --rpc-url https://sepolia.base.org --broadcast

# GenLayer IC (the bundled script builds explicit fee fields)
cd frontend
$env:GENLAYER_KEY='0x…'
node scripts/deploy-genlayer.mjs --pool <pool> --rpc https://sepolia.base.org \
  --usdc 0x036CbD53842c5426634e7929541eC2318f3dCF7e
```

The IC deploy script exists because Studionet’s default fee fields can revert with
`FeeValueMustBeNonZero`. It asks the RPC for an estimate and passes the distribution,
allocations and `feeValue` explicitly.

Contract **writes** use a different call: `estimateTransactionFeesForWrite({ account, address,
functionName, args })` simulates the exact call, then returns the envelope to pass as
`fees: { distribution, messageAllocations, feeValue }`. `frontend/scripts/write-fees.mjs` is the
small shared helper; the UI does the same and never broadcasts without fees. The generic
`estimateTransactionFees({})` remains for deployment, as the UI's fallback when the exact
simulation cannot run, and for the adversarial suite, where a deliberate revert must be mined to
observe the contract's own error.

## Parameters

| Knob | Value |
| --- | --- |
| Invoice range | 50 – 250,000 USDC |
| Tenor | 7 – 180 days |
| Base discount / 30 days | A 45 bps · B 90 bps · C 175 bps · D decline |
| Discount bounds | 30 – 1,800 bps |
| Buyer limits | A 750k · B 250k · C 75k · D 0 |
| Default surcharge | +120 bps |
| Clean-record rebate | −20 bps after 3 repaid |
| Grace period | 7 days after due |
| Underwriting attempts | 3 per invoice |

Pricing is arithmetic, not judgement: `discount = base × tenor / 30`, clamped, then adjusted
for record, and `advance = face − face × discount / 10,000`. A 42,000 USDC invoice at 45 days
for a grade B buyer advances **41,433 USDC** (135 bps). The pool earns 567 USDC in 45 days,
about 11% annualised on capital actually at work.

## Verification

| Suite | Result |
| --- | --- |
| Python direct mode | **35 passing** — consensus, guards, lifecycle, receipts, defaults |
| Foundry | **21 passing** — shares, receipts, replay, caps, write-off |
| Live IC read surface | config, stats, buyers, invoices, supplier and settlement receipt re-read after the cycle |
| Live IC writes | registration, buyer confirmation, evidence refresh, invoice creation, underwriting, funding mirror, buyer repayment |
| Live pool writes | deposits, approvals, `fund`, `repay`, withdrawal, pause checks, zero-value reverts |
| Independent buyer payment | buyer wallet paid **10 USDC** to the pool; Base receipt `success`, IC settled `RPC` |
| Adversarial | 11 submissions mined and rolled back on chain |

The adversarial set covers a paused book, a second underwrite, a wrong buyer wallet,
repayment and default on an unfunded invoice, a fake Base receipt, a real Base receipt with no
USDC transfer, duplicate fingerprints, amount bounds, self-financing and an unknown config key.
The exact transactions and observed values are in
[`docs/VERIFICATION.md`](docs/VERIFICATION.md).

## Visual system

**Nocturne Intaglio** — a banknote engraver’s table after dark. The page is built around the
instrument, not a generic SaaS hero: a procedural guilloche field, a cold USDC-blue coin,
brass security-thread accents and a glass display case.

- **Palette:** `#07141d` paper · `#f4ecdc` ink · `#c9a15c` brass · `#ecd39b` bright brass · `#6cadff` USDC blue · `#e07a6a` stamp red.
- **Type:** Bodoni Moda for display, Manrope Variable for prose, JetBrains Mono for evidence and addresses. Fonts are bundled with `@fontsource`; nothing is fetched at runtime.
- **Signature:** an engraved 3D USDC coin in Three.js, with procedural canvas textures, a guilloche halo and paper slips orbiting the stage.
- **Motion:** the coin’s parallax responds only while the pointer is over the coin; the page atmosphere has its own slow ambient light. Both pause when the tab is hidden and respect `prefers-reduced-motion`.
- **Discipline:** no fake numbers, no dummy charts, no success toast before finality. Loading, empty and offline states are part of the design.

## Trust boundaries

- **Underwriting is evidence-bound.** Every validator fetches the treasury, governance and
  delivery pages itself. They agree on grade, wallet-listing and a SHA-256 digest of the exact
  URL set. A changed URL set cannot be replayed as the old approval.
- **Funding is receipt-verified.** The relayer submits a Base transaction hash; the IC re-reads
  that receipt and requires a successful USDC transfer from the pool to the supplier of at
  least the stored advance. A relayer cannot invent a position, and the pool refuses to fund
  the same invoice twice.
- **Repayment requires a real transfer.** The IC sums USDC transfers into the pool and checks
  the receipt for every caller, including the owner. The owner-only manual path is stamped
  `MANUAL` and exists for RPC outages, not routine settlement.
- **Defaults terminate.** Grace period, review cooldown and a 180-day workout window keep a
  receivable from staying open forever. A write-off is bounded by the pool’s book value.
- **Deliberate trust:** the owner can pause, set limits, rotate the relayer and attestor, and
  point the book at another pool/RPC; the attestor signs EIP-712 receipts; repayment proofs
  use one Base RPC. These consequences are documented in [`docs/SECURITY.md`](docs/SECURITY.md).

## Deliberately not here

- **No collateral and no recourse.** Trade credit is unsecured; the grade is a probability, not a guarantee.
- **No fiat rails.** USDC in, USDC out. Off-ramping is the supplier’s business.
- **No secondary market.** Positions are not transferable; that is a v2 concern.
- **No production attestor bridge yet.** The trusted relayer is today’s path; `gl.evm` emission on finality is the production direction ([`docs/SETTLEMENT.md`](docs/SETTLEMENT.md)).

## Documentation

| Document | Contents |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Components, state machine, storage, consensus boundary |
| [`docs/UNDERWRITING.md`](docs/UNDERWRITING.md) | Evidence, prompt, grades, caps, worked pricing |
| [`docs/SETTLEMENT.md`](docs/SETTLEMENT.md) | Funding, RPC repayment proofs, defaults, EIP-712 |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model, invariants, production checklist |
| [`docs/VERIFICATION.md`](docs/VERIFICATION.md) | Every live call, transaction and observed value |
| [`information_needed.md`](information_needed.md) | What a real deployment still needs |

## Status

**Contracts:** complete and green — 35 Python, 21 Foundry. The IC and Base pool are deployed
on testnets and have been exercised live on both chains: reads, writes, adversarial rollbacks,
a 20 USDC LP cycle, and a 10 USDC invoice paid by an independent buyer wallet.

**Open gaps:** a live write-off and a live default adjudication remain Foundry-only. The
independent buyer-paid settlement is no longer a gap: the buyer held its own USDC, approved the
pool and called `repay`; the IC verified that Base receipt and marked the invoice `REPAID` with
`source=RPC`. The frontend builds cleanly and reads the contracts directly. Nothing here is
audited. Do not point real money at it.

---

<div align="center">

**Public evidence. Agreed in consensus. Paid in USDC.**

<sub>Built on GenLayer Studionet and Base Sepolia · 2026</sub>

</div>
