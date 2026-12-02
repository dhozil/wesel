# GenLayer steward remediation — implemented

> **Status:** implemented, source-tested and live-verified on GenLayer Studionet + Base Sepolia, including a contract-wallet buyer (Route A). This document is the close-out record for the steward request.
>
> **Scope:** `contracts/wesel.py`, `contracts/evm/WeselPool.sol`, `scripts/attest.mjs`, `frontend/src`, `tests/test_wesel.py`, `tests/evm/WeselPool.t.sol`, `scripts/attest.test.mjs`.
>
> **Deployment note:** the GenLayer storage schema changed (new acceptance fields and `used_tx_hashes`), so the revision was redeployed rather than upgraded in place. Current addresses and live evidence are in §6.

## 1. Steward request (verbatim)

> Please make the desk obtain a real pool funding transaction before calling `record_funding`, verify finalized GenLayer decisions before signing pool funding or loss receipts, and bind each funding or repayment receipt to one invoice so it cannot be reused. Also require verifiable buyer acceptance of the specific invoice before it can draw pool funds; include source tests covering these paths.

## 2. Original defects (for traceability)

| # | Defect in the prior revision | Why it mattered |
| --- | --- | --- |
| 1 | The desk sent `invoice.funding_tx || '0x'`; no pool `fund` call existed in the desk. | `record_funding` could be called with a placeholder or with a successful bare USDC transfer that did not identify the invoice. |
| 2 | The attestor signed caller-supplied JSON immediately; it did not query GenLayer or check finality. | A pending, failed, or unrelated decision could be signed. |
| 3 | Funding/repayment mirrors did not keep a used-transaction set; repayment summed USDC transfers without an invoice-bound event. | One Base transaction could close several invoices, or the same hash could be replayed. |
| 4 | `confirm_buyer` confirmed a buyer registration, not a specific invoice. Funding checked only that the buyer was active. | Pool funds could move without the buyer accepting this amount, tenor, due date, or delivery set. |

## 3. Implemented controls

### 3.1 Funding must come from one real pool event

- `record_funding` (`contracts/wesel.py:810`) rejects an invoice that is not `APPROVED`, is not accepted by the listed buyer, has no future due date, or whose hash is malformed or already used.
- `_receipt_funding` (`contracts/wesel.py:1802`) requires a successful Base receipt containing **exactly one** `Funded` log from the configured pool with:
  - `topics[1] == keccak256(invoice_id)`;
  - `topics[2] == keccak256(buyer_id)`;
  - `topics[3] == supplier`;
  - `faceAmount`, `advanceAmount`, and `dueAt` equal to the stored invoice;
  - a USDC `Transfer` from the pool to the supplier totalling at least the advance.
- The due date is fixed at underwriting approval (`underwrite`, `contracts/wesel.py:668`) and must match the event exactly. The old wall-clock recomputation in the attestor is gone.
- `WeselPool.fund` (`contracts/evm/WeselPool.sol:313`) emits that `Funded` event only after verifying the attestor EIP-712 receipt and the buyer EIP-712 acceptance.
- The desk (`frontend/src/desk.tsx`) no longer has a `0x` fallback. It requires a 64-hex Base transaction hash; the button is disabled otherwise. The relayer pastes the finalized pool transaction, and the contract re-reads it rather than trusting the desk.

### 3.2 Finalized GenLayer decisions only

- `scripts/attest.mjs` requires `decision_tx` and calls `assertDecisionFinal` before reading state or signing.
- `assertDecisionFinal` requires `FINALIZED` and `FINISHED_WITH_RETURN`. `ACCEPTED` is explicitly
  rejected; `genlayer-js`'s `isSuccessful` helper also accepts `ACCEPTED`, so it is not used here.
- Studio's `waitForFinalization` returns numeric enum codes (`status: 7`, `txExecutionResult: 1`),
  so the helper normalizes codes and names before gating. This was found by the live run and is
  covered by `scripts/attest.test.mjs`.
- It also rejects a transaction whose `to` is present and differs from `genlayer_contract`.
- State is read with `TransactionHashVariant.LATEST_FINAL` (`scripts/attest.mjs` and `frontend/src/api.ts`), never the SDK's default non-final variant.
- The attestor re-derives every signed amount from the final `settlement_receipt`; caller-supplied amounts are ignored.
- `signFunding` verifies the buyer's EIP-712 `BuyerAcceptance` signature against the buyer wallet in the final receipt before producing the attestor `Funding` signature.

### 3.3 One receipt, one invoice; no replay

- `used_tx_hashes` (`contracts/wesel.py:248`) is a global map keyed by normalized 32-byte hash. Funding, RPC repayment, and manual repayment all check and write it.
- A funding hash is recorded as `funding:<invoice_id>`; a repayment hash as `repayment:<invoice_id>`.
- `record_repayment` (`contracts/wesel.py:882`) requires **exactly one** `Repaid` event from the pool for this invoice, with event amount at least face value and USDC actually received by the pool at least face value.
- `_receipt_payment` (`contracts/wesel.py:1767`) ignores bare ERC-20 transfers as proof; a transfer alone now fails the invoice-binding check.
- `record_repayment_manual` (`contracts/wesel.py:918`) remains an owner-only emergency path, but now uses the same unique-hash set, requires an open invoice, and is reputation-neutral (no `repaid`/grade credit).
- RPC repayment also records `buyer_paid` and only credits the buyer's repayment count/grade when the `Repaid` event payer is the listed buyer wallet. A supplier can settle a buyer's debt but cannot manufacture that buyer's credit record.
- The EVM `Funding`, `BuyerAcceptance`, and `Loss` structs all carry `invoiceKey`; the pool's `fund` rejects an existing position and `writeOff` rejects a loss above booked value/replay.

### 3.4 Buyer acceptance of the specific invoice

Two independent proofs are required before pool funds move:

1. **GenLayer acceptance.** `accept_invoice(invoice_id)` (`contracts/wesel.py:643`) can be called only by the active buyer's listed wallet, only for an `APPROVED` invoice with a future due date, and only once. It stores `buyer_accepted_at`, `buyer_accepted_by`, and `acceptance_hash` over:
   `wesel.accept.v1 | invoice_id | buyer_id | supplier | buyer wallet | face | tenor | due_at | description | po_url | delivery_url`.
   `settlement_receipt` exposes `accepted`, `buyer_wallet`, `buyer_accepted_at`, `buyer_accepted_by`, and `acceptance_hash`.
2. **EVM acceptance.** `WeselPool.fund(receipt, acceptance, buyerSignature, attestorSignature)` (`contracts/evm/WeselPool.sol:313`) requires the buyer acceptance struct and checks every field against the funding receipt in `_matchesAcceptance` (`contracts/evm/WeselPool.sol:292`): invoice key, buyer key, buyer, supplier, face, advance, due date, acceptance hash, and the witness deadline. For an EOA the 65-byte signature is verified against `receipt.buyer`; the attestor signature is verified against the configured attestor.

   For a contract wallet the same function is entered by the wallet itself (`msg.sender == receipt.buyer`) and requires the EIP-1271 witness that wallet enrolled for this pool, invoice key and acceptance digest (`acceptInvoiceAsContract`, single use, deadline inside one day). A relayer cannot fund on the wallet's behalf: it falls into the EOA branch and reverts `BadBuyerSignature`.

The buyer acceptance hash is nonzero and bound into the attestor-signed `Funding` receipt, so changing any term invalidates both signatures. A zero/mismatched buyer signature reverts `BuyerNotAccepted`, `BadBuyerSignature`, or `AcceptanceMismatch`.

A contract cannot send a GenLayer transaction, so the buyer record now carries an optional owner-set `controller`: that EOA may `confirm_buyer` and `accept_invoice` for the wallet, and `buyer_accepted_by` still stores the wallet. The controller cannot sign receipts, fund, or move USDC.

The desk now shows the acceptance state and offers `Accept invoice` to the connected buyer wallet for an `APPROVED`, not-yet-accepted invoice. Funding stays unavailable until both acceptance and a real pool transaction exist.

## 4. Source test evidence

All commands were run from `D:\Genlayer-project\wesel` on the working tree.

| Suite | Command | Result |
| --- | --- | --- |
| GenLayer contract | `.\.venv-test\Scripts\python.exe -m pytest tests/test_wesel.py -q` | **55 passed** |
| EVM pool | `forge test --match-contract WeselPoolTest -vv` | **46 passed**, 0 failed |
| Attestor | `npm test` (in `scripts/`) | **18 passed**, 0 failed |
| Frontend | `npm run build` (in `frontend/`) | TypeScript + Vite build succeeded |
| GenVM lint | `$env:PYTHONIOENCODING='utf-8'; genvm-lint check contracts/wesel.py` | Lint + validation passed; 27 methods (9 view, 18 write) |

### 4.1 Python coverage added

`tests/test_wesel.py` now includes:

- funding without `accept_invoice` is rejected;
- only the listed buyer wallet can accept; acceptance timestamps/hash are stored and exposed in `settlement_receipt`;
- funding without a pool `Funded` event is rejected;
- six event-binding mismatches are parameterized (invoice, buyer key, face, advance, due date, supplier);
- reused funding tx and malformed tx hash are rejected;
- repayment without a `Repaid` event or with the wrong invoice key is rejected;
- reused repayment tx is rejected;
- manual repayment is unique and does not increment buyer repayment/grade;
- a third-party payer closes the invoice but does not credit the buyer's repayment/grade (`buyer_paid = false`);
- a contract wallet's controller may confirm and accept for the wallet while `buyer_accepted_by` stores the wallet; a stranger's controller call is rejected; only the owner sets a controller;
- existing amount/short/failed-transfer and default paths still pass.

Real event bodies are built with Keccak-256 event topics in the test fixtures, not opaque JSON.

### 4.2 Foundry coverage added

`tests/evm/WeselPool.t.sol` now has buyer acceptance helpers and tests:

- funding without buyer acceptance (`BuyerNotAccepted`);
- buyer signature from another key (`BadBuyerSignature`);
- acceptance for different terms, invoice, or buyer wallet (`AcceptanceMismatch`);
- attestor signature binds the buyer address (`BadSignature`);
- zero buyer address (`ZeroAddress`);
- EIP-1271 contract-wallet buyers: a Safe-style wallet accepts its own invoice through its owner key, while a foreign invoice, another acceptance digest, a replay onto a second pool, a signature from a different owner, an expired or over-long witness, a replayed witness, a zero wallet and an EOA on the contract path all revert;
- Route A funding: the wallet itself draws funds with its enrolled witness, and a stranger cannot use that witness from another address, for another invoice, for another witness's invoice, after the terms change, or for the same invoice twice (`BuyerNotAccepted`);
- `BuyerSmartWallet`: it funds its own invoice, rejects `execute` from a non-owner, returns the magic value only for the owner's signature;
- all prior funding, replay, repayment and write-off guards still pass (46 tests).

### 4.3 Attestor coverage added

`scripts/attest.test.mjs` (Node test runner) covers:

- reads use `LATEST_FINAL`;
- `decision_tx` must be `FINALIZED` + `FINISHED_WITH_RETURN`; `ACCEPTED`, failed execution, wrong target, and malformed hash fail;
- funding signs only with a valid buyer acceptance; wrong buyer key, wrong invoice, wrong supplier, non-approved status, expired due date, and missing signature fail;
- loss signing requires `DEFAULTED` and a positive loss;
- buyer acceptance binds invoice and buyer keys and full terms;
- evidence hash is stable and changes with IC evidence flags;
- Studio's numeric enum codes (`status: 7`, `txExecutionResult: 1`) are accepted and every non-final code fails;
- Route A signing requires `witness_approved`, an empty buyer signature, a non-zero `notAfter` and a witness wallet equal to the buyer; a witness for another wallet or invoice is refused;
- a witness without a deadline or with an ECDSA buyer signature is refused.

### 4.4 Live evidence for the requested controls

The current deployment is the Route A one (IC `0x3B160cdBC3D70467174356D252149FFBCBA6cDA8`, pool
`0xe348C3c426e553BC536eF1D081b4D0E595FD02FD`). It ran a contract-wallet buyer end to end: a
`BuyerSmartWallet` enrolled an EIP-1271 witness for one invoice, funded it as `msg.sender`, and
repaid it. The earlier EOA deployment (IC `0x38DF2A…0b2A`, pool `0x69aC…C2bd`) supplies the two
gate rejections, which are still real transactions and are labelled as such.

| Steward requirement | Live proof | Result |
| --- | --- | --- |
| Real pool funding tx before `record_funding` (Route A) | Witness enrolment `0x6baad663f2fda34e165059bb6edd8f363396876a018806cb7bafae357f2f1b66`, wallet `fund` `0xe9627c231728aa3b6c901abfa7bfd437caced3861fbea18710b11be01e202253` (one `Funded`, advance 4.98, 4.98 USDC to supplier), then `record_funding` `0x7164af323adb606803501ddf5d56fa5a0e64915a110e93e9c0fb5e0cd607aac4` | `FINALIZED`, invoice `FUNDED` |
| Only the wallet can draw the invoice (Route A) | Relayer `fund` with the attestor signature and an empty buyer signature | reverted before any transfer |
| Finalized GenLayer decision before signing (Route A) | `underwrite` `0x5f96663bc6ba52338e20dff381eebbfda823edbf6a4e0a47e6ea68e834bd3efa` checked by `assertDecisionFinal` before the attestor signed | `FINALIZED` + `FINISHED_WITH_RETURN` |
| Buyer acceptance of the specific invoice before pool funds move (Route A) | Controller `accept_invoice` `0xda9c8ea78a15d9ae3af62bf994df4142d21e83c3c5202cdddc6b444ae3da60d3`; `buyer_accepted_by` is the wallet `0xdfeE…9a2e`, acceptance hash `0x0b3457…672b` | `FINALIZED`; the wallet's own `fund` then succeeded |
| Repayment bound to one invoice (Route A) | Wallet `repay` `0x6514eaca5c4eec156e69a1f7506b510966497f1f14419b4b0a5fed660e438170` (one `Repaid`, amount 5, profit 0.02), then `record_repayment` `0xa38a564d5db22d25f5c167051a094db722fcd201bf290eeda03bfd1527606974` | `FINALIZED`, invoice `REPAID`, `repayment_source=RPC` |
| Real pool funding tx before `record_funding` (earlier EOA deployment) | Pool `fund` `0xb9310c0bd519425d85711e73bd4d99eff1bb29eeef06f2394685742291962735` (one `Funded`: face 10, advance 9.96, due `1796785018`, 9.96 USDC to supplier), then `record_funding` `0xbcc10cb2cbddce17b877ef42a081e3d416cbc861927d188fec23e90640046ae1` | `FINALIZED`, invoice `FUNDED` |
| Finalized GenLayer decision before signing | `underwrite` `0x70598ab1cdaddf84fa9e3cca3e3f5d5f71e720f707501376bedb1b615bdc424e` checked by `assertDecisionFinal` before any signature | `FINALIZED` + `FINISHED_WITH_RETURN` |
| Receipt bound to one invoice, not reusable | `record_funding` of the gate invoice with the already-used Base tx `0x8579a7b6b6852bdce366a02fa539e4f5dfdf543c863409ca186c8628f73989cf` | mined, rollback `[EXPECTED] transaction already used by another receipt` |
| Repayment bound to one invoice | Buyer `repay` `0xaac991cefcedf909f16040f50fa57ebff95cee775ec4799143b7ec862b0ebffe` (one `Repaid`, amount 10, profit 0.04), then `record_repayment` `0x25af695a938edbfee67fcd7c5816abab050816a18bbf102829db84ea15155409` | `FINALIZED`, invoice `REPAID`, `repayment_source=RPC` |
| Buyer acceptance of the specific invoice before pool funds move | `record_funding` before acceptance, `0x8e74bbc865791df5518c9271040fcbe52f870d333837a5504f2e28c1f87e39f8` | mined, rollback `[EXPECTED] buyer has not accepted the invoice` |

In the Route A cycle the controller `0xD92e…c009` accepted on GenLayer
(`0xda9c8ea7…60d3`) and the wallet `0xdfeE…9a2e` is what the credit book recorded; the pool only
released funds when that wallet enrolled its own EIP-1271 witness and called `fund` itself. After
the cycle the pool held `totalAssets=6020000` / `totalSupply=6000000`, the supplier had been paid
4.98 USDC and the wallet held 0.

In the earlier EOA cycle the buyer key `0xD92e…c009` signed `accept_invoice`
(`0x2f0b31d2…c2f4`, acceptance hash `0xc8eec80a…0b5f10`), and the pool accepted only after
matching it against the buyer's EIP-712 signature; that pool ended at `totalAssets=10040000` /
`totalSupply=10000000`.

Full step-by-step records are in `docs/VERIFICATION.md`; `frontend/scripts/live-gate.mjs`
reproduces the two rejection checks against any deployed contract. To rerun the source suites:
`.venv-test` Python 3.12 with `genlayer-test==0.29.2` for `pytest tests/test_wesel.py`,
Foundry 1.7.1 for `forge test`, and Node 22 for `node --test scripts/attest.test.mjs`.

## 5. Invariants now enforced

- **INV-1:** funding succeeds only from one successful Base pool transaction containing exactly one matching `Funded` event and the USDC advance.
- **INV-2:** no money-signing attestor action occurs without a `FINALIZED` successful GenLayer transaction and a `LATEST_FINAL` receipt.
- **INV-3:** every funding, RPC repayment, and manual repayment hash is globally single-use in the contract.
- **INV-4:** a repayment is credited only from one pool `Repaid` event naming this invoice and the full face amount; bare transfers never settle.
- **INV-5:** pool funds move only after the buyer wallet accepted this exact invoice on GenLayer and proved it for the pool: a matching EIP-712 signature from an EOA, or its own EIP-1271 witness plus `msg.sender == buyer` for a contract wallet.
- **INV-6:** the EVM position is keyed by `invoiceKey`; changing buyer, supplier, face, advance, due date, or acceptance hash invalidates the attestor signature.

## 6. Deployment

This revision changes GenLayer storage (`Invoice` fields plus `used_tx_hashes`) and the EVM `fund` ABI. It is a **fresh deployment**, not an in-place upgrade.

1. Deploy `contracts/wesel.py` to Studio and update `VITE_CONTRACT_ADDRESS`.
2. Deploy `contracts/evm/WeselPool.sol` with USDC, owner, and attestor; update `VITE_POOL_ADDRESS`.
3. Set `ATTESTOR_PRIVATE_KEY` only in the attestor service; never in the browser.
4. Use the attestor flow: buyer calls `accept_invoice`, pool `fund` is submitted with both signatures, then the desk records the real Base tx.
5. Point the frontend at the new addresses.

Steps 1-5 were executed for the current deployment: IC
`0x3B160cdBC3D70467174356D252149FFBCBA6cDA8`, pool
`0xe348C3c426e553BC536eF1D081b4D0E595FD02FD`, buyer wallet
`0xdfeEdFE7493Aa9e9A15cBE5bea9a1302fF289a2e` (owner `0xD92e…c009`). The 5 USDC invoice
`live-1271-inv-mx5mct2z` was funded and repaid on 2 December 2026; every transaction and observed
value is in `docs/VERIFICATION.md`. The previous EOA deployment (IC `0x38DF…0b2A`, pool
`0x69aC…C2bd`) remains documented there as the earlier cycle.

## 7. Definition of done

- [x] Real pool funding transaction required by the desk and by `record_funding`.
- [x] Finalized GenLayer decision required before either signature type.
- [x] Funding and repayment receipts bound to one invoice and globally single-use.
- [x] Buyer acceptance of the specific invoice required by both GenLayer and the pool, for EOAs and for contract wallets (Route A).
- [x] Source tests for every path above, all passing.
- [x] GenVM lint, frontend build, and contract syntax checks passing.
- [x] Live redeploy and one Base Sepolia funding/repayment cycle (current addresses and hashes in `docs/VERIFICATION.md`).
- [x] Live contract-wallet cycle: the wallet enrolled an EIP-1271 witness, funded its own invoice, a relayer's `fund` reverted, and the wallet repaid.
- [x] Live on-chain rejection of funding before buyer acceptance and of a reused Base transaction (`frontend/scripts/live-gate.mjs`).
