# Settlement

Two ledgers have to agree without either one trusting the other:

- the **receivable ledger** inside the GenLayer contract: who owes what, to whom, by when;
- the **capital ledger** inside the Base pool: how much USDC the LPs have at work.

The bridge is a signed receipt in one direction and a transaction hash in the other. This
document walks both directions, then the unhappy path.

## Funding: decision to money

1. `underwrite` leaves the invoice in `APPROVED` with an `advance_amount`; `due_at` is not
   set yet, because the tenor starts when the supplier is paid, not when the credit is
   granted.
2. Anyone calls `settlement_receipt(invoice_id)`. It returns a deterministic JSON document:

   ```json
   {
     "schema": "wesel.v1",
     "kind": "FUND",
     "invoice_id": "inv-8f2a1",
     "supplier": "0x9a...",
     "buyer_id": "acme",
     "face_amount": 42000000000,
     "advance_amount": 41433000000,
     "discount_bps": 135,
     "tenor_days": 45,
     "due_at": 0,
     "loss_amount": 0,
     "nonce": 1764547200,
     "evidence_flags": "TREASURY_THIN",
     "status": "APPROVED"
   }
   ```

   `due_at` is zero before funding, because the tenor starts when the supplier is paid and
   the contract cannot know the pool's funding timestamp. The attestor anchors it:
   `dueAt = now + tenor_days * 86_400`, and the pool stores that value. The contract's own
   `due_at` is set seconds later, when `record_funding` mirrors the transaction, so the two
   ledgers can differ by the latency of the mirror and never by the tenor.
3. `scripts/attest.mjs` maps ids to keys, builds the EIP-712 message, and signs with the
   attestor key. It writes `*.signed.json` and, with `--send`, submits `pool.fund`.
4. `fund` checks, in order:

   | Check | Reverts as |
   | --- | --- |
   | funding not paused | `Paused` |
   | invoice/buyer keys non-zero, supplier non-zero | `AmountOutOfBounds` / `ZeroAddress` |
   | invoice key never funded | `PositionExists` |
   | `0 < advance < face`, both under caps | `AmountOutOfBounds` |
   | `dueAt > now` (the attestor sets a real future date) | `NotDueYet` |
   | buyer exposure + face ≤ `maxBuyerExposure` | `OverBuyerCap` |
   | advance ≤ idle USDC | `InsufficientLiquidity` |
   | signature matches `fundingDigest` | `BadSignature` |

   Only then does it write `usedReceipt`, the `Position`, `totalBook`, `totalFace`, and
   `buyerExposure`, and transfer the advance to the supplier.
5. The relayer calls `record_funding(invoice_id, tx_hash)` on GenLayer. This does **not**
   trust the relayer: it recomputes the advance from the stored grade and tenor, re-checks the
   buyer's remaining capacity, re-reads the Base receipt, and requires a successful USDC
   `Transfer` from the pool to the invoice's supplier of at least that advance. Only then does
   it set `FUNDED`, `funded_at`, `due_at`, and increment the buyer's and supplier's counters.
   A relayer cannot inflate or fake a position.

The mirrors can drift in one safe direction only: a pool that funded but a GenLayer contract
that has not recorded it leaves the invoice `APPROVED` and the buyer's capacity untouched,
which under-states exposure. The opposite drift cannot happen through `record_funding`,
because capacity is checked again and the transfer is verified from Base.

## Repayment: money to decision

The buyer owes **face value**, in USDC, to the pool. Two settlement paths exist:

**A. One transaction, by the buyer.** `pool.repay(invoiceKey, amount)` with
`amount ≥ face`. USDC is pulled from the buyer with `transferFrom`, the position closes, and
`profit = amount - advance` is booked. The surplus from a late payment stays with the LPs.
Then `record_repayment(invoice_id, tx_hash)` mirrors it on GenLayer.

**B. Transfer first, then prove it.** The buyer sends USDC to the pool directly, then anyone
calls `record_repayment(invoice_id, tx_hash)`. The contract does not take the relayer's word
for the payment: it fetches the Base receipt itself and sums the USDC transfers that landed
in the pool. Path B is what a treasury multisig naturally does, and it is why the proof is
in the contract rather than in the relayer.

### What the verifier accepts

`_receipt_payment` makes one `eth_getTransactionReceipt` JSON-RPC call, then walks
`receipt.logs`:

- log address must equal the configured USDC address;
- `topics[0]` must equal the ERC-20 `Transfer` topic
  `0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef`;
- `topics[2]` (the `to` field, last 40 hex chars) must equal the pool address;
- `data[0:64]` is added as the transferred amount (USDC returns no bool, so no decoding of
  a return value is attempted);
- the receipt's `status` must be `0x1`, unless the caller is the owner.

Then:

```python
if int(payment["pool_received"]) < face:
    raise gl.vm.UserError(ERROR_EXPECTED + " repayment is below the face value")
```

If several transfers in one transaction add up to face or more, that is fine — a router or a
multisig batch is normal. If one transaction pays two invoices, each invoice still needs its
own call, and the full amount counts for each; the incentive not to double-count is that the
pool's own `repay` already closed the position, so the second invoice would remain open on
GenLayer and visibly unpaid.

The check is deliberately **permissive about who paid**: a foundation, a grants committee, or
the buyer's operations wallet can all settle the receivable. The obligation is on the buyer,
but the money only has to arrive.

### Timing

Repayment can be recorded before or after `due_at`. Early repayment is allowed and simply
closes the position earlier; the pool keeps the full discount, which is correct because the
capital was committed for the full tenor. `LATE` is not a state the buyer enters through
payment — it is set by `adjudicate_default` when the evidence says the buyer is alive but
slow.

### When the RPC cannot answer

`record_repayment` fails with `[TRANSIENT]` on 5xx or unreachable RPC, with `[EXTERNAL]` on
4xx, and with `[EXTERNAL]` when no receipt exists yet. None of those writes state.

The escape hatch is `record_repayment_manual(invoice_id, tx_hash, note)`: owner-only,
requires the invoice to be open, writes `repayment_source = "MANUAL"` permanently, and stores
the note on the invoice. Two properties keep this honest: it cannot be used to create a
repayment on a closed invoice, and every manual settlement is a queryable, permanent record
rather than a quiet edit.

## Default: adjudication to loss

```
due_at + 7 days
      |
      v
adjudicate_default  --DEFAULT-----> DEFAULTED, grade D, write_off_amount = book
      |                                   |
      +--RECOVERABLE--> LATE              +--> LossReceipt -> pool.writeOff
```

Guards on `adjudicate_default`: the invoice must be open, the grace period
(`grace_days`, default 7) must have elapsed, and the review must not be in cooldown
(`late_check_cooldown`, default 7 days). The cooldown bounds how often a validator set can be
asked to re-read the same pages. After `MAX_LATE_DAYS` (180) days late, the contract writes
the receivable off deterministically, without another model round or cooldown check, so a
`RECOVERABLE` ruling cannot keep a dead position open forever.

The ruling is a second consensus round, not a continuation of the first. A model reads the
same treasury and governance sources plus how many days late the invoice is, and returns
`DEFAULT` or `RECOVERABLE`. Validators compare only the outcome string.

- **DEFAULT** — invoice becomes `DEFAULTED`, buyer defaults increment, buyer grade becomes D
  permanently, and the buyer's and supplier's open exposure drop by the **face** value. The
  book loss recorded on the invoice is the **advance**, because that is what the pool
  actually paid and what it must remove from assets.
- **RECOVERABLE** — invoice becomes `LATE`, the buyer's late counter increments, and it stays
  open for a later review.

The pool is not obliged to act on the ruling: `writeOff` requires a signed loss receipt and
enforces its own guards. But the reverse is enforced: the receipt is generated only from a
`DEFAULTED` invoice, so the pool cannot write off a receivable that the contract still
considers live.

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

`loss_amount` equals `advance_amount`, never face. `writeOff` enforces
`0 < lossAmount ≤ position.advance` and `now ≥ dueAt + gracePeriod`, and rejects a replayed
`usedLoss[invoiceKey]`. The position moves to `WrittenOff`, `totalBook` drops by the loss, and
`totalFace` and the buyer's exposure drop by face.

## EIP-712

```
Domain: { name: "WeselPool", version: "1", chainId, verifyingContract: pool }

Funding(bytes32 invoiceKey, bytes32 buyerKey, address supplier, uint256 faceAmount,
        uint256 advanceAmount, uint256 dueAt, uint256 nonce, bytes32 evidenceHash)
Loss(bytes32 invoiceKey, uint256 lossAmount, uint256 nonce)
```

- `invoiceKey = keccak256(utf8(invoice_id))`, `buyerKey = keccak256(utf8(buyer_id))`.
- `evidenceHash = keccak256(utf8(schema + "|" + evidence_flags))`.
- `nonce` is the underwriting timestamp for a funding receipt and the write-off timestamp for
  a loss receipt; the pool uses `usedReceipt` / `usedLoss` rather than a nonce gap, so a
  nonce is an audit field and a uniqueness aid, not a sequence.
- The chain id and pool address are in the domain, so a signature for Base Sepolia cannot be
  replayed on mainnet or against another pool.

The digest was cross-checked end to end: a vector signed in TypeScript with viem's
`hashTypedData` produced the same `fundingDigest` as the Solidity contract for the same
struct, and the Foundry suite includes a chain-bound domain test that fails if the domain
separator changes.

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
   same value, so `totalAssets` is unchanged. A test asserts this to the wei.
2. **Profit appears only when the buyer pays.** There is no accrual, no marked-to-model
   interest, and no expected-yield line in `totalAssets`. If the buyer never pays, the loss is
   the advance, and the share price falls to what is actually left.

### A worked run

```
LP deposits 100,000 USDC                  C=100,000  B=0      assets=100,000  price=1.0000
fund 42,000 face, 135 bps -> 41,433       C= 58,567  B=41,433 assets=100,000  price=1.0000
buyer repays 42,000                       C=100,567  B=0      assets=100,567  price=1.00567
                                          LPs earned 567 in 45 days
```

567 on 41,433 over 45 days is about **11.1% annualised** on the capital that was actually at
risk. The same 567 on the 100,000 pool is 0.567% per 45 days, about 4.6% — both numbers are
true, and the first is the one that matters for pricing.

The default version of the same run:

```
fund 42,000 face, 135 bps -> 41,433       C= 58,567  B=41,433 assets=100,000  price=1.0000
writeOff loss = book = 41,433             C= 58,567  B=0      assets= 58,567  price=0.58567
```

A single grade-B default at 6.7% of the pool destroys 41% of share value. That asymmetry is
the point of the grade caps, the 75k C limit, and the rule that two defaults end a buyer's
credit line.

## Production path

The attestor exists because GenLayer finality today is observed by a relayer, not delivered
to Base by the protocol. The intended replacement:

1. On `FINALIZED`, the Intelligent Contract calls
   `gl.evm.contract_interface.emit()` with the same receipt payload and the same EIP-712
   digest.
2. Base verifies the message against a light-client or oracle commitment to GenLayer state.
3. The attestor stays as a fallback with a lower rate limit, and `setAttestor` remains the
   emergency lever.

Nothing about the receipt format changes in that migration, which is why the receipt is
prose-free and hash-stable: it is designed to be produced by a contract, not typed by a
human.
