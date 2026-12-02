# Settlement

Two ledgers have to agree without either one trusting the other:

- the **receivable ledger** inside the GenLayer contract: who owes what, to whom, by when;
- the **capital ledger** inside the Base pool: how much USDC the LPs have at work.

The bridge is a signed receipt in one direction and an invoice-bound transaction in the other.

## Funding: decision to money

1. `underwrite` leaves the invoice in `APPROVED` and fixes the schedule: `due_at = underwritten_at + tenor_days * 86_400`. The due date is no longer recomputed at funding time, so the GenLayer invoice, the attestor receipt, and the pool event all share one timestamp.
2. The buyer calls `accept_invoice(invoice_id)`. It stores the accepting wallet and a hash over the exact terms (`invoice_id`, buyer, supplier, buyer wallet, face, tenor, due date, description, PO and delivery URLs). Re-submission clears the acceptance because the terms may have changed.
3. The buyer also authorizes those same terms for the pool. For an EOA this is an EIP-712 `BuyerAcceptance` signature: the IC proves the buyer accepted in the receivable ledger, the signature proves the buyer authorized this exact funding receipt. A contract wallet follows Route A (§ Contract-wallet buyers) instead of producing a 65-byte signature. When the buyer's wallet is a contract, its owner-set EOA controller may send `confirm_buyer` and `accept_invoice`; `buyer_accepted_by` still records the wallet, never the controller.
4. `settlement_receipt(invoice_id)` returns a deterministic document:

   ```json
   {
     "schema": "wesel.v1",
     "kind": "FUND",
     "invoice_id": "inv-8f2a1",
     "supplier": "0x9a...",
     "buyer_id": "acme",
     "buyer_wallet": "0x71...",
     "face_amount": 42000000000,
     "advance_amount": 41433000000,
     "discount_bps": 135,
     "tenor_days": 45,
     "due_at": 1766976000,
     "loss_amount": 0,
     "nonce": 1764547200,
     "evidence_flags": "TREASURY_THIN",
     "buyer_accepted_at": 1764550000,
     "buyer_accepted_by": "0x71...",
     "acceptance_hash": "0x...",
     "accepted": true,
     "status": "APPROVED"
   }
   ```

   The attestor refuses to sign if `accepted` is false, the acceptance hash is zero, the due date is past, or the status is not `APPROVED`.

5. `scripts/attest.mjs` requires a `decision_tx`. It waits for that transaction to reach `FINALIZED` with `FINISHED_WITH_RETURN`, then reads `settlement_receipt` at `LATEST_FINAL`. `ACCEPTED` is rejected even though the SDK's `isSuccessful` helper would accept it.
6. It derives every signed amount from that final receipt, verifies the buyer's signed `BuyerAcceptance` against `buyer_wallet`, and only then signs the attestor `Funding` receipt. It writes `*.signed.json`; with `--send` it submits `pool.fund(receipt, acceptance, buyerSignature, signature)`. For Route A it instead requires `witness_approved`, a matching `witness_wallet` and a `not_after` inside one day, emits `BuyerAcceptance` with that `notAfter`, and sends an **empty** `buyerSignature`; the pool then checks the witness the wallet enrolled.
7. `fund` checks, in order:

   | Check | Reverts as |
   | --- | --- |
   | funding not paused | `Paused` |
   | invoice/buyer keys non-zero, supplier non-zero | `AmountOutOfBounds` / `ZeroAddress` |
   | buyer address non-zero | `ZeroAddress` |
   | invoice key never funded | `PositionExists` |
   | `0 < advance < face`, both under caps | `AmountOutOfBounds` |
   | `dueAt > now` | `NotDueYet` |
   | buyer exposure + face <= `maxBuyerExposure` | `OverBuyerCap` |
   | advance <= idle USDC | `InsufficientLiquidity` |
   | acceptance fields equal the funding receipt | `AcceptanceMismatch` |
   | nonzero acceptance hash | `BuyerNotAccepted` |
   | Route A: `msg.sender == receipt.buyer` and its witness for this pool, invoice key and acceptance digest was enrolled | `BuyerNotAccepted` |
   | EOA: buyer signature matches `buyerAcceptanceDigest` | `BadBuyerSignature` |
   | attestor signature matches `fundingDigest` | `BadSignature` |

   Only then does it write `usedReceipt`, the `Position`, `totalBook`, `totalFace`, and `buyerExposure`, transfer the advance to the supplier, and emit `Funded(invoiceKey, buyerKey, supplier, face, advance, dueAt)`.

8. The relayer calls `record_funding(invoice_id, tx_hash)` on GenLayer. The contract rejects a malformed or previously used hash, then re-reads the Base receipt itself and requires:
   - status `0x1`;
   - exactly one `Funded` log from the configured pool with `invoiceKey`, `buyerKey`, supplier, face, advance, and due date all matching this invoice;
   - a USDC transfer from the pool to the supplier of at least the advance.

   It then writes `FUNDED`, `funded_at`, and the counters, and records the hash in the global `used_tx_hashes` map. A relayer cannot inflate, redirect, or relabel a position, and one funding transaction cannot fund two invoices.

The mirrors can drift in one safe direction only: a pool that funded but a GenLayer contract that has not recorded it leaves the invoice `APPROVED` and the buyer's capacity untouched, which under-states exposure. The opposite drift cannot happen through `record_funding`, because capacity is checked again and the funding event is verified from Base.

## Repayment: money to decision

The buyer owes **face value**, in USDC, to the pool. The only accepted RPC path is `pool.repay(invoiceKey, amount)` with `amount >= face`. USDC is pulled from the buyer with `transferFrom`, the position closes, `profit = amount - advance` is booked, and the pool emits:

```solidity
event Repaid(bytes32 indexed invoiceKey, address indexed payer, uint256 amount, uint256 profit);
```

Then `record_repayment(invoice_id, tx_hash)` mirrors it. A treasury can pay through a router or multisig, but the transaction must contain the pool's `Repaid` event for this invoice. A bare ERC-20 transfer to the pool is **not** proof: it does not identify which receivable was paid, so it cannot close an invoice.

### What the verifier accepts

`_receipt_payment` makes one `eth_getTransactionReceipt` JSON-RPC call, then walks `receipt.logs`:

- the receipt's `status` must be `0x1`;
- a `Repaid` event must come from the configured pool, with `topics[1] == keccak256(invoice_id)`;
- exactly one such event is required; two matching events are ambiguous and rejected;
- `data[0:64]` is the event amount and must be at least face value;
- USDC `Transfer` logs into the pool in the same transaction must total at least face value.

Then:

```python
if not payment["matched"]:
    raise gl.vm.UserError(ERROR_EXPECTED + " repayment event does not match this invoice")
if int(payment["pool_received"]) < face:
    raise gl.vm.UserError(ERROR_EXPECTED + " repayment is below the face value")
```

If several USDC transfers add up to face or more, that is fine. If one transaction pays two invoices, each invoice needs its own `Repaid` event and its own mirrored call; the same hash is rejected on the second call by the global used-transaction map. The pool's `repay` closes one position per invoice, so double-counting is not available even before the mirror check.

The check is deliberately **permissive about who paid**: a foundation, a grants committee, or the buyer's operations wallet can all settle the receivable. The obligation is on the buyer, but the money only has to arrive and the pool must attribute it to the invoice. Reputation is stricter: `buyer_paid` is true only when the `Repaid` payer equals the listed buyer wallet, and only that case increments the buyer's repayment count or improves its grade. A third party can close the receivable without manufacturing the buyer's credit record.

### Timing

Repayment can be recorded before or after `due_at`. Early repayment is allowed and simply closes the position earlier; the pool keeps the full discount, which is correct because the capital was committed for the full tenor. `LATE` is not a state the buyer enters through payment; it is set by `adjudicate_default` when the evidence says the buyer is alive but slow.

### When the RPC cannot answer

`record_repayment` fails with `[TRANSIENT]` on 5xx or unreachable RPC, with `[EXTERNAL]` on 4xx, and with `[EXTERNAL]` when no receipt exists yet. None of those writes state.

The escape hatch is `record_repayment_manual(invoice_id, tx_hash, note)`: owner-only, requires the invoice to be open, writes `repayment_source = "MANUAL"` permanently, stores the note, and uses the same unique-hash set. It is deliberately **reputation-neutral**: it closes the receivable and the book, but does not increment the buyer's repayment count, improve the buyer's grade, or increment the supplier's repayment count. Manual closure is an operational exception, not evidence of payment.

## Default: adjudication to loss

```
due_at + 7 days
      |
      v
adjudicate_default  --DEFAULT-----> DEFAULTED, grade D, write_off_amount = book
      |                                   |
      +--RECOVERABLE--> LATE              +--> LossReceipt -> pool.writeOff
```

Guards on `adjudicate_default`: the invoice must be open, the grace period (`grace_days`, default 7) must have elapsed, and the review must not be in cooldown (`late_check_cooldown`, default 7 days). The cooldown bounds how often a validator set can be asked to re-read the same pages. After `MAX_LATE_DAYS` (180) days late, the contract writes the receivable off deterministically, without another model round or cooldown check, so a `RECOVERABLE` ruling cannot keep a dead position open forever.

The ruling is a second consensus round, not a continuation of the first. A model reads the same treasury and governance sources plus how many days late the invoice is, and returns `DEFAULT` or `RECOVERABLE`. Validators compare only the outcome string.

- **DEFAULT** — invoice becomes `DEFAULTED`, buyer defaults increment, buyer grade becomes D permanently, and the buyer's and supplier's open exposure drop by the **face** value. The book loss recorded on the invoice is the **advance**, because that is what the pool actually paid and what it must remove from assets.
- **RECOVERABLE** — invoice becomes `LATE`, the buyer's late counter increments, and it stays open for a later review.

The pool is not obliged to act on the ruling: `writeOff` requires a signed loss receipt and enforces its own guards. But the reverse is enforced: the attestor generates a loss receipt only after a `FINALIZED` decision leaves the invoice `DEFAULTED`, so the pool cannot write off a receivable that the contract still considers live.

### The loss receipt

```json
{
  "schema": "wesel.v1",
  "kind": "LOSS",
  "invoice_id": "inv-8f2a1",
  "face_amount": 42000000000,
  "advance_amount": 41433000000,
  "loss_amount": 41433000000,
  "nonce": 1767139200,
  "status": "DEFAULTED"
}
```

`loss_amount` equals `advance_amount`, never face. `writeOff` enforces `0 < lossAmount <= position.advance` and `now >= dueAt + gracePeriod`, and rejects a replayed `usedLoss[invoiceKey]`. The position moves to `WrittenOff`, `totalBook` drops by the loss, and `totalFace` and the buyer's exposure drop by face.

## EIP-712

```
Domain: { name: "WeselPool", version: "1", chainId, verifyingContract: pool }

Funding(bytes32 invoiceKey, bytes32 buyerKey, address buyer, address supplier,
        uint256 faceAmount, uint256 advanceAmount, uint256 dueAt, uint256 nonce,
        bytes32 evidenceHash, bytes32 acceptanceHash)

BuyerAcceptance(bytes32 invoiceKey, bytes32 buyerKey, address buyer, address supplier,
                uint256 faceAmount, uint256 advanceAmount, uint256 dueAt,
                bytes32 acceptanceHash, uint256 notAfter)

Loss(bytes32 invoiceKey, uint256 lossAmount, uint256 nonce)

BuyerWitness(address wallet, bytes32 invoiceKey, bytes32 digest, uint256 notAfter)
```

- `invoiceKey = keccak256(utf8(invoice_id))`, `buyerKey = keccak256(utf8(buyer_id))`.
- `evidenceHash = keccak256(utf8(schema + "|" + evidence_flags))`.
- `acceptanceHash` is the GenLayer acceptance hash; the pool compares it field-by-field against the buyer's signed acceptance and the attestor's funding receipt.
- The buyer signs `BuyerAcceptance`; the attestor signs `Funding`. The pool verifies the buyer signature against `receipt.buyer`, not against the attestor.
- `notAfter` is the witness deadline for a contract wallet and `0` for the EOA path, so the EOA digest is unchanged in meaning and the Route A witness expires within a day.
- `nonce` is the underwriting timestamp for a funding receipt and the write-off timestamp for a loss receipt; the pool uses `usedReceipt` / `usedLoss` rather than a nonce gap, so a nonce is an audit field and a uniqueness aid, not a sequence.
- The chain id and pool address are in the domain, so a signature for Base Sepolia cannot be replayed on mainnet or against another pool.

The digest is cross-checked in the Foundry suite: the TypeScript `signFunding` output is accepted by the Solidity contract, and a chain-bound domain test fails if the domain separator changes.

### Contract-wallet (Safe) buyers

An EOA signer cannot stand in for a contract wallet, because the pool would verify the signature against the wallet address rather than the signer. The pool therefore verifies a contract buyer through EIP-1271:

The wallet implementation is `contracts/evm/BuyerSmartWallet.sol`: an immutable owner, a
65-byte `isValidSignature` that returns `0x1626ba7e`, and an owner-only `execute`.

1. The buyer owner signs `BuyerWitness(wallet, invoiceKey, buyerAcceptanceDigest, notAfter)` as
   an EIP-712 message for that pool.
2. Anyone may call `acceptInvoiceAsContract(wallet, invoiceKey, digest, notAfter, signature)`;
   the pool calls `wallet.isValidSignature(witnessDigest, signature)`, requires the `0x1626ba7e`
   magic value, and records the witness hash. `notAfter` must be inside one day and each witness
   hash is single-use.
3. Funding is then **Route A**: the wallet itself calls `fund(receipt, acceptance, "", attestorSig)`,
   so `msg.sender == receipt.buyer`, and the pool requires the witness it recorded for this pool,
   invoice key and acceptance digest. A relayer calling `fund` for that invoice falls into the EOA
   branch and reverts `BadBuyerSignature`, because it cannot produce the wallet's 65-byte
   signature. The witness authorizes exactly one invoice on exactly one pool.

The GenLayer side needs one extra role because a contract cannot send a GenLayer transaction:
`set_buyer_controller(buyer_id, controller)` (owner only) lets one EOA act for the wallet in
`confirm_buyer` and `accept_invoice`. It cannot sign receipts, cannot call `fund`, and cannot move
USDC. The live proof in the README used exactly this split: the controller signed GenLayer
intent while the wallet enrolled the witness, funded and repaid.

## Accounting invariants

Let `B = totalBook`, `F = totalFace`, `C = usdc.balanceOf(pool)`.

```
totalAssets()        = C + B
sharePrice()         = totalSupply == 0 ? 1e18 : totalAssets * 1e18 / totalSupply
fund:    C -= advance,  B += advance,  F += face,  exposure[buyer] += face
repay:   C += amount,   B -= advance,  F -= face,  exposure[buyer] -= face
writeOff:C unchanged,   B -= loss,     F -= face,  exposure[buyer] -= face
deposit: C += amount,   supply += shares
withdraw:C -= amount,   supply -= shares
```

Two consequences worth stating plainly:

1. **Funding does not move the share price.** The pool swaps cash for a receivable at the
   discounted advance, so assets are unchanged at the moment of funding.
2. **A write-off is a real loss.** `totalBook` drops by the advance and `totalFace` drops by
   face; LPs absorb the difference through the share price, not through a hidden subsidy.

## Production checklist

1. Two independent Base RPCs, agreement required for `record_funding` and `record_repayment`.
2. Replace the attestor with an IC-to-EVM emit on finality; keep the attestor as a rate-limited fallback.
3. Timelock the owner; multisig the attestor and relayer.
4. Seed the pool before opening deposits, and set `maxBuyerExposure` to a fraction of TVL.
5. Add a circuit breaker on write-off volume per epoch.
6. Independent audit of `WeselPool.sol`, `wesel.py`, and `attest.mjs` (the digest path is the highest-value target).
7. Monitoring: share price, `totalBook` vs `totalFace`, stale invoices past due, failed underwriting rate, attestor signature latency.
8. Point `base_rpc` at an endpoint you control, not a public one, and monitor its answers.
