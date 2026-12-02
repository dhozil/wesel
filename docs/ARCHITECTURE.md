# Architecture

Wesel is three systems that meet at two narrow interfaces. Keeping the interfaces narrow is
the whole design: the part that can be wrong (an LLM reading the web) is boxed in, and the
part that must be right (money and accounting) is plain code.

## The three layers

```
+-----------------------------+     +-----------------------------+     +---------------------+
|  EVIDENCE                   |     |  DECISION                   |     |  MONEY              |
|  public treasury page       |---->|  GenLayer Intelligent       |---->|  WeselPool.sol      |
|  governance forum           |     |  Contract (wesel.py)        |     |  USDC on Base       |
|  purchase order / delivery  |     |  grade, price, limits,      |     |  fund / repay /     |
|  Base transaction receipts  |<----|  lifecycle, default ruling   |<----|  writeOff, LP shares|
+-----------------------------+     +-----------------------------+     +---------------------+
```

Each arrow is a deliberate crossing:

- Evidence to decision: `gl.nondet.web.get` and `gl.nondet.exec_prompt`, inside a
  non-deterministic block whose result is compared by validators.
- Decision to money: a deterministic JSON document, `settlement_receipt`, signed EIP-712 by
  an attestor and verified by the pool.
- Money to decision: a transaction hash. The contract re-reads the Base receipt itself and
  requires the pool's invoice-bound `Funded` or `Repaid` event, so the mirror cannot be faked
  or relabelled by the relayer.

## Actors

| Actor | Holds | Can do | Cannot do |
| --- | --- | --- | --- |
| Supplier | an EOA | register itself implicitly, create and resubmit invoices | fund its own invoice, change a grade |
| Buyer | the treasury wallet listed on its credit file, plus an optional owner-set EOA `controller` for a contract wallet | confirm its own listing, accept a specific invoice, sign `BuyerAcceptance` (EOA) or enrol an EIP-1271 witness and fund itself (contract), repay | confirm someone else's listing, accept another buyer's invoice, set its own grade or limit, let a controller sign a receipt |
| Relayer | the address set by the owner | call `record_funding` with a real Base hash | inflate an advance (recomputed), fake the pool event (receipt re-read), reuse a hash, repay on the buyer's behalf |
| Attestor | the EIP-712 signer registered in the pool | sign Funding and Loss receipts after a finalized decision | sign a pending/failed decision, sign without buyer acceptance, sign a loss above book value |
| LP | USDC | deposit, withdraw idle liquidity, transfer shares | withdraw money that is out on advance |
| Owner | the contract deployer | set config, relayer, pool, pause | move funds, forge receipts |

The owner is a key, not a privilege over money. It can stop new business (`pause`) and
re-point the pool/RPC, and that is all. It cannot mark an invoice repaid without either a
verified receipt or a `MANUAL` stamp that is permanently visible on the invoice.

## State machine

Buyer:

```
PENDING --confirm_buyer (buyer wallet)--> ACTIVE --set_buyer_status--> SUSPENDED
   |                                        |                              |
   +--- verify_buyer (owner, note)          +--- default x2 -> grade D      +-- (no new credit)
```

Invoice:

```
DRAFT --create_invoice
  |
  +--underwrite--> APPROVED --accept_invoice (buyer wallet)--> ACCEPTED-on-invoice
  |                   |                                              |
  |                   |                         pool.fund + record_funding (event-bound)
  |                   |                                              v
  |                   +------------------------------------------> FUNDED --record_repayment--> REPAID
  |                                                                  |
  |                                                                  +-- due + 7d --> adjudicate_default
  |                                                                                     |
  +--underwrite--> DECLINED --resubmit_invoice--> DRAFT (terms/acceptance cleared)     v
                      |                                                       DEFAULTED (LATE if recoverable)
                      +-- attempt/cap limits
```

Every transition is guarded and every guard is tested. `attempts` is capped at 3 and
`resubmissions` at 2, so a supplier cannot grind the model until it produces a favourable
grade, and a validator cannot be made to re-run the same expensive fetch indefinitely.

## Determinism boundary

This is the most important table in the repository. Anything above the line may vary between
nodes; anything below it must not.

| Non-deterministic (inside `run_nondet_unsafe`) | Deterministic (outside) |
| --- | --- |
| HTTP fetch of treasury, governance, delivery | URL scheme, host, length validation |
| LLM choice of grade A-D | Grade caps: wallet not listed, prior default, utilisation |
| LLM confidence, flags, rationale prose | Decline rules: grade D, two defaults, no capacity |
| Leader's prose (stored, not compared) | Discount, advance amount, due date arithmetic |
| — | Duplicate fingerprint, self-invoice, limits |
| — | All state writes and counters |

The validator compares `grade`, `wallet_listed` and the SHA-256 digest of the evidence URL
set. Prose is taken from the leader and clipped, because two honest models will never produce
identical sentences; the values that decide whether money moves are discrete and small enough
to compare exactly. The digest binds the verdict to the URLs that entered the round, so a
later URL edit cannot be presented as the evidence behind an earlier approval.

Error handling follows the same discipline. A leader that fails with `[EXPECTED]` or
`[EXTERNAL]` must fail identically on the validator to pass; `[TRANSIENT]` (a 500, a timeout)
is accepted if both sides saw a transient failure, because retrying is the correct response;
`[LLM_ERROR]` never agrees, because it means the model output could not be parsed.

## Storage and identifiers

State lives in `TreeMap` and `DynArray`, with `u256` for every amount. There is no float
anywhere: USDC is stored in base units (6 decimals), and basis points are integers.

- `buyers: TreeMap[str, Buyer]` plus `buyer_ids` for pagination.
- `invoices: TreeMap[str, Invoice]` plus `invoice_ids` and `fingerprints`.
- `suppliers` keyed by lowercase address hex.
- `used_tx_hashes: TreeMap[str, str]` binds every funding/repayment transaction hash to
  exactly one invoice and role; a second use is rejected.
- `config` and `stats` as small integer maps, so limits and counters can be tuned or audited
  without a migration.

Duplicate financing is stopped by a fingerprint, not by the model:

```python
canonical = re.sub(r"\s+", " ", description.lower()).strip()
sha256(buyer_id + "|" + str(amount) + "|" + str(tenor) + "|" + canonical)[:40]
```

Two suppliers cannot finance "the same" invoice against the same buyer at the same size and
tenor. A genuine second tranche has a different amount or a different description, which is
what a real second tranche looks like.

## Settlement interface

`settlement_receipt(invoice_id)` returns the only document the pool trusts:

```json
{
  "schema": "wesel.v1",
  "kind": "FUND" | "LOSS",
  "invoice_id": "inv-8f2a1",
  "supplier": "0x...",
  "buyer_id": "acme",
  "buyer_wallet": "0x...",
  "buyer_accepted_at": 1764550000,
  "buyer_accepted_by": "0x...",
  "acceptance_hash": "0x...",
  "accepted": true,
  "face_amount": 42000000000,
  "advance_amount": 41433000000,
  "discount_bps": 135,
  "tenor_days": 45,
  "due_at": 1766976000,
  "loss_amount": 0,
  "nonce": 1764547200,
  "evidence_flags": "TREASURY_THIN,WALLET_NOT_LISTED",
  "status": "APPROVED"
}
```

It is deterministic and prose-free so the hash is stable across nodes. `due_at` is fixed at
underwriting approval, before acceptance and funding; the attestor must not recompute it, and
the pool event must match it exactly. `nonce` is the underwriting timestamp for a funding
receipt and the write-off timestamp for a loss receipt. The pool's `usedReceipt`/`usedLoss`
maps, plus `used_tx_hashes` on GenLayer, enforce single use; the nonce is an audit field.

The attestor turns it into EIP-712 typed data:

```
Funding(bytes32 invoiceKey, bytes32 buyerKey, address buyer, address supplier,
        uint256 faceAmount, uint256 advanceAmount, uint256 dueAt, uint256 nonce,
        bytes32 evidenceHash, bytes32 acceptanceHash)
BuyerAcceptance(bytes32 invoiceKey, bytes32 buyerKey, address buyer, address supplier,
                uint256 faceAmount, uint256 advanceAmount, uint256 dueAt,
                bytes32 acceptanceHash, uint256 notAfter)
Loss(bytes32 invoiceKey, uint256 lossAmount, uint256 nonce)
BuyerWitness(address wallet, bytes32 invoiceKey, bytes32 digest, uint256 notAfter)
```

with domain `("WeselPool", "1", chainId, poolAddress)`. The pool recomputes the digest from
its own storage and the caller's arguments, so a tampered JSON, a wrong chain, a reused
receipt, or a buyer acceptance that does not match the funding terms is a revert, not a loss.
`notAfter` carries the contract-wallet witness deadline (`0` for an EOA). A contract wallet
proves the same acceptance with `BuyerWitness` through EIP-1271 and then calls `fund` itself;
its owner-set EOA `controller` may sign GenLayer intent, but never a receipt. `invoiceKey` and `buyerKey` are `keccak256` of the UTF-8 ids,
computed identically by `scripts/attest.mjs` and by the Solidity test suite — a shared
vector lives in `tests/evm/WeselPool.t.sol` and was cross-checked against viem's
`hashTypedData`.

## Pool accounting

The pool carries each position at its **purchase price** (`advance`), never at face:

- `totalBook` increases by the advance at funding, decreases by the advance at repayment or
  write-off.
- `totalFaceOutstanding` tracks the buyer's obligation for display and exposure limits.
- `totalAssets() = usdc.balanceOf(this) + totalBook`.
- `sharePrice = totalAssets * 1e18 / totalSupply`, and shares are minted at par on deposit.

Repaying face value therefore books `face - advance` as profit immediately, and a write-off
removes only `advance` from assets. This is the conservative convention: no expected interest
is ever counted before it is collected, and a default cannot silently eat principal that was
never there.

## Trust boundaries, ranked

1. **The evidence is public but unauthenticated.** A buyer could publish a fake treasury page.
   The mitigation is that the wallet must appear on the page *and* confirm the listing from
   that wallet, and the grade is only one input to a deterministic cap.
2. **The RPC is a single endpoint.** The contract reads one Base RPC for repayment. A lying
   RPC that invents a receipt would need to produce a log with the exact USDC address, topic,
   recipient, and an amount at least equal to face. The prudent production change is a
   two-RPC agreement, sketched in `docs/SECURITY.md`.
3. **The attestor is a trusted signer.** It can refuse to sign (liveness) but cannot sign a
   loss above book or replay a nonce (safety). Replacing it with an IC-to-EVM emit on
   finality removes the trust but not the need for the same receipt format.
4. **The owner.** Can pause and re-point. Cannot move funds. A production deployment should
   put the owner behind a timelock.

## Extension points

- **Secondary market:** positions are not transferable today. A receivable NFT with the
  receipt hash as token id would be the natural v2, and the pool's `Position` struct already
  carries everything a buyer would need to price it.
- **Multi-RPC repayment proofs:** `_receipt_payment` is a pure function of an RPC URL and a
  hash; adding a second URL and requiring agreement is a small change.
- **Fiat on/off-ramp:** out of scope by design. The supplier receives USDC.
- **Per-buyer pools:** the pool is one risk book today. `buyerKey` on every `Position` and
  `usedLoss` entry makes per-buyer accounting a matter of adding a mapping, not a rewrite.
