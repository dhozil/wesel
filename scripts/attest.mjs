#!/usr/bin/env node
/**
 * Signs a Wesel settlement receipt and (optionally) submits it to the pool.
 *
 *   node attest.mjs receipt.json              # writes receipt.signed.json
 *   node attest.mjs receipt.json --send       # also calls pool.fund/redeem
 *
 * The input is the JSON returned by the Intelligent Contract view
 * settlement_receipt(invoice_id), plus the pool/chain context:
 *
 * {
 *   "schema": "wesel.v1",
 *   "kind": "FUND",
 *   "invoice_id": "inv-001",
 *   "buyer_id": "acme",
 *   "supplier": "0x...",
 *   "face_amount": "12000000000",
 *   "advance_amount": "11820000000",
 *   "due_at": 1900000000,
 *   "nonce": 1800000000,
 *   "evidence_flags": "TREASURY_PUBLIC",
 *   "pool": "0x...",
 *   "chain_id": 84532
 * }
 *
 * Only the attestor key can produce a signature the pool accepts. Keep it on a
 * host that never exposes it to the browser.
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  parseAbi,
  toBytes,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const POOL_ABI = parseAbi([
  "struct FundingReceipt { bytes32 invoiceKey; bytes32 buyerKey; address supplier; uint256 faceAmount; uint256 advanceAmount; uint256 dueAt; uint256 nonce; bytes32 evidenceHash; }",
  "struct LossReceipt { bytes32 invoiceKey; uint256 lossAmount; uint256 nonce; }",
  "function fund(FundingReceipt receipt, bytes signature) returns (bool)",
  "function writeOff(LossReceipt receipt, bytes signature) returns (bool)",
]);

const TYPES = {
  Funding: [
    { name: "invoiceKey", type: "bytes32" },
    { name: "buyerKey", type: "bytes32" },
    { name: "supplier", type: "address" },
    { name: "faceAmount", type: "uint256" },
    { name: "advanceAmount", type: "uint256" },
    { name: "dueAt", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "evidenceHash", type: "bytes32" },
  ],
  Loss: [
    { name: "invoiceKey", type: "bytes32" },
    { name: "lossAmount", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
};

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const send = args.includes("--send");
if (!file) {
  console.error("usage: node attest.mjs <receipt.json> [--send]");
  process.exit(1);
}

const input = JSON.parse(readFileSync(file, "utf8"));
const required = [
  "kind",
  "invoice_id",
  "buyer_id",
  "supplier",
  "face_amount",
  "pool",
  "chain_id",
];
for (const key of required) {
  if (input[key] === undefined || input[key] === null || input[key] === "") {
    console.error(`receipt is missing ${key}`);
    process.exit(1);
  }
}

const pk = process.env.ATTESTOR_PRIVATE_KEY;
if (!pk) {
  console.error("ATTESTOR_PRIVATE_KEY is not set");
  process.exit(1);
}

const account = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
const chainId = Number(input.chain_id);
const domain = {
  name: "WeselPool",
  version: "1",
  chainId,
  verifyingContract: input.pool,
};

const dueAt = input.kind === "FUND" ? resolveDueAt(input) : 0n;
const invoiceKey = keccak256(toBytes(input.invoice_id));
const buyerKey = keccak256(toBytes(input.buyer_id));
const evidenceHash = keccak256(
  toBytes(`${input.schema ?? "wesel.v1"}|${input.evidence_flags ?? ""}`),
);

let signature;
let message;
let primaryType;

if (input.kind === "FUND") {
  primaryType = "Funding";
  message = {
    invoiceKey,
    buyerKey,
    supplier: input.supplier,
    faceAmount: BigInt(input.face_amount),
    advanceAmount: BigInt(input.advance_amount),
    dueAt,
    nonce: BigInt(input.nonce),
    evidenceHash,
  };
} else if (input.kind === "LOSS") {
  primaryType = "Loss";
  message = {
    invoiceKey,
    lossAmount: BigInt(input.loss_amount),
    nonce: BigInt(input.nonce),
  };
} else {
  console.error(`unknown kind ${input.kind}`);
  process.exit(1);
}

signature = await account.signTypedData({ domain, types: TYPES, primaryType, message });

const out = {
  ...input,
  attestor: account.address,
  typed_data: { domain, types: TYPES, primaryType, message: stringify(message) },
  signature,
};
const outFile = file.replace(/\.json$/, ".signed.json");
writeFileSync(outFile, JSON.stringify(out, null, 2));
console.log(`signed with ${account.address} -> ${outFile}`);

if (send) {
  const rpc = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";
  const wallet = createWalletClient({
    account: privateKeyToAccount(process.env.DEPLOYER_PRIVATE_KEY),
    chain: baseSepolia,
    transport: http(rpc),
  });
  const publicClient = createPublicClient({ chain: baseSepolia, transport: http(rpc) });

  const hash =
    input.kind === "FUND"
      ? await wallet.writeContract({
          address: input.pool,
          abi: POOL_ABI,
          functionName: "fund",
          args: [message, signature],
        })
      : await wallet.writeContract({
          address: input.pool,
          abi: POOL_ABI,
          functionName: "writeOff",
          args: [message, signature],
        });

  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  console.log(`${input.kind} confirmed in ${receipt.transactionHash} (block ${receipt.blockNumber})`);
}

/**
 * The IC only knows the due date once funding happens, which is after the
 * receipt is signed. Before that it hands over the tenor instead, and we anchor
 * the due date to the moment of signing. The pool stores this value; the IC
 * stores its own at mirror time, seconds later.
 */
function resolveDueAt(receipt) {
  const given = Number(receipt.due_at ?? 0);
  if (given > 0) return BigInt(given);
  const tenor = Number(receipt.tenor_days ?? 0);
  if (!Number.isFinite(tenor) || tenor <= 0) {
    console.error("FUND receipt needs due_at or tenor_days");
    process.exit(1);
  }
  return BigInt(Math.floor(Date.now() / 1000) + tenor * 86_400);
}

function stringify(value) {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}
