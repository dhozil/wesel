# Live verification — 30 November 2026

This page records what was actually executed against the deployed testnet contracts, not what
the unit tests intend to prove. The latest independent buyer/seller cycle completed on
**30 November 2026 at 16:20 UTC+7**. Every IC transaction below reached `FINALIZED`; the leader
result was `SUCCESS` unless the row explicitly says otherwise. Base writes were checked through
their receipts and USDC `Transfer` logs. Adversarial transactions were really mined and rolled
back on chain.

| Item | Value |
| --- | --- |
| GenLayer network | Studionet (`61999`) |
| Intelligent Contract | [`0x249eB0Eb4231321b614a35ED797a44dd4eF72001`](https://explorer-studio.genlayer.com/address/0x249eB0Eb4231321b614a35ED797a44dd4eF72001) |
| Base Sepolia pool | [`0xaac665b2410ce6ed760c5c1b7a236e590a5021dc`](https://sepolia.basescan.org/address/0xaac665b2410ce6ed760c5c1b7a236e590a5021dc) |
| Base Sepolia USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| Owner / relayer / attestor | `0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0` |
| Seller / supplier | `0x99bF44395CaC814E671ADFF8b69d968Fac4e5Db3` |
| Buyer | `0x0Eb9431eDdbF170d2224F4f9E47D4DD68b6c44bc` |
| Invoice | `live-inv-mx31yemo` — 10 USDC, 7 days, grade C |
| Buyer record | `live-buyer-mx30wi8v` — ACTIVE, verified, limit 75,000 USDC |

## What the independent cycle proved

Three distinct keys were used. The owner relayed funding but did not pay the buyer's debt; the
seller created and underwrote the invoice; the buyer confirmed its own registration, approved USDC
and called `repay` from its own Base Sepolia wallet.

| Step | Signer | Call | Transaction | Observed |
| --- | --- | --- | --- | --- |
| Register buyer | owner | `register_buyer('live-buyer-mx30wi8v', …)` | `0x38130ab36e480d28d85f7bbbdb3bc94f6e924dc4b35d249c785de4b879f87be3` | `FINALIZED`, buyer ACTIVE after its own confirmation |
| Lower floor | owner | `set_config('min_invoice', 10_000_000)` | `0x22775f5c27c7af320ca4228d4a7486219cf583891ec858a3db40b6ed15dbba5c` | `FINALIZED` |
| Create invoice | seller | `create_invoice('live-inv-mx31yemo', …)` | `0x71d8b28cbf9d16e9acfe49e4b427d31ae67dc291dffbfc55260ec728a2e14528` | `FINALIZED`; 10 USDC, 7 days |
| Underwrite | seller | `underwrite('live-inv-mx31yemo')` | `0x6afc610f105d600586046704d9db9741ce76ed986d54fdec5fff7590d0072d54` | `FINALIZED`; grade C, advance 9.96 USDC, 40 bps |
| Fund | owner LP | `fund(receipt, signature)` on Base | `0xacc664d9e939a4c14809b4123d172c20105e852e9e681ec7fab894473f45b37a` | success; pool → seller 9.96 USDC |
| Record funding | owner relayer | `record_funding(invoice, baseTx)` | `0xb645f913a8d9d8853ecd6a0af6af2ad6855ec247f1cad2f4bb819441df70f382` | `FINALIZED`; invoice FUNDED |
| Approve USDC | buyer | `approve(pool, 10 USDC)` on Base | `0xa9ed25e70380d7225c0fccff33005fb3e2d5c59d3beb88f726fbfc40360168fa` | success |
| Repay | buyer | `repay(invoiceKey, 10 USDC)` on Base | `0xa4af3302f96b4f29f9739eb656d43b2c580ad2173f94a39c4a1de6655f2dbe96` | success; buyer → pool 10 USDC |
| Record repayment | buyer | `record_repayment(invoice, baseTx)` | `0x2ca7a9b04675b9951fe6065d78e7e80c91dd09b482f5e35d4782d942ea1764fe` | `FINALIZED`; REPAID, `source=RPC` |
| Restore floor | owner | `set_config('min_invoice', 50_000_000)` | `0xffc502c7ca7fd7d26dcc17c44a9ad8eda114afe4b97a643b43a3970da270efda` | `FINALIZED` |

The buyer's registration was confirmed from its own wallet: `confirmed_at=1796028429`, and
`get_buyer` returns `status=ACTIVE`, `verified=true`. The buyer's confirmation transaction is part
of the same registration flow; the final state, not a screenshot, is the evidence.

### Underwriting result

`get_invoice('live-inv-mx31yemo')` returned:

```json
{
  "status": "REPAID",
  "grade": "C",
  "advance_amount": 9960000,
  "discount_bps": 40,
  "attempts": 1,
  "repaid_amount": 10000000,
  "repayment_source": "RPC",
  "risk_flags": "PLACEHOLDER_EVIDENCE,UNVERIFIED_TREASURY,NO_BUYER_PAYMENT_HISTORY,UNVERIFIED_DELIVERY,TESTNET_SETTLEMENT,wallet-not-on-treasury-page"
}
```

The evidence URLs for this test were the labelled `example.com` fixture, so the model correctly
flagged placeholder evidence and returned grade C. That is a test grade, not a real credit
assessment. The digest binding is still real:

```text
evidence_urls = treasury=https://example.com | governance=https://example.com | po=https://example.com | delivery=https://example.com
SHA-256        = 0xed97f7078d8f5d8c3440cd548a19730c62685b4691f636a3a70e968631cea576
evidence_hash  = 0xed97f7078d8f5d8c3440cd548a19730c62685b4691f636a3a70e968631cea576
```

## State reads after the cycle

| Read | Observed |
| --- | --- |
| `get_config()` | `min_invoice=50` USDC, `max_invoice=250,000` USDC, tenor 7–180 days, `paused=false`; relayer `0x3958…98E0`; pool `0xaac6…21dc` |
| `get_stats()` | 3 buyers registered, 2 confirmed, 5 invoices created, 4 approved, 2 funded, 2 repaid, 0 declined, 0 defaulted; `advance_volume=29.61` USDC; `write_off_volume=0` |
| `get_buyer('live-buyer-mx30wi8v')` | ACTIVE, verified, grade C (`grade_source=REPAYMENT`), limit 75,000 USDC, lifetime advanced 9.96 USDC, lifetime repaid 10 USDC, outstanding 0, available 75,000 |
| `get_invoice('live-inv-mx31yemo')` | 10 USDC face, 9.96 USDC advance, 40 bps, `REPAID`, `repaid_amount=10,000,000`, `repayment_source=RPC`, funding and repayment Base hashes set |
| `get_supplier(seller)` | 1 invoice, 1 funded, 1 repaid, `open_face=0` |
| `settlement_receipt('live-inv-mx31yemo')` | `kind=FUND`, `face_amount=10,000,000`, `advance_amount=9,960,000`, `status=REPAID`, nonce `1796030213` |
| `get_invoices('ALL',100,0)` | 5 rows: 2 REPAID, 2 APPROVED, 1 DRAFT |
| `get_buyers(100,0)` | 3 rows, including the independent buyer above |

The live book also still carries the two earlier integration invoices and Buyer A/B rows. They
are permanent testnet history, not fixtures invented by the frontend.

## Base Sepolia settlement

| Item | Value |
| --- | --- |
| Pool `totalAssets` | **20.04 USDC** |
| Pool `totalSupply` | **19.65 shares** |
| Pool `idleLiquidity` | **20.04 USDC** |
| Implied share price | **1.0198** |
| Seller USDC | 33.96 (24.00 before + 9.96 advance) |
| Buyer USDC | **4.90** (14.90 before − 10.00 repayment) |
| Pool USDC | 20.04 |
| Owner USDC | 20.00 (unchanged) |

The funding receipt is decisive:

```text
0xacc664d9e939a4c14809b4123d172c20105e852e9e681ec7fab894473f45b37a
status  = success
from    = 0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0 (owner LP)
to      = 0xaac665b2410ce6ed760c5c1b7a236e590a5021dc (pool)
Transfer pool -> seller 0x99bF...5Db3 = 9.96 USDC
```

The repayment receipt is the proof that this was buyer money:

```text
0xa4af3302f96b4f29f9739eb656d43b2c580ad2173f94a39c4a1de6655f2dbe96
status  = success
from    = 0x0Eb9431eDdbF170d2224F4f9E47D4DD68b6c44bc (buyer)
to      = 0xaac665b2410ce6ed760c5c1b7a236e590a5021dc (pool)
Transfer buyer -> pool = 10.00 USDC
```

`getTransaction('0x2ca7…64fe').sender` is also the buyer wallet. The IC's `record_repayment`
entry point is deliberately permissionless: anyone may submit a real receipt, but the contract
re-reads the Base transaction, requires a successful USDC transfer to the pool of at least face
value, and only then marks the invoice paid. The economic payer is the buyer; the caller was the
buyer too.

## Write fees

Every IC write in the latest cycle used the write-specific estimator and passed the complete
envelope:

```ts
const fees = await client.estimateTransactionFeesForWrite({
  account, address, functionName, args, value: 0n,
})
await client.writeContract({
  account, address, functionName, args,
  fees: {
    distribution: fees.distribution,
    messageAllocations: fees.messageAllocations,
    feeValue: fees.feeValue,
  },
})
```

Observed fees (GEN, 18 decimals): `set_config` and `create_invoice` 0.000377414400010352;
`underwrite` 0.000387168000010352; `record_funding` 0.000377817600010352; `record_repayment`
0.000377990400010352. This is why the old `fees are required on this chain` error no longer
appears: the UI and the scripts never call `writeContract` without an envelope on a hosted chain.
The UI first tries `estimateTransactionFeesForWrite` and falls back to the documented generic
`estimateTransactionFees({})` if the exact simulation cannot run. Deployment and the adversarial
reverts deliberately use the generic estimate so a known revert can be mined and inspected.

## Adversarial writes

`estimateTransactionFeesForWrite` simulates first, so a revert would normally stop the wallet
before broadcast. The suite deliberately asks for **generic fees** with
`estimateTransactionFees({})`, passes them to `writeContract`, and then reads
`consensus_data.leader_receipt[0].result.payload`. Each row below is therefore a real
transaction that reached consensus and rolled back with the contract's own message. These were
executed against the same deployment before the latest cycle; they remain valid guards.

| Attack | Rejection | Transaction |
| --- | --- | --- |
| Register while the book is paused | `[EXPECTED] protocol is paused` | `0x8037984eb7212018eedec4029394b4e6c3238a91561bc5c81e0b1b810fdc131f` |
| Underwrite an already-approved invoice | `[EXPECTED] invoice is not awaiting underwriting` | `0x53e2b2e727c4d6e90bf7281f862e36b78394ba03d43d4b9dfd5c8ace09d86b8c` |
| Confirm a buyer from a wallet that is not the listed one | `[EXPECTED] only the listed buyer wallet can confirm` | `0x95f6f3a14b09ce968b10105079aed87cd18bee4beac9d9fe895a68b41cad3e58` |
| Repay an approved but unfunded invoice | `[EXPECTED] invoice is not open` | `0x4c0058137226ed60e416461e2bda2f886e8b118106d1d83f8efb5471e0966ff6` |
| Adjudicate default on an unfunded invoice | `[EXPECTED] invoice is not open` | `0x6e684b7e97f3624c6d97c2b689d022882976a090d131bf643420e16b1c9a2d65` |
| Record a made-up Base funding hash | `[EXTERNAL] transaction receipt not found` | `0xfbe34fc1b58cbfe5b4a75082f7cb3903efdd844202e5806dd613236681c57e85` |
| Record a **real** Base transaction that transferred no USDC to the supplier | `[EXPECTED] funding transfer is below the advance` | `0xcbe6131796817d8025cdbf20fb1e8ef27d90f5f1805cfe4fb44e8b2653c52639` |
| Re-create the same buyer/amount/tenor/description fingerprint | `[EXPECTED] duplicate invoice fingerprint` | `0x9d74cf85aabb842144a56920d74b136b09745be6fac1e67deac1c82b844a7aa3` |
| Create a 1 USDC invoice | `[EXPECTED] amount outside the invoice bounds` | `0xbaa486c130b1ca06715a5ee95514880ed52e211729af688eee04adfc45a06003` |
| Buyer finances its own invoice (buyer wallet = supplier) | `[EXPECTED] a buyer cannot finance its own invoice` | `0x8fd589784dbfb43fb4f99cca2875451251e71bfc15551e439debb2c468153e6f` |
| Set an unknown config key | `[EXPECTED] unknown config key` | `0x5b3fdabed01f32016f7fd27594316f102bb878f55157ed430ad484825ec836bb` |

After all eleven attempts, the approved invoice used for the replay still had no `funding_tx`.
Nothing was written by a rejected transaction. The real-receipt row used Base pause tx
`0x5a7d1b8ace327fa5215fde42072d222fc55797e15c5a8f3b453569b0835e2e1b`: the IC fetched it
successfully, saw no pool → supplier USDC `Transfer`, and rejected it. A fake hash and a real but
unrelated hash therefore fail at different layers.

## Base pool guards

The pool reads after the cycle: `totalAssets=20.04`, `totalSupply=19.65`, `idleLiquidity=20.04`.
Immutable wiring is unchanged: canonical USDC, owner and attestor are the deployer,
`gracePeriod=604800`, `maxFaceAmount=1,000,000`, `maxAdvanceAmount=1,000,000`, and
`maxBuyerExposure=250,000`.

Guard checks (gas estimation reverted, so no transaction was mined — the expected outcome for a
call that can never succeed):

| Call | Revert |
| --- | --- |
| `deposit(0)` | `AmountOutOfBounds()` |
| `withdraw(0)` | `InsufficientShares()` |
| `repay(0x00…,0)` | `UnknownPosition()` |
| `writeOff(zero receipt, 0x)` | `UnknownPosition()` |
| `fund(zero receipt, 0x)` | `AmountOutOfBounds()` |

## What was not executed, and why

- **Successful write-off.** The latest position was repaid, not overdue. Foundry covers the
  success path, loss bounds, and one-time receipts.
- **Adjudicated default.** Requires a funded position past its due date plus the grace period.
  The bounded 180-day path is covered by direct-mode tests.
- **`record_repayment_manual`.** Owner-only, destructive to credit history, and deliberately not
  run against the demo book. Its guard and `MANUAL` stamp are covered by direct-mode tests.
- **Pool signature forgery.** The pool has idle liquidity, so a crafted receipt can reach the
  signature check; it is covered by the Foundry suite with funded fixtures rather than a live
  forged signature.
- **A real credit assessment.** The buyer evidence is the labelled `example.com` fixture. The
  grade C is the model's response to that test input, not an underwriting opinion about the
  buyer. The payment, receipt verification and settlement are real.

## Reproduce

The three-key driver is committed. It never prints a private key; it prints addresses, fees and
transaction hashes only.

```powershell
cd frontend
$env:OWNER_KEY='0x...'
$env:SELLER_KEY='0x...'
$env:BUYER_KEY='0x...'
node scripts/live-cycle.mjs
```

The buyer must already hold Base Sepolia USDC and ETH. `AMOUNT_USDC`, `TENOR_DAYS`, `BASE_RPC`,
and `EVIDENCE_URL` are optional. To resume an existing row without registering again, set
`BUYER_ID` and/or `INVOICE_ID`. The shared fee helper is `scripts/write-fees.mjs`.

The adversarial replay is parameterised by an approved invoice:

```powershell
cd frontend
$env:GENLAYER_KEY='0x...'
npm run test:live:adversarial -- itest-inv-mx2r6w7r itest-buyer-mx2r6w7r
```

Offline gates:

```powershell
cd wesel
python -m pytest tests -q          # 35 passed
forge test                         # 21 passed
```

## State left behind

Three clearly labelled buyers remain: the two older integration buyers and the independent
`live-buyer-mx30wi8v`. Five invoices remain: two REPAID, two APPROVED, one DRAFT.
The pool holds **20.04 USDC** against **19.65 shares**; the invoice floor is back at **50 USDC**.
The contract has no delete, so these are permanent testnet rows.

Everything here is testnet-only and unaudited. The USDC has no real value.