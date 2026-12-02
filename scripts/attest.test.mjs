import test from "node:test";
import assert from "node:assert/strict";
import {
  FINAL,
  TYPES,
  assertDecisionFinal,
  assertFinalFunding,
  assertFinalLoss,
  buildFunding,
  domainFor,
  readFinalReceipt,
  signFunding,
  signLoss,
  verifyBuyerAcceptance,
} from "./attest.mjs";
import { keccak256, toBytes, verifyTypedData } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const ATTESTOR_PK = "0x" + "a1".repeat(32);
const BUYER_PK = "0x" + "b2".repeat(32);
const ATTACKER_PK = "0x" + "c3".repeat(32);
const attestor = privateKeyToAccount(ATTESTOR_PK);
const buyer = privateKeyToAccount(BUYER_PK);
const attacker = privateKeyToAccount(ATTACKER_PK);
const POOL = "0x1234567890123456789012345678901234567890";
const SUPPLIER = "0x2222222222222222222222222222222222222222";
const NOW = Math.floor(Date.now() / 1000);

function receipt(overrides = {}) {
  return {
    schema: "wesel.v1",
    kind: "FUND",
    status: "APPROVED",
    invoice_id: "inv-001",
    buyer_id: "acme",
    supplier: SUPPLIER,
    buyer_wallet: buyer.address,
    face_amount: 100_000_000_000,
    advance_amount: 98_650_000_000,
    due_at: NOW + 90 * 86_400,
    nonce: 1_800_000_000,
    acceptance_hash: keccak256(toBytes("wesel.accept.v1|inv-001")),
    buyer_accepted_at: NOW,
    buyer_accepted_by: buyer.address,
    accepted: true,
    evidence_flags: "A:TREASURY_PUBLIC",
    ...overrides,
  };
}

function input(overrides = {}) {
  return {
    kind: "FUND",
    invoice_id: "inv-001",
    buyer_id: "acme",
    supplier: SUPPLIER,
    pool: POOL,
    chain_id: 84532,
    genlayer_contract: "0x9999999999999999999999999999999999999999",
    decision_tx: "0x" + "dd".repeat(32),
    ...overrides,
  };
}

async function buyerSigned(rcpt, request) {
  const acceptance = assertFinalFunding(rcpt, request);
  const signature = await buyer.signTypedData({
    domain: domainFor(POOL, 84532),
    types: TYPES,
    primaryType: "BuyerAcceptance",
    message: acceptance,
  });
  return signature;
}

test("reads through the latest-final state root", async () => {
  let seen;
  const fake = {
    readContract(args) {
      seen = args;
      return receipt();
    },
  };
  const out = await readFinalReceipt(input(), fake);
  assert.equal(out.invoice_id, "inv-001");
  assert.equal(seen.transactionHashVariant, FINAL);
  assert.equal(seen.functionName, "settlement_receipt");
  assert.deepEqual(seen.args, ["inv-001"]);
});

test("signs a funding receipt only with a valid buyer acceptance", async () => {
  const rcpt = receipt();
  const request = input({ buyer_signature: await buyerSigned(rcpt, input()) });
  const signed = await signFunding(attestor, rcpt, request, domainFor(POOL, 84532));

  assert.equal(signed.acceptance.buyer, buyer.address);
  assert.equal(signed.funding.buyer, buyer.address);
  assert.equal(signed.funding.dueAt, BigInt(rcpt.due_at));
  assert.equal(signed.funding.acceptanceHash, rcpt.acceptance_hash);

  const valid = await verifyTypedData({
    address: attestor.address,
    domain: domainFor(POOL, 84532),
    types: TYPES,
    primaryType: "Funding",
    message: signed.funding,
    signature: signed.signature,
  });
  assert.equal(valid, true);
});

test("rejects an invoice the buyer has not accepted", async () => {
  const rcpt = receipt({ accepted: false, buyer_accepted_at: 0 });
  await assert.rejects(
    () => signFunding(attestor, rcpt, input({ buyer_signature: "0x" + "11".repeat(65) }), domainFor(POOL, 84532)),
    /buyer has not accepted/,
  );
});

test("rejects a buyer signature from another key", async () => {
  const rcpt = receipt();
  const acceptance = assertFinalFunding(rcpt, input());
  const wrong = await attacker.signTypedData({
    domain: domainFor(POOL, 84532),
    types: TYPES,
    primaryType: "BuyerAcceptance",
    message: acceptance,
  });
  await assert.rejects(
    () => signFunding(attestor, rcpt, input({ buyer_signature: wrong }), domainFor(POOL, 84532)),
    /buyer_signature does not match/,
  );
});

test("rejects a receipt for a different invoice", async () => {
  const rcpt = receipt();
  const request = input({ invoice_id: "inv-999", buyer_signature: await buyerSigned(rcpt, input()) });
  await assert.rejects(
    () => signFunding(attestor, rcpt, request, domainFor(POOL, 84532)),
    /invoice_id does not match/,
  );
});

test("rejects a receipt for a different supplier", async () => {
  const rcpt = receipt();
  const request = input({
    supplier: "0x3333333333333333333333333333333333333333",
    buyer_signature: await buyerSigned(rcpt, input()),
  });
  await assert.rejects(
    () => signFunding(attestor, rcpt, request, domainFor(POOL, 84532)),
    /supplier does not match/,
  );
});

test("rejects a funding receipt that is not approved", async () => {
  for (const status of ["DRAFT", "DECLINED", "FUNDED", "REPAID", "DEFAULTED"]) {
    const rcpt = receipt({ status });
    await assert.rejects(
      () => signFunding(attestor, rcpt, input({ buyer_signature: "0x" + "11".repeat(65) }), domainFor(POOL, 84532)),
      /not APPROVED/,
    );
  }
});

test("rejects an expired invoice", async () => {
  const rcpt = receipt({ due_at: NOW - 1 });
  await assert.rejects(
    () => signFunding(attestor, rcpt, input({ buyer_signature: "0x" + "11".repeat(65) }), domainFor(POOL, 84532)),
    /already past due/,
  );
});

test("rejects FUND without a buyer signature", async () => {
  await assert.rejects(
    () => signFunding(attestor, receipt(), input(), domainFor(POOL, 84532)),
    /requires a 65-byte buyer_signature/,
  );
});

const CONTRACT_BUYER = "0x4444444444444444444444444444444444444444";

test("Route A signs funding for an enrolled contract-wallet buyer", async () => {
  const rcpt = receipt({ buyer_wallet: CONTRACT_BUYER });
  const request = input({
    witness_approved: true,
    witness_wallet: CONTRACT_BUYER,
    not_after: NOW + 3_600,
  });
  const signed = await signFunding(attestor, rcpt, request, domainFor(POOL, 84532));
  assert.equal(signed.acceptance.buyer, CONTRACT_BUYER);
  assert.equal(signed.acceptance.notAfter, BigInt(NOW + 3_600));
  assert.equal(signed.buyerSignature, undefined);
  // The deadline is part of the accepted terms: changing it changes the terms
  // the buyer signed, so the pool cannot match it to the enrolled witness.
  const longer = await signFunding(attestor, rcpt, input({
    witness_approved: true,
    witness_wallet: CONTRACT_BUYER,
    not_after: NOW + 7_200,
  }), domainFor(POOL, 84532));
  assert.ok(longer.acceptance.notAfter !== signed.acceptance.notAfter);
  assert.equal(longer.acceptance.acceptanceHash, signed.acceptance.acceptanceHash);
});

test("Route A refuses a witness for another wallet or invoice", async () => {
  const rcpt = receipt({ buyer_wallet: CONTRACT_BUYER });
  const other = {
    witness_approved: true,
    witness_wallet: attacker.address,
    not_after: NOW + 3_600,
  };
  await assert.rejects(
    () => signFunding(attestor, rcpt, input(other), domainFor(POOL, 84532)),
    /witness_wallet does not match/,
  );
  const wrongInvoice = {
    witness_approved: true,
    witness_wallet: CONTRACT_BUYER,
    witness_invoice_key: keccak256(toBytes("inv-999")),
    not_after: NOW + 3_600,
  };
  await assert.rejects(
    () => signFunding(attestor, rcpt, input(wrongInvoice), domainFor(POOL, 84532)),
    /witness_invoice_key does not match/,
  );
});

test("Route A refuses a buyer ECDSA signature or a missing deadline", async () => {
  const rcpt = receipt({ buyer_wallet: CONTRACT_BUYER });
  const withSignature = {
    witness_approved: true,
    witness_wallet: CONTRACT_BUYER,
    not_after: NOW + 3_600,
    buyer_signature: "0x" + "11".repeat(65),
  };
  await assert.rejects(
    () => signFunding(attestor, rcpt, input(withSignature), domainFor(POOL, 84532)),
    /witness_approved requires an empty buyer_signature/,
  );
  const noDeadline = { witness_approved: true, witness_wallet: CONTRACT_BUYER };
  await assert.rejects(
    () => signFunding(attestor, rcpt, input(noDeadline), domainFor(POOL, 84532)),
    /needs a notAfter deadline/,
  );
});

test("signs a finalized default loss receipt", async () => {
  const rcpt = receipt({
    kind: "LOSS",
    status: "DEFAULTED",
    loss_amount: 98_650_000_000,
    nonce: 1_800_000_001,
  });
  const signed = await signLoss(attestor, rcpt, input({ kind: "LOSS" }), domainFor(POOL, 84532));
  assert.equal(signed.loss.lossAmount, 98_650_000_000n);
  const valid = await verifyTypedData({
    address: attestor.address,
    domain: domainFor(POOL, 84532),
    types: TYPES,
    primaryType: "Loss",
    message: signed.loss,
    signature: signed.signature,
  });
  assert.equal(valid, true);
});

test("rejects a loss receipt before default is final", async () => {
  for (const [kind, status] of [["FUND", "APPROVED"], ["LOSS", "APPROVED"], ["LOSS", "LATE"]]) {
    const rcpt = receipt({ kind, status, loss_amount: 98_650_000_000 });
    await assert.rejects(
      () => signLoss(attestor, rcpt, input({ kind: "LOSS" }), domainFor(POOL, 84532)),
      /DEFAULTED/,
    );
  }
});

test("rejects a loss with no booked amount", async () => {
  const rcpt = receipt({ kind: "LOSS", status: "DEFAULTED", loss_amount: 0 });
  await assert.rejects(
    () => signLoss(attestor, rcpt, input({ kind: "LOSS" }), domainFor(POOL, 84532)),
    /loss_amount is zero/,
  );
});

test("buyer acceptance binds the full terms", async () => {
  const first = receipt();
  const acceptance = assertFinalFunding(first, input());
  assert.equal(acceptance.invoiceKey, keccak256(toBytes("inv-001")));
  assert.equal(acceptance.buyerKey, keccak256(toBytes("acme")));
  assert.equal(acceptance.faceAmount, 100_000_000_000n);
  assert.equal(await verifyBuyerAcceptance(acceptance, await buyerSigned(first, input()), domainFor(POOL, 84532)), true);
  const wrong = await attacker.signTypedData({
    domain: domainFor(POOL, 84532),
    types: TYPES,
    primaryType: "BuyerAcceptance",
    message: acceptance,
  });
  assert.equal(await verifyBuyerAcceptance(acceptance, wrong, domainFor(POOL, 84532)), false);
});

test("requires a FINALIZED successful decision transaction", async () => {
  const contract = "0x9999999999999999999999999999999999999999";
  const txHash = "0x" + "dd".repeat(32);
  const make = (overrides = {}) => ({
    waitForFinalization({ hash }) {
      assert.equal(hash, txHash);
      return { statusName: "FINALIZED", txExecutionResultName: "FINISHED_WITH_RETURN", to: contract, ...overrides };
    },
  });

  await assert.rejects(
    () => assertDecisionFinal(make({ statusName: "ACCEPTED" }), txHash, contract),
    /not FINALIZED/,
  );
  await assert.rejects(
    () => assertDecisionFinal(make({ txExecutionResultName: "FINISHED_WITH_ERROR" }), txHash, contract),
    /not successful/,
  );
  await assert.rejects(
    () => assertDecisionFinal(make({ to: "0x8888888888888888888888888888888888888888" }), txHash, contract),
    /different contract/,
  );
  await assert.rejects(
    () => assertDecisionFinal(make(), "0x1234", contract),
    /decision_tx is missing or invalid/,
  );
  const tx = await assertDecisionFinal(make(), txHash, contract);
  assert.equal(tx.statusName, "FINALIZED");

  // Studio's live waitForFinalization returns numeric enum codes, not names.
  const numeric = await assertDecisionFinal(
    make({ statusName: undefined, status: 7, txExecutionResultName: undefined, txExecutionResult: 1 }),
    txHash,
    contract,
  );
  assert.equal(numeric.status, 7);
  await assert.rejects(
    () => assertDecisionFinal(
      make({ statusName: undefined, status: 5, txExecutionResultName: undefined, txExecutionResult: 1 }),
      txHash,
      contract,
    ),
    /not FINALIZED/,
  );
  await assert.rejects(
    () => assertDecisionFinal(
      make({ statusName: undefined, status: 7, txExecutionResultName: undefined, txExecutionResult: 2 }),
      txHash,
      contract,
    ),
    /not successful/,
  );
});

test("evidence hash is stable and includes the IC flags", async () => {
  const rcpt = receipt();
  const acceptance = assertFinalFunding(rcpt, input());
  const a = buildFunding(rcpt, input(), acceptance);
  const b = buildFunding(rcpt, input(), acceptance);
  assert.equal(a.evidenceHash, b.evidenceHash);

  const changed = buildFunding({ ...rcpt, evidence_flags: "B:NOTICE_VERIFIED" }, input(), acceptance);
  assert.notEqual(a.evidenceHash, changed.evidenceHash);
});
