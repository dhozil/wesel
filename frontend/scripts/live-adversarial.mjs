#!/usr/bin/env node
// Replay the adversarial checks against an approved invoice on Studionet.
// Usage: WESEL_CONTRACT=0x... GENLAYER_KEY=0x... node scripts/live-adversarial.mjs <invoice_id> [buyer_id]
import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
import { privateKeyToAccount } from 'viem/accounts'

const ADDRESS = (process.env.WESEL_CONTRACT ?? '').trim()
if (!/^0x[0-9a-fA-F]{40}$/.test(ADDRESS)) {
  console.error('WESEL_CONTRACT is missing or invalid')
  process.exit(2)
}
const [invoiceId, buyerArg] = process.argv.slice(2)
if (!invoiceId) {
  console.error('usage: node scripts/live-adversarial.mjs <invoice_id> [buyer_id]')
  process.exit(2)
}
const rawKey = (process.env.GENLAYER_KEY ?? '').trim()
if (!rawKey) { console.error('GENLAYER_KEY is not set'); process.exit(2) }
const account = privateKeyToAccount(rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`)
const client = createClient({ chain: studionet, account })
const me = account.address.toLowerCase()
const stamp = Date.now().toString(36)
const terminal = new Set(['FINALIZED', 'UNDETERMINED', 'CANCELED', 'VALIDATORS_TIMEOUT', 'LEADER_TIMEOUT'])
const STATUS = { 5: 'ACCEPTED', 6: 'UNDETERMINED', 7: 'FINALIZED', 8: 'CANCELED', 11: 'VALIDATORS_TIMEOUT', 12: 'LEADER_TIMEOUT' }
const EXEC = { 1: 'FINISHED_WITH_RETURN', 2: 'FINISHED_WITH_ERROR', 3: 'TIMEOUT', 4: 'NONDET_DISAGREE', 5: 'DETERMINISTIC_VIOLATION' }
const nameOf = (v, table) => (v === undefined || v === null ? '' : table[String(v)] ?? String(v))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const checks = []

function check(name, ok, detail, hash = '') {
  checks.push({ name, ok, detail: String(detail).slice(0, 300), hash })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(26)} ${hash}  ${String(detail).slice(0, 180)}`)
}

// Deliberately generic: estimateTransactionFeesForWrite simulates the call and
// would stop a known revert before broadcast. These checks need a mined,
// reverted transaction so the guard is proven on-chain.
async function genericFees() {
  const e = await client.estimateTransactionFees({})
  return { distribution: e.distribution, messageAllocations: e.messageAllocations, feeValue: e.feeValue }
}

async function wait(hash) {
  let tx = null
  for (let i = 0; i < 120; i++) {
    await sleep(5000)
    try { tx = await client.getTransaction({ hash }) } catch { continue }
    const status = nameOf(tx?.statusName ?? tx?.status, STATUS)
    if (terminal.has(status)) break
  }
  const leader = tx?.consensus_data?.leader_receipt?.[0]
  const status = nameOf(tx?.statusName ?? tx?.status, STATUS)
  const execution = nameOf(tx?.txExecutionResultName ?? tx?.txExecutionResult ?? leader?.execution_result, EXEC)
  const error = String(leader?.result?.payload ?? leader?.error ?? '')
  const executed = execution === 'SUCCESS' || execution === 'FINISHED_WITH_RETURN' || execution === '1'
  return { hash, status, execution, error, ok: status === 'FINALIZED' && executed }
}

async function expectRevert(name, args, pattern) {
  try {
    const fees = await genericFees()
    const hash = await client.writeContract({ address: ADDRESS, functionName: name, args, value: 0n, fees })
    const out = await wait(hash)
    check(`${name} rejects`, !out.ok && pattern.test(out.error), out.error || 'unexpected success', hash)
    return out
  } catch (err) {
    check(`${name} rejects`, false, err?.message ?? err)
    return { ok: false, error: String(err?.message ?? err), hash: '' }
  }
}

const invoice = await client.readContract({ address: ADDRESS, functionName: 'get_invoice', args: [invoiceId] })
if (invoice.status !== 'APPROVED') {
  console.error(`invoice ${invoiceId} is ${invoice.status}; this check needs an APPROVED invoice`)
  process.exit(2)
}
const buyerId = buyerArg || invoice.buyer_id
const buyer = await client.readContract({ address: ADDRESS, functionName: 'get_buyer', args: [buyerId] })
const activeBuyers = await client.readContract({ address: ADDRESS, functionName: 'get_buyers', args: [100n, 0n] })
const selfBuyer = activeBuyers.find((b) => b.wallet?.toLowerCase() === me && b.status === 'ACTIVE')

console.log(`invoice ${invoiceId}  buyer ${buyerId}  signer ${account.address}`)
console.log('--- real on-chain reverts (generic fees, no fee simulation short-circuit) ---')

await expectRevert('underwrite', [invoiceId], /not awaiting underwriting/)
if (buyer.wallet?.toLowerCase() !== me) {
  await expectRevert('confirm_buyer', [buyerId], /only the listed buyer wallet/)
} else {
  check('confirm_buyer skipped', true, 'buyer wallet is the signer; success path already covered')
}
await expectRevert('record_repayment', [invoiceId, '0x' + 'ee'.repeat(32)], /not open/)
await expectRevert('adjudicate_default', [invoiceId], /not open/)
await expectRevert('record_funding', [invoiceId, '0x' + 'ef'.repeat(32)], /transaction receipt not found|receipt|funding/)
await expectRevert('create_invoice', [`${invoiceId}-dup-${stamp}`, buyerId, BigInt(invoice.amount), BigInt(invoice.tenor_days), invoice.description, invoice.po_url, invoice.delivery_url], /duplicate invoice fingerprint/)
await expectRevert('create_invoice', [`${invoiceId}-small-${stamp}`, buyerId, 1n, 30n, 'Adversarial amount below the floor', 'https://example.com/', 'https://example.com/'], /outside the invoice bounds/)
if (selfBuyer) {
  await expectRevert('create_invoice', [`${invoiceId}-self-${stamp}`, selfBuyer.buyer_id, 100_000_000n, 30n, 'Adversarial self-financed invoice', 'https://example.com/', 'https://example.com/'], /cannot finance its own invoice/)
} else {
  check('self-invoice skipped', true, 'no active buyer is controlled by the signer')
}
await expectRevert('set_config', ['not_a_config_key', 1n], /unknown config key/)

const finalInvoice = await client.readContract({ address: ADDRESS, functionName: 'get_invoice', args: [invoiceId] })
check('state unchanged', finalInvoice.status === 'APPROVED' && finalInvoice.funding_tx === '', `${finalInvoice.status} ${finalInvoice.funding_tx}`)

const failed = checks.filter((c) => !c.ok)
console.log(JSON.stringify({ invoiceId, buyerId, total: checks.length, passed: checks.length - failed.length, failed: failed.length, checks }, null, 2))
if (failed.length) process.exitCode = 1