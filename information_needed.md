# Information needed before this becomes real

Everything below is already implemented with a working default. This is the list of things
only you can supply, in the order they block progress.

## To deploy on Base Sepolia (test money, days)

| # | Need | Why | Default if you say nothing |
| --- | --- | --- | --- |
| 1 | An RPC URL you control for Base Sepolia | `record_repayment` reads receipts from it; a public endpoint can rate-limit or lie | `https://sepolia.base.org` |
| 2 | A funded deployer key | deploys `WeselPool` and `MockUSDC` (or uses Circle's test USDC) | provided: 0.13 ETH at `0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0`; pool deployed |
| 3 | An attestor address + how its key is held | signs Funding and Loss receipts | none, you must provide |
| 4 | A GenLayer account with Studionet funds | deploys `wesel.py` | provided: `0x3958A649b41cd7C8561F4233cC0F5b0469Bc98E0` |
| 5 | Test USDC liquidity | the vault holds 20.04 USDC after the latest cycle; a normal 50 USDC minimum invoice still needs more idle liquidity | none — Circle's faucet issues test USDC to any address |
| 6 | At least one real buyer to demo | the whole product is the underwriting round | three labelled test buyers exist on chain; the latest 10 USDC invoice was funded and repaid by the buyer's own wallet, but its evidence is the `example.com` fixture, not a real DAO treasury |

## To make the credit opinion credible (weeks)

- **Two or three real buyer treasury URLs.** They must return server-rendered text (a
  dashboard, a `/treasury` docs page, a Dune embed with static fallback), not a JavaScript
  shell. If the wallet address appears on the page, `wallet_listed` is true and grading is
  materially better. The committed live-cycle harness defaults to `example.com`; replace it
  with these URLs before treating a grade as a credit opinion.
- **A governance URL per buyer**, even if it is only a forum category. Without it, grade B is
  the realistic ceiling.
- **A view on the grade rubric.** The current thresholds (A/B/C/D) are reasonable but not
  calibrated against your market. If you have loss data from any lending book, we should fit
  `BASE_DISCOUNT_BPS` to it rather than guess.
- **Target tenors and ticket sizes.** Current range is 50 to 250,000 USDC and 7 to 180 days.
  If the real market is 5k tickets at 30 days, the whole limit table should shrink.

## To hold real money (months)

- **Legal opinion on the instrument.** A "wesel" is a regulated bill-of-exchange concept in
  many jurisdictions. The contract calls the receivable a receivable; whether you can sell
  participations to LPs, and to whom, is a legal question this repository cannot answer.
- **Entity and signer policy.** Who owns the pool owner key, who is the attestor, what the
  multisig threshold is, and what the timelock delay should be.
- **LP onboarding.** Deposits are permissionless today. If LPs must be accredited or
  KYC'd, `deposit` needs an allowlist, which is a contract change.
- **A loss budget.** The pool's pricing assumes roughly a 1-3% annual loss rate at grade B.
  If your risk appetite is zero, the product does not work.
- **An audit.** Budget for `WeselPool.sol`, the GenLayer contract, and `attest.mjs` (the
  digest path is where a mistake is most expensive).

## Product decisions I made for you (change them if wrong)

| Decision | Chosen | Alternative |
| --- | --- | --- |
| Who is paid at funding | the supplier, immediately | escrow until delivery is accepted |
| Who repays | the buyer, face value, to the pool | supplier buy-back with recourse |
| Collateral | none | receivable assignment / NFT lien |
| Default handling | adjudicated write-off at book | insurance wrapper, first-loss tranche |
| Chain | Base Sepolia for the pool | Base mainnet, or an L2 with cheaper proofs |
| Asset | USDC | USDT, or a yield-bearing dollar |
| Revenue | discount only | origination fee, servicing fee, late fee split |
| Secondary market | none | receivable NFT transfer |

## Small gaps worth closing before a demo

1. **`record_funding` is not automatic.** The relayer must call GenLayer after `pool.fund`.
   The IC now re-reads the funding receipt and rejects a transfer that did not pay the
   supplier the advance, but it still needs the relayer to submit the hash. A production
   version should let the IC observe the pool, or have the attestor submit both in one flow.
   `scripts/attest.mjs --send` does the Base half only.
2. **The frontend does not yet read `get_supplier`.** It shows the supplier address, not the
   supplier's history. One view call would add it.
3. **No event indexing.** `get_invoices` paginates 50 at a time; a real desk wants an indexer
   or a `get_invoices_by_buyer` view.
4. **No tests for `attest.mjs` itself.** The digest was verified against Solidity by hand and
   with a scratch vector; a committed test that runs the script against `vm.sign` output
   would be better.
5. **The book has no real buyer yet.** It has three labelled test records and a proven
   buyer-paid settlement, but the first real listing must come from a DAO with a public
   treasury page, and its wallet has to confirm the listing before any bill can be drawn.
