<div align="center">

# W E S E L

### Sell the wait. Keep the work.

Receivables finance where the credit decision is a **GenLayer consensus round**,
and the money moves as **USDC on Base**.

[![GenLayer Studionet](https://img.shields.io/badge/GenLayer-Studionet-6cadff?style=flat-square)](https://explorer-studio.genlayer.com/address/0x3B160cdBC3D70467174356D252149FFBCBA6cDA8)
[![Base Sepolia](https://img.shields.io/badge/Base-Sepolia-0052ff?style=flat-square)](https://sepolia.basescan.org/address/0xe348C3c426e553BC536eF1D081b4D0E595FD02FD)
[![Python tests](https://img.shields.io/badge/python_tests-52_passing-3f8f63?style=flat-square)](tests/test_wesel.py)
[![Foundry tests](https://img.shields.io/badge/foundry_tests-28_passing-9d7b3c?style=flat-square)](tests/evm/WeselPool.t.sol)
[![Attestor tests](https://img.shields.io/badge/attestor_tests-15_passing-5b7c9d?style=flat-square)](scripts/attest.test.mjs)
[![status](https://img.shields.io/badge/status-unaudited_testnet-e07a6a?style=flat-square)](#status)

<sub>An on-chain bill of exchange for vendors who cannot wait ninety days for a DAO to pay.</sub>

</div>

![Wesel landing page: an engraved USDC coin on a dark guilloche field](docs/assets/landing.jpg)

> [!IMPORTANT]
> This is a source-tested testnet instrument, not a fund. The contracts are unaudited. The
> current Studionet/Base Sepolia deployment enforces the controls described below and completed
> a live 10 USDC cycle on 2 December 2026. The older addresses are retained only as historical
> evidence. Do not point real money at it.

## At a glance

| | |
| --- | --- |
| **Instrument** | A bill of exchange: a supplier delivers work now, a buyer owes face value later. |
| **What Wesel does** | Advances USDC against that bill today, at a discount priced from public credit evidence. |
| **Credit decision** | GenLayer validators read the buyer’s treasury, governance and payment pages, then agree on grade A–D. |
| **Settlement** | Buyer-signed EIP-712 acceptance, attestor funding/loss receipts, and invoice-bound Base `Funded` / `Repaid` events. |
| **Collateral** | None. This is unsecured trade credit; the pool prices and absorbs the risk. |
| **Today** | 55 Python, 46 Foundry and 18 attestor tests, plus a live Studionet/Base Sepolia cycle where a contract-wallet buyer enrolled an EIP-1271 witness, funded its own invoice and repaid (§ Live Route A deployment). |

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
  IC -->|"grade + buyer acceptance + EIP-712 receipt"| R["Attestor / relayer"]
  B -->|"buyer EIP-712 acceptance"| R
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

## Live Route A deployment (contract-wallet buyer)

The current testnet deployment was created from this revision and exercised end to end on
**2 December 2026**. The buyer is a contract wallet (`BuyerSmartWallet`) owned by an EOA
controller. The controller signed the GenLayer intent, the wallet enrolled an EIP-1271 witness
for one invoice, the wallet itself called `fund` (`msg.sender == receipt.buyer`), and the wallet
repaid. A 5 USDC, 7-day invoice reached grade C, the pool advanced 4.98 USDC, and the wallet
paid the 5 USDC face value.

| Component | Address / transaction | Observed |
| --- | --- | --- |
| Credit book | [`0x3B160cdBC3D70467174356D252149FFBCBA6cDA8`](https://explorer-studio.genlayer.com/address/0x3B160cdBC3D70467174356D252149FFBCBA6cDA8) | 27 methods (9 view, 18 write) |
| Liquidity pool | [`0xe348C3c426e553BC536eF1D081b4D0E595FD02FD`](https://sepolia.basescan.org/address/0xe348C3c426e553BC536eF1D081b4D0E595FD02FD) | USDC `0x036CbD…dCF7e` |
| IC deploy | `0x4be13b309a0df0b267eb3a582cf3dc6cd01c1bacc38587d1ac61217e4b6ee579` | `FINALIZED`; fee `100000000000010352` wei |
| Pool deploy | `0x6d30a46056796a89f2e3c827fa90a9ef49e63c65f6c4a59e1d2370a80cfb8963` | success; owner/attestor `0x3958…98E0` |
| Buyer wallet | [`0xdfeEdFE7493Aa9e9A15cBE5bea9a1302fF289a2e`](https://sepolia.basescan.org/address/0xdfeEdFE7493Aa9e9A15cBE5bea9a1302fF289a2e) | `BuyerSmartWallet`; owner/controller `0xD92e…c009` |
| Buyer record | `live-1271-buyer-mx5mct2z` | wallet `0xdfeE…9a2e`, controller `0xD92e…c009`, `ACTIVE` |
| Invoice | `live-1271-inv-mx5mct2z` | 5 USDC, 7 days, grade C, 40 bps discount |
| Underwrite decision | `0x5f96663bc6ba52338e20dff381eebbfda823edbf6a4e0a47e6ea68e834bd3efa` | `FINALIZED`; advance 4.98 USDC, face 5 USDC |
| Controller acceptance | `0xda9c8ea78a15d9ae3af62bf994df4142d21e83c3c5202cdddc6b444ae3da60d3` | `buyer_accepted_by` is the wallet `0xdfeE…9a2e` |
| Witness enrolment | `0x6baad663f2fda34e165059bb6edd8f363396876a018806cb7bafae357f2f1b66` | `acceptInvoiceAsContract`; witness `0xc39fac4f…afd2` |
| Relayer attempt | no transaction | `fund` from `0x3958…98E0` reverted; only the wallet can draw |
| Pool funding | `0xe9627c231728aa3b6c901abfa7bfd437caced3861fbea18710b11be01e202253` | `wallet.execute(fund)`; `Funded` advance 4.98; supplier +4.98 USDC |
| Funding mirror | `0x7164af323adb606803501ddf5d56fa5a0e64915a110e93e9c0fb5e0cd607aac4` | `FINALIZED`; invoice `FUNDED` |
| Wallet repayment | `0x6514eaca5c4eec156e69a1f7506b510966497f1f14419b4b0a5fed660e438170` | `wallet.execute(repay)`; `Repaid` face 5, profit 0.02 |
| Repayment mirror | `0xa38a564d5db22d25f5c167051a094db722fcd201bf290eeda03bfd1527606974` | `FINALIZED`; invoice `REPAID`, source `RPC` |

The witness is bound to this pool, the invoice key `0xfb1d5ad9…63dec`, the acceptance digest
and the wallet, with a deadline inside one day; the pool writes it once and never accepts it
again. Repayment required a second wallet call because the pool records the contract wallet as
the payer. Final on-chain values: `totalAssets=6020000`, `totalSupply=6000000`,
`idleLiquidity=6020000`; the wallet holds 0 USDC and the invoice reads `REPAID` with
`repayment_source=RPC`.

The harness is included as `frontend/scripts/live-contract-buyer.mjs` and resumes a partially
accepted invoice with `INVOICE_ID`/`DECISION_TX`:

```bash
cd frontend
WESEL_CONTRACT=0x… POOL_ADDRESS=0x… WALLET_ADDRESS=0x… \
  OWNER_KEY=0x… BUYER_KEY=0x… npm run test:live:route-a
```

## Earlier remediated deployment (EOA buyer, pre-Route-A)

The first remediated deployment was created from the revision before Route A and exercised end
to end on **2 December 2026** with an EOA buyer. A 10 USDC, 7-day invoice reached grade C, the
buyer accepted that exact invoice from its own Base Sepolia wallet, the pool advanced 9.96 USDC,
and the buyer repaid the 10 USDC face value. Both GenLayer mirrors are `FINALIZED`; the funded
invoice's final state is `REPAID` with `repayment_source=RPC`.

| Component | Address / transaction | Observed |
| --- | --- | --- |
| Credit book | [`0x38DF2A4322CC65364707702Ae15a12f496700b2A`](https://explorer-studio.genlayer.com/address/0x38DF2A4322CC65364707702Ae15a12f496700b2A) | 26 methods (9 view, 17 write) |
| Liquidity pool | [`0x69aCA825D721Cf439FC75221DD74EaED12c5C2bd`](https://sepolia.basescan.org/address/0x69aCA825D721Cf439FC75221DD74EaED12c5C2bd) | USDC `0x036CbD…dCF7e` |
| IC deploy | `0xf115a13e7f1200412631aa383ed316ecf320920fb0365fa19b9dd6d26a059a7d` | `FINALIZED`; fee `100000000000010352` wei |
| Pool deploy | `0x4368ce788fe075ba03284a3a61ad72c864899e90d30a9e60d3c7a41e0129e95a` | success; owner/attestor `0x3958…98E0` |
| Buyer | `0xD92eBB228e9385Ea90a852387aA1c4162B2ec009` | separate key, confirmed and accepted itself |
| Invoice | `live-inv-mx5j7obd` | 10 USDC, 7 days, grade C, 40 bps discount |
| Underwrite decision | `0x70598ab1cdaddf84fa9e3cca3e3f5d5f71e720f707501376bedb1b615bdc424e` | `FINALIZED`; advance 9.96 USDC, due `2026-12-09 02:56:58 UTC` |
| Buyer acceptance | `0x2f0b31d28fb07dca768ae28a4b893045e344aa55dc1a51bd163079a5dd09c2f4` | accepted by `0xD92e…c009`; hash `0xc8eec80a…b5f10` |
| Pool funding | `0xb9310c0bd519425d85711e73bd4d99eff1bb29eeef06f2394685742291962735` | `Funded` face 10, advance 9.96, same due date; supplier +9.96 USDC |
| Funding mirror | `0xbcc10cb2cbddce17b877ef42a081e3d416cbc861927d188fec23e90640046ae1` | `FINALIZED`; invoice `FUNDED` |
| Buyer repayment | `0xaac991cefcedf909f16040f50fa57ebff95cee775ec4799143b7ec862b0ebffe` | `Repaid` amount 10, profit 0.04; pool +10 USDC |
| Repayment mirror | `0x25af695a938edbfee67fcd7c5816abab050816a18bbf102829db84ea15155409` | `FINALIZED`; invoice `REPAID`, source `RPC` |

The Base receipt for the funding transaction contains exactly one pool `Funded` log: invoice
key `0xe3dc…be00`, supplier `0x3958…98E0`, face `10000000`, advance `9960000`, dueAt
`1796785018`. The repayment receipt contains one `Repaid` log with the same invoice key, payer
`0xD92e…c009`, amount `10000000`, profit `40000`. Final pool values are `totalAssets=10040000`,
`totalSupply=10000000`, `idleLiquidity=10040000`; supplier USDC is 9.96 and the buyer's is 0.

### Live gate checks

After the funded cycle, a separate 50 USDC invoice (`live-gate-mx5jrg3p`) was created,
underwritten and accepted but deliberately not funded. Before acceptance, calling
`record_funding` with the real Base funding tx `0xb931…2735` finalized with
`[EXPECTED] buyer has not accepted the invoice` (tx
`0x8e74bbc865791df5518c9271040fcbe52f870d333837a5504f2e28c1f87e39f8`). After acceptance, the
same call finalized with `[EXPECTED] transaction already used by another receipt` (tx
`0x8579a7b6b6852bdce366a02fa539e4f5dfdf543c863409ca186c8628f73989cf`). The gate invoice stayed
`APPROVED` with an empty `funding_tx`, and `funded` stayed 1. This is the live counterpart of
the source tests for the two gates. The harness is included as
`frontend/scripts/live-gate.mjs` and can be rerun with:

```bash
cd frontend
WESEL_CONTRACT=0x… FUNDING_TX=0x… OWNER_KEY=0x… BUYER_KEY=0x… npm run test:live:gate
```

Two controls are load-bearing in that run. `scripts/attest.mjs` refuses to sign unless
`waitForFinalization` returns `FINALIZED` and `FINISHED_WITH_RETURN`; Studio returns those as
numeric enum codes (`7`/`1`), so the helper normalizes both names and codes. `record_funding`
checks buyer acceptance and the single-use transaction map before it reads Base; the invoice was
accepted only after the buyer signed the invoice-specific EIP-712 record. The owner key also
acted as seller and attestor in this smoke run; the buyer key was independent. The harness
supports a separate seller via `SELLER_KEY`.

Two earlier smoke attempts exposed real harness defects, not contract defects: the finality
helper compared numeric status `7` to the string `FINALIZED`, and the repayment path referenced
a renamed variable. Both were fixed, covered by assertions in `scripts/attest.test.mjs` and
`node --check`, and the successful run above was executed after those fixes.

## Legacy testnet deployment

> [!WARNING]
> The addresses below are the **legacy pre-remediation deployment**, retained only for historical
> comparison. They do not enforce buyer invoice acceptance, invoice-bound `Funded`/`Repaid`
> proofs, or the global used-transaction map. The current deployment is the one in
> [§ Live Route A deployment](#live-route-a-deployment-contract-wallet-buyer); do not describe
> these legacy addresses as remediated.

**Legacy frontend:** [wesel.vercel.app](https://wesel.vercel.app)

| Component | Address | Network |
| --- | --- | --- |
| Credit book | [`0x249eB0Eb4231321b614a35ED797a44dd4eF72001`](https://explorer-studio.genlayer.com/address/0x249eB0Eb4231321b614a35ED797a44dd4eF72001) | GenLayer Studionet (`61999`) |
| Liquidity pool | [`0xaac665b2410ce6ed760c5c1b7a236e590a5021dc`](https://sepolia.basescan.org/address/0xaac665b2410ce6ed760c5c1b7a236e590a5021dc) | Base Sepolia (`84532`) |
| Owner / relayer / attestor | [`0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0`](https://sepolia.basescan.org/address/0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0) | both chains |
| USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | Base Sepolia |
| IC deploy tx | `0xea748a6ae0488f32f154ce6dd2482f8df7a742d9db24c83c8dc53c0bf75d0e7e` | `FINALIZED` |
| Pool deploy tx | `0x0d2f2bf94030c690f2ee3e240d0831f15de546d1c0227f33865c0c0d98d8a68d` | success |

Before remediation, the legacy book carried **3 registered buyers, 5 invoices, 2 funded positions**. The latest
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
| `#/desk` | Market: book stats, filterable receivables, invoice sheet, underwrite / buyer accept / record real funding / adjudicate |
| `#/desk/buyers` | Obligors: registration, wallet confirmation, verification, suspension |
| `#/desk/pool` | Liquidity: live Base reads, ERC-4626-style deposit and withdraw, or a clear unconfigured-vault state |

![Legacy Wesel desk: liquidity position on Base Sepolia](docs/assets/desk.jpg)

## Architecture

| Layer | File | Responsibility |
| --- | --- | --- |
| Credit book | [`contracts/wesel.py`](contracts/wesel.py) | Buyer registry, evidence-bound underwriting, invoice-specific acceptance, funding/repayment event checks, EIP-712 receipts, default adjudication |
| Liquidity | [`contracts/evm/WeselPool.sol`](contracts/evm/WeselPool.sol) | USDC pool, ERC-4626-style shares, `fund` with buyer acceptance, `repay`, `writeOff`, replay protection |
| Attestor | [`scripts/attest.mjs`](scripts/attest.mjs) | Requires a finalized decision transaction, reads the final receipt, verifies buyer acceptance, signs EIP-712, optionally submits Base |
| Desk | [`frontend/`](frontend) | React 19 + Vite 7 + TypeScript, viem, genlayer-js, Three.js |

```text
wesel/
├─ contracts/            wesel.py · evm/WeselPool.sol · evm/MockUSDC.sol
├─ tests/                55 direct-mode Python tests · 46 Foundry tests
├─ scripts/              attest.mjs · 18 attestor tests · deploy/replay helpers
├─ frontend/             landing · mechanism · desk · 3D coin · design system
├─ docs/                 architecture · underwriting · settlement · security · verification
└─ script/Deploy.s.sol   Base Sepolia + local pool deployment
```

## Quickstart

**Prerequisites:** Python 3.12, Node 20+, Foundry, and the GenLayer CLI.

### 1 · Contract tests

```bash
cd wesel
python -m venv .venv-test
.venv-test/Scripts/activate       # Windows; use source .venv-test/bin/activate elsewhere
pip install -r requirements.txt
python -m pytest tests/test_wesel.py -q
```

The pinned `genlayer-test<0.30` line matters: 0.30+ expects the v0.3 calldata layout and cannot
load this contract's pinned py-genlayer v0.2 runner. On Windows, the root `conftest.py` patches a
temporary-file unlink race in `gltest.direct` so the suite can complete.

### 2 · Pool tests and lint

```bash
forge test
cd scripts && npm test
cd ..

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
GENLAYER_KEY=0x… node scripts/deploy-genlayer.mjs \
  <pool> https://sepolia.base.org 0x036CbD53842c5426634e7929541eC2318f3dCF7e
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
| Python direct mode | **55 passing** — consensus, buyer acceptance, controller intent, funding event binding, repayment event binding, replay, lifecycle, defaults |
| Foundry | **46 passing** — shares, EOA and EIP-1271 buyer acceptance, Route A funding, receipts, replay, caps, write-off |
| Attestor | **18 passing** — finality gate, latest-final reads, signed amounts, acceptance binding, Route A witness |
| Frontend build | TypeScript + Vite production build succeeds |
| GenVM lint | lint and validation pass; 27 methods (9 view, 18 write) |
| Legacy live exercise | historical only: the old addresses were exercised before the remediation; they are not evidence for the new controls |

The legacy adversarial set covered a paused book, a second underwrite, a wrong buyer wallet,
repayment and default on an unfunded invoice, a fake Base receipt, a real Base receipt with no
USDC transfer, duplicate fingerprints, amount bounds, self-financing and an unknown config key.
Those historical transactions are in [`docs/VERIFICATION.md`](docs/VERIFICATION.md); the new
source suites are the evidence for this revision.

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
- **Funding is event- and acceptance-verified.** The desk requires a 64-hex Base transaction;
  the IC re-reads that receipt and requires exactly one pool `Funded` event for this invoice,
  buyer, supplier, face, advance and due date, plus the USDC advance. The pool requires both
  the buyer's EIP-712 acceptance and the attestor receipt before it moves money. A relayer
  cannot invent, redirect or relabel a position.
- **Every receipt is single-use.** Funding and repayment hashes share one global
  `used_tx_hashes` map. Repayment additionally requires one pool `Repaid` event naming the
  invoice; a bare USDC transfer is not proof. The owner-only manual path is stamped `MANUAL`,
  unique, and does not credit the buyer's repayment record.
- **Buyer acceptance is invoice-specific.** `accept_invoice` can be called only by the listed
  buyer wallet, only for an approved invoice with a future due date, and only once. Re-pricing
  or re-submission clears it. A buyer registration alone never unlocks pool funds.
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
| [`docs/VERIFICATION.md`](docs/VERIFICATION.md) | Current and legacy live calls, transactions and observed values |
| [`information_needed.md`](information_needed.md) | Steward remediation close-out and evidence |

## Status

**Source:** complete and green — 55 Python, 46 Foundry, 18 attestor tests, frontend build and
GenVM lint. The controls requested by the steward are implemented and tested: real pool
funding provenance, finalized decisions, single-use invoice-bound receipts, and invoice-specific
buyer acceptance.

**Contract-wallet buyers (Route A):** `acceptInvoiceAsContract` records an EIP-1271 witness for
one wallet and one invoice key, bound to this pool and valid for at most a day. `fund` then
accepts that witness only when `msg.sender` *is* the buyer, so a Safe-type wallet can draw funds
itself and no relayer can do it for the wallet. EOAs keep the unchanged 65-byte signature path.
The EOA controller is a GenLayer-only role: it may `confirm_buyer` and `accept_invoice` for the
wallet, and it can never move pool funds.

**Deployment:** the current GenLayer contract and Base pool are deployed and completed the
contract-wallet cycle recorded in [§ Live Route A deployment](#live-route-a-deployment-contract-wallet-buyer);
the EOA-buyer deployment is kept as [§ Earlier remediated deployment](#earlier-remediated-deployment-eoa-buyer-pre-route-a).
The legacy addresses remain historical. A live loss/write-off cycle (the test invoice matures
after 7 days plus 7 grace days) and an external audit are out of scope for this revision. Do not
point real money at it.

---

<div align="center">

**Public evidence. Agreed in consensus. Paid in USDC.**

<sub>Built on GenLayer Studionet and Base Sepolia · 2026</sub>

</div>