# Security

This is unaudited code holding a token that is worth money. Read this document as a list of
what has been considered, not as a guarantee.

## Trust model

| Component | Trusted for | Not trusted for | Failure impact |
| --- | --- | --- | --- |
| GenLayer validators | honest majority, deterministic execution | - | consensus failure, no write |
| Public evidence | nothing | everything | grade may be wrong; caps bound it |
| Attestor key | signing receipts | choosing amounts, replaying | liveness; safety held by pool checks |
| Relayer | submitting mirrors | amounts, funding | advance recomputed; funding tx re-read from Base |
| Base RPC | returning receipts | everything else | funding/repayment stalled until RPC recovers |
| Owner | pausing, config, buyer listing and controller | moving funds | can stop business or mislabel a listing, cannot steal |
| USDC | standard ERC-20 | - | standard token risk |

## Threats and mitigations

### 1. A buyer publishes a fake treasury page

Anyone can host a page that says "ACME DAO treasury: 40M USDC" and lists an attacker wallet.
Mitigations: the buyer wallet must confirm the listing itself (`confirm_buyer` is
sender-bound), and `wallet_listed` is a substring test against that wallet. An attacker can
still list its own wallet and confirm it; that only gets it credit against its own fabricated
page, capped at grade C (75k) unless the model is fooled into a higher grade — and grade A is
capped at 750k, not unlimited. The residual risk is economic, not technical: the pool prices
a page it cannot authenticate.

### 2. Prompt injection in the evidence

Covered in `docs/UNDERWRITING.md`. The defense in depth is: deterministic caps run after the
model, the model's only outputs are a letter and a boolean, and money is bounded by limits.
An injection that shifts B to A buys at most a 45 bps better price and a higher ceiling for
that buyer; it cannot create capacity, bypass the two-default rule, or move funds.

### 3. SSRF through evidence URLs

`_valid_url` rejects anything that is not https, and `_is_public_host` rejects localhost,
private ranges, `169.254.x`, `.internal`, `.local`, and bare IPs. A malicious supplier cannot
point the validator network at its own metadata service. This is a URL-shape check, not a DNS
rebinding defense; DNS-level egress filtering belongs in the runner, not the contract.

### 4. Relayer inflates or fakes a position

`record_funding` takes only an invoice id and a transaction hash. It recomputes
`face * (10_000 - discount) / 10_000` from stored state, re-checks remaining capacity, then
re-reads the Base receipt and requires **exactly one** pool `Funded` event for this invoice,
buyer, supplier, face, advance, and due date, plus a USDC transfer from the pool to the
supplier of at least the advance. A relayer that submits a transfer to itself, a failed
transaction, a short payment, or another invoice's funding is rejected before any state
changes. A second funding of the same invoice is rejected by the `APPROVED → FUNDED`
transition and by the global `used_tx_hashes` map. The desk also refuses to call
`record_funding` without a 64-hex Base hash.

### 5. Forged or replayed settlement

- Funding: `usedReceipt[invoiceKey]` and `positions[invoiceKey].status != None` make a second
  funding impossible; the EIP-712 digest covers invoice, buyer, supplier, face, advance, due
  date, nonce, evidence hash, and acceptance hash. Changing any field invalidates the
  signature; the Foundry suite tests tampering, wrong signer, replayed receipt, and a
  face/advance mismatch.
- Buyer acceptance: funding additionally requires the buyer-signed `BuyerAcceptance` and
  compares every field with the funding receipt. The attestor verifies that buyer signature
  against `buyer_wallet` before signing. A buyer registration alone is not acceptance.
- Loss: `usedLoss[invoiceKey]` plus `lossAmount ≤ advance` plus `now ≥ dueAt + gracePeriod`.
  An attestor cannot write off a healthy position early, and cannot write off more than the
  pool paid.
- Cross-chain replay: the domain includes `chainId` and the pool address. A test asserts that
  a digest computed for another chain id is rejected.

### 6. A lying RPC invents a repayment

The contract requires a `Repaid` event from the configured pool with
`topics[1] == keccak256(invoice_id)`, exactly one such event, event amount at least face, and
USDC transfers into the pool totalling at least face. A bare ERC-20 transfer cannot close an
invoice because it does not name the receivable. If the payer is not the listed buyer wallet,
the receivable closes but the buyer earns no repayment count or grade improvement
(`buyer_paid = false`), so a supplier cannot buy its buyer a clean record.

An RPC that fabricates a receipt can still fake a settlement, because the contract trusts one
RPC's response. The attack is "collude with the RPC to mark your own debt settled"; the pool
would hold no USDC, so LPs lose accounting truth, not assets. Production should require
agreement between two independent RPCs (see below). `strict_eq` is used because a finalized
receipt is immutable, so all honest nodes must see identical bytes.

### 7. Duplicate financing

Two suppliers financing the same receivable against the same buyer is the classic trade-finance
fraud. The fingerprint (`buyer_id | amount | tenor | normalised description`) stops the exact
duplicate deterministically, before any model call. It does not stop a variant with a
different amount; the supplier open-exposure cap and the buyer's capacity bound the total
damage from one fraudulent supplier. Tests cover duplicate and self-invoiced deals.

### 8. Share-price manipulation

- Donation before the first deposit: with `totalSupply == 0`, shares are minted at
  `amount`, so a griefer who donates USDC first makes the first LP's shares worth less. The
  attacker donates real value, so the attack is expensive griefing, not profit; still, a
  deployment should seed the pool with a small deposit before opening it.
- Rounding: shares and assets use integer division that rounds in the pool's favour by at
  most one unit; deposit reverts on zero shares, withdraw reverts on insufficient idle.
- Withdrawal is bounded by `idleLiquidity()`, so an LP cannot drain cash that is out on
  advance, and a run on the pool is a queue, not a bank run.

### 9. Owner and key compromise

The owner can pause funding, set limits, rotate the attestor, and re-point the pool/RPC. It
cannot transfer USDC out, mint shares, or write off a position. The attestor can sign
receipts, but only ones the pool will independently validate. Both keys are single points of
liveness and should be multisigs with a timelock in production; the owner especially, because
a malicious owner could point the contract at a fake "USDC" and a fake RPC and then mark every
invoice paid. That is the strongest argument for a timelock on `set_pool` and `set_config`.

### 10. Denial of service on underwriting

Every round fetches three URLs and calls a model. Only the invoice's supplier (or the owner)
can start a round, so a passer-by cannot burn an attempt at a bad moment. Attempts are capped
at 3 and resubmissions at 2, so even the supplier cannot loop the validators.
`max_supplier_open` bounds exposure. Evidence size is capped per source and in total. A
permanently dead URL burns one attempt, which is a deliberate trade against griefing.

## Invariants the tests assert

| Invariant | Where |
| --- | --- |
| Funding does not move the share price | `WeselPool.t.sol` |
| Deposit/withdraw round-trip at par with no positions | `WeselPool.t.sol` |
| A position can be funded once | `WeselPool.t.sol` |
| A receipt signed for another chain or pool fails | `WeselPool.t.sol` |
| Write-off before grace fails, above book fails | `WeselPool.t.sol` |
| Buyer exposure is released on repay and write-off | `WeselPool.t.sol` |
| Pause blocks funding but not withdrawal | `WeselPool.t.sol` |
| Grade D, two defaults, no capacity decline before any fetch | `test_wesel.py` |
| Wallet not listed caps at C, one default caps at C, >50% utilisation caps at B | `test_wesel.py` |
| Validator rejects a leader with a different grade, wallet flag or evidence set | `test_wesel.py` |
| Funding requires buyer acceptance, one matching `Funded` event and the pool→supplier advance | `test_wesel.py` |
| Reused/malformed funding hash rejected | `test_wesel.py` |
| Repayment requires one matching `Repaid` event, face amount, and received USDC | `test_wesel.py` |
| Reused repayment hash rejected; third-party payer earns no reputation | `test_wesel.py` |
| A receivable is written off after the 180-day workout window | `test_wesel.py` |
| Manual repayment is owner-only, unique, stamped, and reputation-neutral | `test_wesel.py` |
| Default is gated by grace, then cooldown | `test_wesel.py` |

Run them:

```bash
cd wesel && .\.venv-test\Scripts\python.exe -m pytest tests -x -q   # 52
forge test                                                        # 28
cd scripts && npm test                                            # 15
```

## Accepted risks

- **Unsecured credit.** Nothing is pledged. A default is a real loss, and the model prices it.
- **Evidence staleness.** A treasury page that was accurate yesterday is still what validators
  read today. The 7-day grace and re-adjudication exist because evidence changes.
- **Model error.** Grade A is a probability, not a promise; the pool's A limit is 750k, and a
  single A default can still be material.
- **No legal recourse in the contract.** The receivable ledger is evidence, not a judgment.
- **Attestor liveness.** If the attestor stops signing, funding and write-off stop. The pool
  has no self-service path to market a position, by design.
- **Single RPC for funding and repayment proofs.** Documented above; the fix is two-RPC
  agreement.
- **Permissionless repayment is accounting-only for third parties.** `WeselPool.repay` accepts
  any payer, and a third party can settle an invoice. The contract now records
  `buyer_paid = false` and does not increment the buyer's repayment count or grade unless the
  `Repaid` event's payer is the listed buyer wallet. The receivable still closes, which is
  correct: the debt was paid.
- **Owner-appointed controller on a contract wallet.** The owner can set the EOA `controller`
  for a contract-wallet buyer, and that EOA may then `confirm_buyer` / `accept_invoice` for the
  wallet without the wallet's cooperation. This is consistent with the owner already curating
  listings and verification, and it cannot move money: the pool releases funds only for the
  wallet's own EIP-1271 witness with `msg.sender == buyer`. The residual risk is a receivable
  ledger that claims an acceptance the buyer did not intend; the capital ledger stays
  cryptographic. Owner-signed controller changes bump `buyer_controllers` and are visible in
  `get_buyer`.
- **Owner manual settlement is reputation-neutral.** `record_repayment_manual` closes an
  invoice without a transfer proof, is permanently stamped `MANUAL`, uses the unique-hash
  set, and does not credit the buyer's repayment count, the buyer's grade, or the supplier's
  repayment count.

## Production checklist

1. Two independent Base RPCs, agreement required for `record_funding` and `record_repayment`.
2. Replace the attestor with an IC-to-EVM emit on finality; keep the attestor as a rate-limited
   fallback.
3. Timelock the owner; multisig the attestor and relayer.
4. Seed the pool before opening deposits, and set `maxBuyerExposure` to a fraction of TVL.
5. Add a circuit breaker on write-off volume per epoch.
6. Independent audit of `WeselPool.sol`, `wesel.py`, and `attest.mjs` (the digest path is the
   highest-value target).
7. Monitoring: share price, `totalBook` vs `totalFace`, stale invoices past due, failed
   underwriting rate, attestor signature latency.
8. Point `base_rpc` at an endpoint you control, not a public one, and monitor its answers.
