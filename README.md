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
  a model for a grade and one boolean (`wallet_listed`). They must agree on those two values
  exactly (`strict_eq`). Everything after that — caps, discount, limit checks, duplicate
  detection — is plain Python arithmetic that every node executes identically.
- **The model cannot move funds.** A grade only sets a price and a ceiling. A grade D
  declines. A wallet that is not listed on the treasury page is capped at C. Two prior
  defaults decline outright, no matter what the model says.
- **Defaults are adjudicated, not asserted.** `adjudicate_default` re-reads the buyer's
  public pages before writing the loss. A buyer that quietly paid gets `kept_open`; a buyer
  that defaulted twice gets suspended. The pool's write-off is bounded by the advance.

## Repository layout

```
wesel/
  contracts/
    wesel.py               GenLayer Intelligent Contract (underwriting, lifecycle, settlement)
    evm/WeselPool.sol      USDC pool: fund, repay, writeOff, LP shares (ERC-4626-style)
    evm/MockUSDC.sol       6-decimal test dollar
  tests/
    test_wesel.py          27 direct-mode tests (consensus, guards, settlement, defaults)
    evm/WeselPool.t.sol    21 Foundry tests (shares, receipts, replay, caps, write-off)
  script/Deploy.s.sol      Base Sepolia + local deploy script
  scripts/attest.mjs       reads settlement_receipt, signs EIP-712, optionally submits
  frontend/                React + Vite desk (market, buyers, pool)
  docs/                    architecture, underwriting, settlement, security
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

```bash
genlayer deploy --contract contracts/wesel.py \
  --args <pool_address> https://sepolia.base.org 0x036CbD53842c5426634e7929541eC2318f3dCF7e
```

### 6. Run the desk

```bash
cd frontend
npm install
cp .env.example .env      # then set VITE_CONTRACT_ADDRESS, VITE_POOL_ADDRESS
npm run dev               # http://localhost:5174   (PowerShell: Copy-Item .env.example .env)
```

Without a contract address the UI runs on preview data, so the design can be reviewed
before anything is deployed.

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

## Status

Contracts and tests are complete and green (27 Python, 21 Foundry). The frontend builds and
runs against preview data or a deployed contract. Nothing here is audited. Do not point real
money at it.
