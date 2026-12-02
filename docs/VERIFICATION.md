# Live verification

This page records what was actually executed against deployed testnet contracts, not what the
unit tests intend to prove. The current Route A deployment is documented first, then the earlier
EOA-buyer deployment, and the legacy pre-remediation cycle as an archive.

## Route A deployment — contract-wallet buyer — 2 December 2026

| Item | Value |
| --- | --- |
| GenLayer network | Studionet (`61999`) |
| Intelligent Contract | [`0x3B160cdBC3D70467174356D252149FFBCBA6cDA8`](https://explorer-studio.genlayer.com/address/0x3B160cdBC3D70467174356D252149FFBCBA6cDA8) |
| Base Sepolia pool | [`0xe348C3c426e553BC536eF1D081b4D0E595FD02FD`](https://sepolia.basescan.org/address/0xe348C3c426e553BC536eF1D081b4D0E595FD02FD) |
| Base Sepolia USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| Owner / seller / attestor | `0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0` |
| Buyer wallet (contract) | `0xdfeEdFE7493Aa9e9A15cBE5bea9a1302fF289a2e` — `BuyerSmartWallet` |
| Buyer controller (EOA) | `0xD92eBB228e9385Ea90a852387aA1c4162B2ec009` |
| Buyer record | `live-1271-buyer-mx5mct2z` — ACTIVE, wallet and controller as above |
| Invoice | `live-1271-inv-mx5mct2z` — 5 USDC, 7 days, grade C, 40 bps |
| Due date | `2026-12-09 04:26:08 UTC` (`1796790368`) |
| Acceptance hash | `0x0b345794a3ffa2df8de2f41e5236bda040897a67e3710f8378f0be4159be672b` |
| Funded invoice final state | `REPAID`; `repayment_source=RPC`; `buyer_accepted_by` is the wallet |
| Pool after the cycle | `totalAssets=6020000`, `totalSupply=6000000`, `idleLiquidity=6020000` |

### Calls and observed results

| Step | Signer | Call | Transaction | Observed |
| --- | --- | --- | --- | --- |
| Register buyer | owner | `register_buyer('live-1271-buyer-mx5mct2z', …, wallet)` | `0xa7fc3fea6da5c6769b8326a98ed83d4657bac53963e1ab23bad82ce2720350b6` | `FINALIZED` |
| Set controller | owner | `set_buyer_controller('live-1271-buyer-mx5mct2z', 0xD92e…)` | `0x7562cfa4fe84851fd0d403a10b7a21eb80bba06948da51c752fdb244f1478486` | `FINALIZED` |
| Confirm buyer | controller | `confirm_buyer('live-1271-buyer-mx5mct2z')` | `0xe84655a6d571c5221a5a603a5ecbad1481e93a22bd65a2f328a8bb49931d171e` | `FINALIZED`; ACTIVE |
| Lower floor | owner | `set_config('min_invoice', 5_000_000)` | `0x4784bbfc2df261652508bd74282cee8a5f2de430e7ecfb6730ade26869891541` | `FINALIZED` |
| Create invoice | owner/seller | `create_invoice('live-1271-inv-mx5mct2z', …)` | `0x52f60114209795fbf27e785b02f7b2e0171fae9d43c1fd3e7d5dc58458775360` | `FINALIZED` |
| Underwrite | owner/seller | `underwrite('live-1271-inv-mx5mct2z')` | `0x5f96663bc6ba52338e20dff381eebbfda823edbf6a4e0a47e6ea68e834bd3efa` | `FINALIZED`; APPROVED, advance 4.98 |
| Accept invoice | controller | `accept_invoice('live-1271-inv-mx5mct2z')` | `0xda9c8ea78a15d9ae3af62bf994df4142d21e83c3c5202cdddc6b444ae3da60d3` | `FINALIZED`; `buyer_accepted_by` = wallet |
| Enrol witness | relayer | `acceptInvoiceAsContract(wallet, key, digest, notAfter, sig)` | `0x6baad663f2fda34e165059bb6edd8f363396876a018806cb7bafae357f2f1b66` | success; witness `0xc39fac4f…afd2` recorded |
| Relayer fund attempt | owner | `fund(receipt, acceptance, '', attestorSig)` | none | reverted before any transfer |
| Pool fund | wallet | `wallet.execute(pool.fund(…))` | `0xe9627c231728aa3b6c901abfa7bfd437caced3861fbea18710b11be01e202253` | success; pool → supplier 4.98 USDC |
| Funding mirror | owner | `record_funding('live-1271-inv-mx5mct2z', baseTx)` | `0x7164af323adb606803501ddf5d56fa5a0e64915a110e93e9c0fb5e0cd607aac4` | `FINALIZED`; FUNDED |
| Send face value | owner | `usdc.transfer(wallet, 5 USDC)` | `0xa8826ca6bfdd9f3cb7fafb4c7b81461ede39e26dabe12d8ad31209f6a00e6398` | success |
| Approve USDC | wallet | `wallet.execute(usdc.approve(pool, 5 USDC))` | `0x983b8e5a5fa233ad0ec187706e3f668ae5f0e3186ee8ce5b509ac2449eed7b38` | success |
| Repay | wallet | `wallet.execute(pool.repay(key, 5 USDC))` | `0x6514eaca5c4eec156e69a1f7506b510966497f1f14419b4b0a5fed660e438170` | success; wallet → pool 5 USDC |
| Repayment mirror | owner | `record_repayment('live-1271-inv-mx5mct2z', baseTx)` | `0xa38a564d5db22d25f5c167051a094db722fcd201bf290eeda03bfd1527606974` | `FINALIZED`; REPAID, `RPC` |

### Route A proof

The controller signed the GenLayer intent, but it never signed a pool receipt: `buyer_accepted_by`
is the wallet `0xdfeE…9a2e` and the funding was sent by the wallet itself, so
`msg.sender == receipt.buyer`. The pool holds the witness `0xc39fac4f…afd2`, bound to this pool,
invoice key `0xfb1d5ad9…63dec`, the acceptance digest and a deadline one hour out; it is written
once and re-checked at funding.

The relayer's `fund` call was simulated with the same signed receipt and an empty buyer signature
and reverted; only the wallet's `execute(fund)` produced a `Funded` log and the 4.98 USDC
transfer. `record_funding` then re-read that Base receipt and required it to match the finalized
credit-book terms. Repayment ran through two more wallet `execute` calls, so the payer recorded
in the `Repaid` event and in the GenLayer mirror is the contract wallet.

## Earlier remediated deployment — EOA buyer — 2 December 2026

| Item | Value |
| --- | --- |
| GenLayer network | Studionet (`61999`) |
| Intelligent Contract | [`0x38DF2A4322CC65364707702Ae15a12f496700b2A`](https://explorer-studio.genlayer.com/address/0x38DF2A4322CC65364707702Ae15a12f496700b2A) |
| Base Sepolia pool | [`0x69aCA825D721Cf439FC75221DD74EaED12c5C2bd`](https://sepolia.basescan.org/address/0x69aCA825D721Cf439FC75221DD74EaED12c5C2bd) |
| Base Sepolia USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| Owner / seller / attestor | `0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0` |
| Buyer | `0xD92eBB228e9385Ea90a852387aA1c4162B2ec009` |
| Invoice | `live-inv-mx5j7obd` — 10 USDC, 7 days, grade C, 40 bps |
| Buyer record | `live-buyer-mx5j7obd` — ACTIVE, verified, limit 75,000 USDC |
| Due date | `2026-12-09 02:56:58 UTC` (`1796785018`) |
| Funded invoice final state | `REPAID`; `repayment_source=RPC`; `buyer_paid=true` |

### Calls and observed results

| Step | Signer | Call | Transaction | Observed |
| --- | --- | --- | --- | --- |
| Register buyer | owner | `register_buyer('live-buyer-mx5j7obd', …)` | `0x83c543e73fe39e23870c88c37b562d85632587b5390df08c28fd5e33aff47322` | `FINALIZED` |
| Confirm buyer | buyer | `confirm_buyer('live-buyer-mx5j7obd')` | `0x2f0e25cbbb02dd1cb09b5f1771d7241917e1c1731e799e20055ea5e7b891c1ce` | `FINALIZED`; ACTIVE, verified |
| Lower floor | owner | `set_config('min_invoice', 10_000_000)` | `0x51647d947e71c9344626ee7964af00b0a97070212eaeaaa9384c4c07f5dcaf02` | `FINALIZED` |
| Create invoice | owner/seller | `create_invoice('live-inv-mx5j7obd', …)` | `0x15ec4064759526413737a21f0b9e6dbd453fc4cd5a525c11083d619097126633` | `FINALIZED` |
| Underwrite | owner/seller | `underwrite('live-inv-mx5j7obd')` | `0x70598ab1cdaddf84fa9e3cca3e3f5d5f71e720f707501376bedb1b615bdc424e` | `FINALIZED`; APPROVED, advance 9.96, due as above |
| Accept invoice | buyer | `accept_invoice('live-inv-mx5j7obd')` | `0x2f0b31d28fb07dca768ae28a4b893045e344aa55dc1a51bd163079a5dd09c2f4` | `FINALIZED`; accepted by buyer at `1796180271` |
| Approve USDC | buyer | `approve(pool, 10 USDC)` on Base | `0x16c87156a29eaf8032c032fc7634bc6b9e02d972ab36dd67478d0bc46960e04e` | success |
| Pool fund | owner LP | `fund(receipt, acceptance, buyerSig, attestorSig)` | `0xb9310c0bd519425d85711e73bd4d99eff1bb29eeef06f2394685742291962735` | success; pool → supplier 9.96 USDC |
| Funding mirror | owner | `record_funding('live-inv-mx5j7obd', baseTx)` | `0xbcc10cb2cbddce17b877ef42a081e3d416cbc861927d188fec23e90640046ae1` | `FINALIZED`; FUNDED |
| Repay | buyer | `repay(invoiceKey, 10 USDC)` | `0xaac991cefcedf909f16040f50fa57ebff95cee775ec4799143b7ec862b0ebffe` | success; buyer → pool 10 USDC |
| Repayment mirror | buyer | `record_repayment('live-inv-mx5j7obd', baseTx)` | `0x25af695a938edbfee67fcd7c5816abab050816a18bbf102829db84ea15155409` | `FINALIZED`; REPAID, `RPC` |
| Restore floor | owner | `set_config('min_invoice', 50_000_000)` | `0xc13aea2fce4c58a22cd4809cfa812df948a0d74f9bdd5c319a4f7d66fa6cebc9` | `FINALIZED` |

### Funding proof

The Base receipt `0xb931…2735` has status success and one pool `Funded` log. Decoding its
topics and data gives invoice key `0xe3dc4c77a63d9d109a8855c8305893a8f4610c35221df84bd347fbb9043ebe00`,
buyer key `0x1cde2963f3ae15d67aea6a41d4720d51cedd6e7b303eb964bbacc9df32caf7c2`,
supplier `0x3958a649b41cd7c8561f4233cc0f5b0469bc98e0`, face `10000000`, advance `9960000`, dueAt
`1796785018`. The same receipt contains the USDC transfer from pool to supplier for `9960000`.
`record_funding` accepted only after that event matched the finalized credit-book terms, and its
own transaction finalized.

### Buyer acceptance and decision finality

The buyer's acceptance is invoice-specific: `buyer_accepted_at=1796180271`, `buyer_accepted_by`
is the buyer wallet, and `acceptance_hash` is
`0xc8eec80a03bf09991438f040ab43caaab57570ff65c75eec08651e10dd0b5f10`. The attestor helper
read `settlement_receipt` at `LATEST_FINAL`, verified the acceptance signature against the
invoice terms, and signed the funding receipt. Before signing it called
`assertDecisionFinal` on the underwrite transaction. Studio's `waitForFinalization` returns
numeric enums (`7` for FINALIZED, `1` for FINISHED_WITH_RETURN), so the helper normalizes both
numeric codes and names; that fix was required by this live run and is covered in
`scripts/attest.test.mjs`.

### Repayment proof

The Base receipt `0xaac9…bffe` has status success and one pool `Repaid` log: invoice key
`0xe3dc…be00`, payer `0xd92ebb228e9385ea90a852387aa1c4162b2ec009`, amount `10000000`, profit
`40000`. The pool received 10 USDC from the buyer; the buyer's USDC balance went to 0. The
mirror transaction finalized and set `repaid_amount=10000000`, `buyer_paid=true`,
`settled_at=1796180629`.

### Final values

At the close of the funded cycle: `totalAssets=10040000`, `totalSupply=10000000`,
`idleLiquidity=10040000`; supplier USDC `9960000`; buyer USDC `0`; credit-book stats
`funded=1`, `repaid=1`, `advance_volume=9960000`, `buyer_acceptances=1`,
`buyers_confirmed=1`. The live gate below later added one approved, unfunded invoice, so the
current stats show `approved=2`, `buyer_acceptances=2`, `buyers_registered=2`, while
`funded=1` and `repaid=1` are unchanged.

### Live gate checks

The live gate deliberately submitted two real GenLayer transactions that had to fail. Its
invoice `live-gate-mx5jrg3p` is 50 USDC, 7 days; it was never funded.

| Step | Call | Transaction | Observed |
| --- | --- | --- | --- |
| Set floor | `set_config('min_invoice', 50_000_000)` | `0x37f3ff1e7cf524358cd4883af606ec0d04d3f3b0d3402019e2d881620f587649` | `FINALIZED` |
| Register gate buyer | `register_buyer('live-gate-buyer-mx5jrg3p', …)` | `0xbf0ab62a676ae6ca1c30c262dfee1b6fefb7e0b9938232e58aab6d6c96536727` | `FINALIZED` |
| Confirm gate buyer | `confirm_buyer('live-gate-buyer-mx5jrg3p')` | `0x1715f751b52f7ff5cf945a2914bf138478e8f9aa9976c1bd9b1c8953249a66d9` | `FINALIZED` |
| Create gate invoice | `create_invoice('live-gate-mx5jrg3p', …)` | `0x7f5acc2b17273f3b10f7956441d1007294d469b0553159e9b5e8f5e9b3ca516f` | `FINALIZED` |
| Underwrite | `underwrite('live-gate-mx5jrg3p')` | `0xad3de6a3178465a13594d6c6a5b416216f5166ea4db1d8b8ba5b8b19e2a32de7` | `FINALIZED`; APPROVED |
| Funding before acceptance | `record_funding('live-gate-mx5jrg3p', realBaseTx)` | `0x8e74bbc865791df5518c9271040fcbe52f870d333837a5504f2e28c1f87e39f8` | mined, rollback: `[EXPECTED] buyer has not accepted the invoice` |
| Accept gate invoice | `accept_invoice('live-gate-mx5jrg3p')` | `0xb490f5f3fcc91a9fbf082d996ace2ff56f9c12897973c280548bbe1da07367c1` | `FINALIZED`; accepted at `1796181272` |
| Replay after acceptance | `record_funding('live-gate-mx5jrg3p', sameBaseTx)` | `0x8579a7b6b6852bdce366a02fa539e4f5dfdf543c863409ca186c8628f73989cf` | mined, rollback: `[EXPECTED] transaction already used by another receipt` |

Final gate state: `APPROVED`, `funding_tx=""`, invoice key
`0x3adf4d611cf83f421d4d6895b6daed1e02f243d079d6946c3431529bc97ae47b`; global `funded`
remained 1. These are the two gates that source tests cover; both rejected on chain before any
Base RPC read or pool movement.

## Legacy live verification — 30 November 2026

> **Historical record — legacy deployment.** Every live address and transaction below belongs
> to the pre-remediation contract and pool. They do **not** enforce buyer invoice acceptance,
> invoice-bound `Funded`/`Repaid` events, or the global used-transaction map. This section is
> kept as evidence of the earlier cycle, not as evidence for the remediated source.

This legacy cycle completed on **30 November 2026 at 16:20 UTC+7**. Every IC transaction below
reached `FINALIZED`; the leader result was `SUCCESS` unless the row says otherwise. Base writes
were checked through their receipts and USDC `Transfer` logs.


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

### What the independent cycle proved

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

### State reads after the cycle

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

### Base Sepolia settlement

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

### Write fees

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

### Legacy adversarial writes (pre-remediation)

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

### Base pool guards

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

### What was not executed, and why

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

### Reproduce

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
.\.venv-test\Scripts\python.exe -m pytest tests/test_wesel.py -q   # 55 passed
forge test --match-contract WeselPoolTest                           # 46 passed
cd scripts; node --test attest.test.mjs                             # 18 passed
```

### State left behind

Three clearly labelled buyers remain: the two older integration buyers and the independent
`live-buyer-mx30wi8v`. Five invoices remain: two REPAID, two APPROVED, one DRAFT.
The pool holds **20.04 USDC** against **19.65 shares**; the invoice floor is back at **50 USDC**.
The contract has no delete, so these are permanent testnet rows.

Everything here is testnet-only and unaudited. The USDC has no real value.