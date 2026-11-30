# Live verification — 30 November 2026

This page records what was actually executed against the deployed testnet contracts, not what
the unit tests intend to prove. Every IC transaction below was broadcast, reached `FINALIZED`,
and was checked through `getTransaction` / the leader receipt; pool writes were checked through
`cast` receipts. Adversarial transactions were **actually submitted and rolled back on chain**;
they were not merely blocked by wallet-side simulation.

| Item | Value |
| --- | --- |
| GenLayer network | Studionet (`61999`) |
| Intelligent Contract | [`0x249eB0Eb4231321b614a35ED797a44dd4eF72001`](https://explorer-studio.genlayer.com/address/0x249eB0Eb4231321b614a35ED797a44dd4eF72001) |
| Base Sepolia pool | [`0xaac665b2410ce6ed760c5c1b7a236e590a5021dc`](https://sepolia.basescan.org/address/0xaac665b2410ce6ed760c5c1b7a236e590a5021dc) |
| Base Sepolia USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| Owner / relayer / deployer / attestor | `0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0` |
| GenLayer signer balance | ~19,432 GEN before the run; the run spent only execution fees |
| Pool USDC balance | 20 USDC; one 20 USDC position advanced and repaid |
| Pool shares | 19.65 held by the deployer; `totalSupply` 19.65 |

## Read surface

All nine public view methods were called against the live contract.

| Method | Observed |
| --- | --- |
| `get_config()` | owner and relayer as above; pool `0xaac6…21dc`; USDC `0x036c…cf7e`; `paused=false`; `min_invoice=50` (restored after the test); `max_late_days=180`; invoice range 50–250,000 USDC; tenor 7–180 days |
| `get_stats()` | 2 buyers registered, 1 confirmed, 3 invoices created, 3 approved, 1 funded, 1 repaid, 0 declined, 0 defaulted; `advance_volume=19.65` USDC, `write_off_volume=0` |
| `get_buyers(100,0)` | `Integration Buyer A` and `Integration Buyer B`, both grade C, limit 75,000 USDC each |
| `get_buyer('itest-buyer-mx2r6w7r')` | `ACTIVE`, verified, wallet `0x1111…1111`, grade C, `grade_source=REPAYMENT`, lifetime advanced 19.65 USDC, lifetime repaid 20 USDC, outstanding 0, 75,000 USDC available |
| `get_invoices('ALL',100,0)` | three invoices: 20 USDC `REPAID`, 101 USDC `APPROVED`, 100 USDC `APPROVED`; all grade C |
| `get_invoice('itest-funded-mx2skh0x')` | face 20 USDC, discount 175 bps, advance 19.65 USDC, `REPAID`, funding and repayment transactions set, `repayment_source=RPC` |
| `get_invoice('itest-inv-mx2r6w7r')` | face 100 USDC, advance 98.25 USDC; `due_at=0` because it was never funded |
| `get_invoice('itest-inv2-mx2rlovd')` | face 101 USDC, advance 99.2325 USDC |
| `get_supplier(owner)` | owner address, invoice count, and volume update after the funded cycle |
| `preview_quote('B',45)` | discount 135 bps, advance 9,865 bps — the README's 41,433 USDC example |
| `settlement_receipt('itest-funded-mx2skh0x')` | `kind=FUND`, face 20 USDC, advance 19.65 USDC, bound to the invoice |

The invoice's `evidence_urls` string was hashed in Node with SHA-256 and compared with
`evidence_hash`: `0xd9c443ead9bbb3526d5301ed214be36d196dab482276835d9387c0d212a71515` matched.
That is the same digest the contract's validator re-computes, so the evidence binding survives
a real consensus round.

## Successful writes

### Intelligent Contract

| Method | Value written | Transaction |
| --- | --- | --- |
| `pause(true)` | pause the book | `0xa9fe8efac4d3d0db219c3c177a21ddfdaa2ebb4bfd71949d9ceb82d5b26876d4` |
| `pause(false)` | reopen the book | `0xf1ef6632770a7df8ae15570c210724aa782eba1e935a1e1745c4c452488439bb` |
| `register_buyer('itest-buyer-…')` | Integration Buyer A, wallet `0x1111…1111` | `0x1614dfbb1cfc539051eda3276f7df7b5b92312a18ce789fd331ad9f8f8a8df1b` |
| `verify_buyer('itest-buyer-…')` | activate A after review | `0xcd31658abbe4bcdb25172d25b3ad801182d677b6ef2fb22e42882ff2154bc171` |
| `update_buyer_evidence` | refresh A's treasury and governance URLs | `0xe457553e667b470d5fa61ed5b3a68049a999d6022a8f6e9b16c0a30a77464ccc` |
| `set_buyer_status('SUSPENDED')` | suspend A | `0x5e140fb405e95117d836d9e29d5c0a4d42f4e407dfa564b60859139596f85f73` |
| `set_buyer_status('ACTIVE')` | reactivate A | `0x83dc5692c6493f8b3e818a7ac6ad30f339d9b06b88dff4794272daee64646577` |
| `create_invoice('itest-inv-…')` | 100 USDC, 30 days, A | `0x783f5d4341fecd445964a014cae7e3a2c4cbeae764bbb9c4e43461450c7e62bc` |
| `resubmit_invoice` | new delivery URL and note | `0xedb0b78bc7ec9fb75de372398fea56b4e1818b338f0ed8da41434fe1a12ff2bc` |
| `register_buyer('itest-self-…')` | Integration Buyer B, wallet = owner | `0xc39ca82dfcf42c99b94d84fd096bf00c8ea6109785f34d3d68a7c03ad8220268` |
| `verify_buyer('itest-self-…')` | activate B | `0xf0887fbea0b51066399b280249edf93b488e602e1aec8f3d5fde2d222d34817e` |
| `confirm_buyer('itest-self-…')` | B confirms from its listed wallet | `0xdc644daed5ceb9cf329a19ad98e96a989f9f25da63dc3eeb17e9ab2c34c707c9` |
| `create_invoice` | 101 USDC, 30 days, B | `0xbf843d1a01a301914b8a82a32618af691b7ab5e7123291943485a58774a84d29` |
| `underwrite` | B's invoice, full Web/LLM round | `0x16d80e24bfa3bfe1510a193ad0a137d09b67b6bb1d74d02357d9fc3dc104d4f8` |
| `set_relayer(owner)` | idempotent owner write | `0xe6a88f61a6e4a5cd6a0eca7e0ca5e4a3a1c3c46b6b3ef8af5484250136ae4161` |
| `set_pool(pool, rpc, usdc)` | idempotent wiring write | `0xd7e0ac788fdb95c655b005103857bf297e18754ecd24a088b23b727fa9dc471d` |
| `set_config('grace_days',7)` | idempotent config write | `0x31b6c6ed3571d3a329430a2ce5e48b00e370ea64b2e96c3e0ff53710f776ce1d` |
| `set_config('min_invoice',10)` | temporary floor for a 20 USDC invoice | `0x04a8168ea99f2927521a0524e17807a205816a5307ae5d4c41b77755da538010` |
| `create_invoice('itest-funded-…')` | 20 USDC, 30 days, A | `0x98a992b9e2023945f1aa6f16273c560e2f1c9a349b5a60f2c230aca8c5ef2236` |
| `underwrite('itest-funded-…')` | third Web/LLM round, grade C | `0xcd56fb063febf4acb86e81cfbb10325b4af8749e18bee075b6985ab1fed2f336` |
| `record_funding` | verified `0x3edd…b69d`, status `FUNDED` | `0x42e0a32a831ffb131c319967e0876401140932dcbd13641c27775a32898d365a` |
| `record_repayment` | verified `0x5db5…0c61`, status `REPAID`, source `RPC` | `0x44b06e47a8e037eec4998b318007621ca578d1050c1ccab3c6d0c52e48dc48fe` |
| `set_config('min_invoice',50)` | restore the production floor | `0x43c8c524dc45fca3a7fa4e8ee785dc8d7f63470ecf432a778bd3091cd3762194` |

### Base pool

Three ERC-20 approvals (20, 19.65, and 20 USDC) were also sent to the pool. The owner writes
plus the complete cycle:

| Step | Transaction | Result |
| --- | --- | --- |
| `setFundingPaused(true)` | `0x5a7d1b8ace327fa5215fde42072d222fc55797e15c5a8f3b453569b0835e2e1b` | success, block `0x3e6cbbd` |
| `setFundingPaused(false)` | `0xc5c247e7b2cb61f59f50597240a1f81f26c84b0e38df6618688bc9d96f408e40` | success, block `0x3e6cbcd` |
| `deposit(20)` | `0xf4d55da9e3efacfd13490939573d0a60b93ddef888e3ec5b35c58fc1b111728c` | 20 shares minted; `totalAssets=20` |
| `fund(receipt, signature)` | `0x3edda9b0f2bf257fafc564ebc7c1dd8db75b35fa1258e99f4ef60faac4dbb69d` | 19.65 USDC paid to supplier; position open |
| `deposit(19.65)` | `0x62a6ed62f80287b4f81643561c0d7eef2e0ad94e8581f9506bd10ed4419ff960` | idle liquidity raised to 20 |
| `withdraw(20 shares)` | `0x0be678d7a4d43dcf3f937625f76c1ac9e22cb99f7f412468641b03e080e19608` | 20 USDC returned (share price still 1.0) |
| `repay(invoiceKey, 20)` | `0x5db5e5db25f724671e84fdb5d46a76446709716aa160c3ee1188869c7e960c61` | position `Repaid`; 0.35 USDC discount remains |

Each of the three underwriting rounds returned `APPROVED` at grade C. The model saw placeholder
`example.com` evidence and the repeated-1 treasury wallet, and said so in its rationale; the
deterministic engine still priced them at the grade-C base rate (175 bps for 30 days).

## The funded cycle, including its one honest shortcut

1. The invoice floor was lowered to 10 USDC, a 20 USDC, 30-day invoice was created for Buyer A,
   and underwriting returned grade C with a 19.65 USDC advance.
2. `settlement_receipt` returned `due_at=0` with `tenor_days=30`. `scripts/attest.mjs` anchored
   the due date at signing time and signed the EIP-712 funding receipt; the pool's stored
   `dueAt` is 12 seconds ahead of the IC's mirror because two clocks were involved.
3. `fund` paid 19.65 USDC to the supplier. `record_funding` re-read the Base receipt, matched
   the pool → supplier transfer, and moved the invoice to `FUNDED`.
4. **The buyer did not pay the repayment.** To get 20 USDC to the pool, the harness deposited
   19.65 USDC of the remaining LP capital and withdrew 20 shares, then approved and called
   `repay`. `record_repayment` re-read that receipt, saw 20 USDC arrive at the pool, and marked
   the invoice `REPAID` with `source=RPC`. This is an owner-funded repayment, not buyer money.
   It proves the receipt path; it also exposes the provenance gap documented in
   [`SECURITY.md`](SECURITY.md#accepted-risks).
5. The pool now holds 20 USDC, `totalSupply=19.65`, `totalBook=0`, `totalFace=0`, and a share
   price of 1.0178. The deployer holds 19.65 shares and 20 USDC outside the pool. The 0.35 USDC
   discount is real profit inside the pool.

## Adversarial writes

`estimateTransactionFeesForWrite` simulates first, so a revert would normally stop the wallet
before broadcast. The suite deliberately asks for **generic fees** with
`estimateTransactionFees({})`, passes them to `writeContract`, and then reads
`consensus_data.leader_receipt[0].result.payload`. Each row below is therefore a real
transaction that reached consensus and rolled back with the contract's own message.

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

After all eleven attempts, `get_invoice('itest-inv-mx2r6w7r')` still returned `APPROVED` with an
empty `funding_tx`. Nothing was written by a rejected transaction.

The real-receipt row is the important cross-chain check. It used Base tx
`0x5a7d1b8ace327fa5215fde42072d222fc55797e15c5a8f3b453569b0835e2e1b` (the pool pause
transaction). The IC fetched that receipt successfully, saw no pool → supplier USDC `Transfer`,
and rejected it. A fake hash and a real-but-unrelated hash therefore fail at different layers,
as they should.

## Base pool guards

The pool reads before the economic cycle were all zero; after it, `totalAssets=20`, `totalSupply`
and the deployer share balance are 19.65, and `idleLiquidity=20`. The immutable wiring reads at
deployment and is unchanged: `usdc()` is the canonical Base Sepolia USDC, owner and attestor are
the deployer, `gracePeriod=604800`, `maxFaceAmount=1,000,000`, `maxAdvanceAmount=1,000,000`, and
`maxBuyerExposure=250,000`.

Guard checks (gas estimation reverted, so no transaction was mined — the expected outcome for
a call that can never succeed):

| Call | Revert |
| --- | --- |
| `deposit(0)` | `AmountOutOfBounds()` |
| `withdraw(0)` | `InsufficientShares()` |
| `repay(0x00…,0)` | `UnknownPosition()` |
| `writeOff(zero receipt, 0x)` | `UnknownPosition()` |
| `fund(zero receipt, 0x)` | `AmountOutOfBounds()` |

## What could not be executed, and why

- **Successful write-off.** The only position was repaid, not overdue. Foundry covers the
  success path, loss bounds, and one-time receipts.
- **Adjudicated default.** Requires a funded position past its due date plus the grace period.
  The bounded 180-day path is covered by direct-mode tests.
- **A buyer-paid repayment.** The buyer wallet for the 20 USDC invoice is a test address with
  no key, so the repayment was funded from LP capital. This is the provenance limitation above,
  not a missing code path.
- **`record_repayment_manual`.** Owner-only, destructive to credit history, and deliberately not
  run against the demo book. Its guard and `MANUAL` stamp are covered by direct-mode tests.
- **Pool signature forgery.** The pool has idle liquidity now, so a crafted receipt can reach
  the signature check; it is covered by the Foundry suite with funded fixtures rather than a
  live forged signature.

## Reproduce

The adversarial replay is committed and parameterised by an approved invoice:

```powershell
cd frontend
$env:GENLAYER_KEY=(Select-String -Path 'D:\Genlayer-project\wallet\.env' -Pattern 'GENLAYER_DEV_KEY=(.+)').Matches[0].Groups[1].Value.Trim()
npm run test:live:adversarial -- itest-inv-mx2r6w7r itest-buyer-mx2r6w7r
```

It writes real transactions and spends GEN. Each check prints the payload and transaction hash;
the process exits non-zero if any guard fails to fire or if the invoice changes state. Unit and
Foundry suites remain the fast, offline gates:

```powershell
cd wesel
python -m pytest tests -q          # 35 passed
forge test                         # 21 passed
```

The funded cycle used the IC's `set_config`, `create_invoice`, `underwrite`, `record_funding`,
and `record_repayment`, plus the pool's `deposit`, `fund`, `withdraw`, and `repay`; the hashes
above are the durable record. The temporary driver scripts were removed after the run.

## State left behind

Three clearly labelled records remain on the live book: `Integration Buyer A` with a 100 USDC
approved invoice and a 20 USDC repaid invoice, and `Integration Buyer B` with a 101 USDC approved
invoice. They are real on-chain rows created by this run, not fixtures. The pool holds 20 USDC
and 19.65 shares; the invoice floor is back at 50 USDC. The contract has no delete, so these
rows are permanent testnet history.