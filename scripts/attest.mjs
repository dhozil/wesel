#!/usr/bin/env node
/**
 * Sign a Wesel settlement receipt only after the GenLayer decision is final.
 *
 *   node attest.mjs request.json              # writes request.signed.json
 *   node attest.mjs request.json --send       # also submits the Base pool tx
 *
 * The input identifies the invoice and the final GenLayer contract:
 *
 * {
 *   "kind": "FUND",
 *   "invoice_id": "inv-001",
 *   "genlayer_contract": "0x...",
 *   "decision_tx": "0x...",           // finalized underwriting/accept tx
 *   "pool": "0x...",
 *   "chain_id": 84532,
 *   "buyer_signature": "0x..."        // required for FUND only
 * }
 *
 * The receipt is fetched from GenLayer at the LATEST_FINAL state root. The
 * script rejects pending, declined, already-funded and mismatched decisions.
 * For FUND it also verifies the buyer's EIP-712 acceptance signature before it
 * signs the attestor receipt. The attestor key never belongs in the browser.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { TransactionHashVariant } from "genlayer-js/types";
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  keccak256,
  parseAbi,
  toBytes,
  verifyTypedData,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

export const FINAL = TransactionHashVariant.LATEST_FINAL;

export const POOL_ABI = parseAbi([
  "struct FundingReceipt { bytes32 invoiceKey; bytes32 buyerKey; address buyer; address supplier; uint256 faceAmount; uint256 advanceAmount; uint256 dueAt; uint256 nonce; bytes32 evidenceHash; bytes32 acceptanceHash; }",
  "struct BuyerAcceptance { bytes32 invoiceKey; bytes32 buyerKey; address buyer; address supplier; uint256 faceAmount; uint256 advanceAmount; uint256 dueAt; bytes32 acceptanceHash; uint256 notAfter; }",
  "struct LossReceipt { bytes32 invoiceKey; uint256 lossAmount; uint256 nonce; }",
  "function fund(FundingReceipt receipt, BuyerAcceptance acceptance, bytes buyerSignature, bytes signature) returns (bool)",
  "function writeOff(LossReceipt receipt, bytes signature) returns (bool)",
]);

export const TYPES = {
  BuyerAcceptance: [
    { name: "invoiceKey", type: "bytes32" },
    { name: "buyerKey", type: "bytes32" },
    { name: "buyer", type: "address" },
    { name: "supplier", type: "address" },
    { name: "faceAmount", type: "uint256" },
    { name: "advanceAmount", type: "uint256" },
    { name: "dueAt", type: "uint256" },
    { name: "acceptanceHash", type: "bytes32" },
    { name: "notAfter", type: "uint256" },
  ],
  BuyerWitness: [
    { name: "wallet", type: "address" },
    { name: "invoiceKey", type: "bytes32" },
    { name: "digest", type: "bytes32" },
    { name: "notAfter", type: "uint256" },
  ],
  Funding: [
    { name: "invoiceKey", type: "bytes32" },
    { name: "buyerKey", type: "bytes32" },
    { name: "buyer", type: "address" },
    { name: "supplier", type: "address" },
    { name: "faceAmount", type: "uint256" },
    { name: "advanceAmount", type: "uint256" },
    { name: "dueAt", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "evidenceHash", type: "bytes32" },
    { name: "acceptanceHash", type: "bytes32" },
  ],
  Loss: [
    { name: "invoiceKey", type: "bytes32" },
    { name: "lossAmount", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
};

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const HEX65 = /^0x[0-9a-fA-F]{130}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function domainFor(pool, chainId) {
  return {
    name: "WeselPool",
    version: "1",
    chainId: Number(chainId),
    verifyingContract: getAddress(pool),
  };
}

function big(value, label) {
  try {
    const out = BigInt(value);
    if (out < 0n) throw new Error("negative");
    return out;
  } catch {
    throw new Error(`${label} is not a non-negative integer`);
  }
}

function requireFinal(receipt) {
  if (!receipt || receipt.schema !== "wesel.v1") {
    throw new Error("GenLayer did not return a wesel.v1 settlement receipt");
  }
}

function requireCommon(receipt, input) {
  requireFinal(receipt);
  if (receipt.invoice_id !== input.invoice_id) throw new Error("invoice_id does not match GenLayer");
  if (receipt.buyer_id !== input.buyer_id) throw new Error("buyer_id does not match GenLayer");
  if (String(receipt.supplier).toLowerCase() !== String(input.supplier).toLowerCase()) {
    throw new Error("supplier does not match GenLayer");
  }
  if (!ADDRESS.test(String(receipt.buyer_wallet ?? ""))) {
    throw new Error("GenLayer returned an invalid buyer wallet");
  }
  if (!HEX32.test(String(receipt.acceptance_hash ?? ""))) {
    throw new Error("GenLayer returned no buyer acceptance hash");
  }
  if (Number(receipt.buyer_accepted_at ?? 0) <= 0 || receipt.accepted !== true) {
    throw new Error("buyer has not accepted this invoice on GenLayer");
  }
}

/** Build the buyer-signed acceptance object from final IC state. */
export function buildAcceptance(receipt, input) {
  requireCommon(receipt, input);
  return {
    invoiceKey: keccak256(toBytes(receipt.invoice_id)),
    buyerKey: keccak256(toBytes(receipt.buyer_id)),
    buyer: getAddress(receipt.buyer_wallet),
    supplier: getAddress(receipt.supplier),
    faceAmount: big(receipt.face_amount, "face_amount"),
    advanceAmount: big(receipt.advance_amount, "advance_amount"),
    dueAt: big(receipt.due_at, "due_at"),
    acceptanceHash: receipt.acceptance_hash,
    // Route A: contract-wallet buyers need a witness deadline in the signature.
    notAfter: big(input.not_after ?? 0, "not_after"),
  };
}

/** Validate final IC state for a first funding. It must not already be funded. */
export function assertFinalFunding(receipt, input) {
  requireCommon(receipt, input);
  if (receipt.kind !== "FUND") throw new Error("GenLayer receipt is not a funding receipt");
  if (receipt.status !== "APPROVED") {
    throw new Error(`invoice is ${receipt.status}, not APPROVED for a new funding`);
  }
  if (big(receipt.due_at, "due_at") <= BigInt(Math.floor(Date.now() / 1000))) {
    throw new Error("invoice is already past due");
  }
  if (big(receipt.advance_amount, "advance_amount") <= 0n) throw new Error("advance_amount is zero");
  if (big(receipt.face_amount, "face_amount") <= big(receipt.advance_amount, "advance_amount")) {
    throw new Error("face_amount must exceed advance_amount");
  }
  if (big(receipt.nonce, "nonce") === 0n) throw new Error("underwriting nonce is zero");
  return buildAcceptance(receipt, input);
}

/** Validate final IC state for a write-off. */
export function assertFinalLoss(receipt, input) {
  requireFinal(receipt);
  if (receipt.invoice_id !== input.invoice_id) throw new Error("invoice_id does not match GenLayer");
  if (receipt.kind !== "LOSS" || receipt.status !== "DEFAULTED") {
    throw new Error("GenLayer has not finalized a DEFAULTED loss receipt");
  }
  if (big(receipt.loss_amount, "loss_amount") <= 0n) throw new Error("loss_amount is zero");
  if (big(receipt.nonce, "nonce") === 0n) throw new Error("write-off nonce is zero");
  return {
    invoiceKey: keccak256(toBytes(receipt.invoice_id)),
    lossAmount: big(receipt.loss_amount, "loss_amount"),
    nonce: big(receipt.nonce, "nonce"),
  };
}

export function buildFunding(receipt, input, acceptance) {
  return {
    invoiceKey: acceptance.invoiceKey,
    buyerKey: acceptance.buyerKey,
    buyer: acceptance.buyer,
    supplier: acceptance.supplier,
    faceAmount: acceptance.faceAmount,
    advanceAmount: acceptance.advanceAmount,
    dueAt: acceptance.dueAt,
    nonce: big(receipt.nonce, "nonce"),
    evidenceHash: keccak256(toBytes(`${receipt.schema}|${receipt.evidence_flags ?? ""}`)),
    acceptanceHash: acceptance.acceptanceHash,
  };
}

export async function verifyBuyerAcceptance(acceptance, buyerSignature, domain) {
  return verifyTypedData({
    address: acceptance.buyer,
    domain,
    types: TYPES,
    primaryType: "BuyerAcceptance",
    message: acceptance,
    signature: buyerSignature,
  });
}

/**
 * Route A check for contract-wallet buyers: the buyer enrolled a witness, so the
 * attestor must not claim a buyer ECDSA signature it cannot verify off-chain.
 * The pool re-checks the witness against this pool, invoice key and digest.
 */
export function assertRouteAWitness(acceptance, input) {
  if (input.buyer_signature) {
    throw new Error("witness_approved requires an empty buyer_signature");
  }
  if (acceptance.notAfter <= 0n) throw new Error("contract-wallet acceptance needs a notAfter deadline");
  if (!ADDRESS.test(String(input.witness_wallet ?? ""))) {
    throw new Error("witness_approved requires the buyer contract address in witness_wallet");
  }
  if (getAddress(input.witness_wallet) !== acceptance.buyer) {
    throw new Error("witness_wallet does not match the GenLayer buyer wallet");
  }
  if (input.witness_invoice_key && input.witness_invoice_key !== acceptance.invoiceKey) {
    throw new Error("witness_invoice_key does not match this invoice");
  }
  return true;
}

export async function signFunding(account, receipt, input, domain) {
  const acceptance = assertFinalFunding(receipt, input);
  const routeA = input.witness_approved === true;
  if (routeA) {
    assertRouteAWitness(acceptance, input);
  } else {
    if (!HEX65.test(String(input.buyer_signature ?? ""))) {
      throw new Error("FUND requires a 65-byte buyer_signature");
    }
    const validBuyer = await verifyBuyerAcceptance(acceptance, input.buyer_signature, domain);
    if (!validBuyer) throw new Error("buyer_signature does not match the buyer and accepted terms");
  }
  const funding = buildFunding(receipt, input, acceptance);
  const signature = await account.signTypedData({
    domain,
    types: TYPES,
    primaryType: "Funding",
    message: funding,
  });
  return { acceptance, funding, signature, buyerSignature: input.buyer_signature };
}

export async function signLoss(account, receipt, input, domain) {
  const loss = assertFinalLoss(receipt, input);
  const signature = await account.signTypedData({
    domain,
    types: TYPES,
    primaryType: "Loss",
    message: loss,
  });
  return { loss, signature };
}

function stringify(value) {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

export function finalClient(input) {
  const rpc = (input.genlayer_rpc ?? process.env.GENLAYER_RPC ?? "").trim();
  const chain = rpc
    ? { ...studionet, rpcUrls: { default: { http: [rpc] } } }
    : studionet;
  return createClient({ chain });
}

/**
 * The state read below is already pinned to a final root, but an operator can
 * also name the decision transaction. If supplied, it must itself be FINALIZED
 * with FINISHED_WITH_RETURN. ACCEPTED is not enough for a money signature.
 */
const STATUS_NAMES = {
  0: "UNINITIALIZED",
  1: "PENDING",
  2: "PROPOSING",
  3: "COMMITTING",
  4: "REVEALING",
  5: "ACCEPTED",
  6: "UNDETERMINED",
  7: "FINALIZED",
  8: "CANCELED",
  9: "APPEAL_REVEALING",
  10: "APPEAL_COMMITTING",
  11: "VALIDATORS_TIMEOUT",
  12: "LEADER_TIMEOUT",
  13: "LEADER_REVEALING",
};

const EXECUTION_NAMES = {
  0: "NOT_VOTED",
  1: "FINISHED_WITH_RETURN",
  2: "FINISHED_WITH_ERROR",
  3: "TIMEOUT",
  4: "NONDET_DISAGREE",
  5: "DETERMINISTIC_VIOLATION",
};

function enumName(value, names) {
  if (value === undefined || value === null || value === "") return "";
  const text = String(value);
  if (/^[0-9]+$/.test(text)) return names[text] ?? text;
  return text;
}

export async function assertDecisionFinal(client, decisionTx, contract) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(decisionTx ?? ""))) {
    throw new Error("decision_tx is missing or invalid");
  }
  if (!ADDRESS.test(String(contract ?? ""))) throw new Error("genlayer_contract is missing or invalid");
  const tx = await client.waitForFinalization({ hash: decisionTx });
  // Studio's SDK returns numeric enum codes from waitForFinalization, while
  // the receipt helpers usually return names. Normalize both before gating.
  const status = enumName(tx?.statusName ?? tx?.status, STATUS_NAMES);
  const execution = enumName(
    tx?.txExecutionResultName ?? tx?.txExecutionResult,
    EXECUTION_NAMES,
  );
  if (status !== "FINALIZED") {
    throw new Error(`decision transaction is ${status || "UNKNOWN"}, not FINALIZED`);
  }
  if (execution !== "FINISHED_WITH_RETURN") {
    throw new Error(`decision transaction execution is ${execution || "UNKNOWN"}, not successful`);
  }
  const to = tx?.to ?? tx?.txData?.to ?? tx?.data?.to;
  if (to && String(to).toLowerCase() !== contract.toLowerCase()) {
    throw new Error("decision transaction targets a different contract");
  }
  return tx;
}

export async function readFinalReceipt(input, clientOverride) {
  const contract = (input.genlayer_contract ?? process.env.WESEL_CONTRACT ?? "").trim();
  if (!ADDRESS.test(contract)) throw new Error("genlayer_contract is missing or invalid");
  const client = clientOverride ?? finalClient(input);
  return client.readContract({
    address: getAddress(contract),
    functionName: "settlement_receipt",
    args: [input.invoice_id],
    transactionHashVariant: FINAL,
  });
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  const send = args.includes("--send");
  if (!file) throw new Error("usage: node attest.mjs <request.json> [--send]");

  const input = JSON.parse(readFileSync(file, "utf8"));
  for (const key of ["kind", "invoice_id", "buyer_id", "supplier", "pool", "chain_id", "decision_tx"]) {
    if (input[key] === undefined || input[key] === null || input[key] === "") {
      throw new Error(`request is missing ${key}`);
    }
  }
  if (!["FUND", "LOSS"].includes(input.kind)) throw new Error(`unknown kind ${input.kind}`);
  const contract = (input.genlayer_contract ?? process.env.WESEL_CONTRACT ?? "").trim();
  if (!ADDRESS.test(contract)) throw new Error("genlayer_contract is missing or invalid");

  const pk = process.env.ATTESTOR_PRIVATE_KEY;
  if (!pk) throw new Error("ATTESTOR_PRIVATE_KEY is not set");
  const account = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
  const domain = domainFor(input.pool, input.chain_id);

  const client = finalClient(input);
  await assertDecisionFinal(client, input.decision_tx, contract);

  // Read at the latest finalized state root. Pending or failed decisions never
  // reach this call, so the attestor cannot sign an unfinalized result.
  const receipt = await readFinalReceipt(input, client);
  const signed =
    input.kind === "FUND"
      ? await signFunding(account, receipt, input, domain)
      : await signLoss(account, receipt, input, domain);

  const typed =
    input.kind === "FUND"
      ? { primaryType: "Funding", message: signed.funding }
      : { primaryType: "Loss", message: signed.loss };
  const out = {
    ...input,
    attestor: account.address,
    genlayer_contract: getAddress(contract),
    settlement_receipt: receipt,
    typed_data: { domain, types: TYPES, ...typed },
    signature: signed.signature,
    ...(input.kind === "FUND"
      ? {
          buyer_acceptance: signed.acceptance,
          buyer_signature: signed.buyerSignature,
        }
      : {}),
  };
  const outFile = file.replace(/\.json$/, ".signed.json");
  writeFileSync(outFile, JSON.stringify(stringify(out), null, 2));
  console.log(`signed with ${account.address} -> ${outFile}`);

  if (send) {
    const deployer = process.env.DEPLOYER_PRIVATE_KEY;
    if (!deployer) throw new Error("DEPLOYER_PRIVATE_KEY is not set");
    const rpc = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";
    const wallet = createWalletClient({
      account: privateKeyToAccount(deployer.startsWith("0x") ? deployer : `0x${deployer}`),
      chain: baseSepolia,
      transport: http(rpc),
    });
    const publicClient = createPublicClient({ chain: baseSepolia, transport: http(rpc) });

    const hash =
      input.kind === "FUND"
        ? await wallet.writeContract({
            address: getAddress(input.pool),
            abi: POOL_ABI,
            functionName: "fund",
            args: [signed.funding, signed.acceptance, signed.buyerSignature, signed.signature],
          })
        : await wallet.writeContract({
            address: getAddress(input.pool),
            abi: POOL_ABI,
            functionName: "writeOff",
            args: [signed.loss, signed.signature],
          });

    const tx = await publicClient.waitForTransactionReceipt({ hash });
    if (tx.status !== "success") throw new Error(`${input.kind} transaction reverted: ${tx.transactionHash}`);
    console.log(`${input.kind} confirmed in ${tx.transactionHash} (block ${tx.blockNumber})`);
  }
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(resolvePath(process.argv[1])).href;
if (invoked) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
