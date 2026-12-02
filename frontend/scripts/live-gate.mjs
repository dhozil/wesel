#!/usr/bin/env node
// Live proof of the two funding gates that source tests cover:
//   1. an approved invoice with no buyer acceptance cannot record funding;
//   2. after acceptance, a Base tx already used by another invoice is refused.
// This intentionally submits real GenLayer transactions that must fail.
import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { keccak256, toHex } from 'viem'
import { assertDecisionFinal } from '../../scripts/attest.mjs'
import { writeFees } from './write-fees.mjs'

const ADDRESS = (process.env.WESEL_CONTRACT ?? '').trim()
const FUNDING_TX = (process.env.FUNDING_TX ?? '').trim()
const rawOwner = (process.env.OWNER_KEY ?? '').trim()
const rawBuyer = (process.env.BUYER_KEY ?? '').trim()
if (!/^0x[0-9a-fA-F]{40}$/.test(ADDRESS)) throw new Error('WESEL_CONTRACT is missing or invalid')
if (!/^0x[0-9a-fA-F]{64}$/.test(FUNDING_TX)) throw new Error('FUNDING_TX is missing or invalid')
if (!rawOwner || !rawBuyer) throw new Error('OWNER_KEY and BUYER_KEY are required')
const key = (raw) => (raw.startsWith('0x') ? raw : `0x${raw}`)
const ownerAccount = privateKeyToAccount(key(rawOwner))
const buyerAccount = privateKeyToAccount(key(rawBuyer))
const owner = createClient({ chain: studionet, account: ownerAccount })
const buyer = createClient({ chain: studionet, account: buyerAccount })

const STATUS = { 7: 'FINALIZED', 8: 'CANCELED', 11: 'VALIDATORS_TIMEOUT', 12: 'LEADER_TIMEOUT' }
const EXEC = { 1: 'FINISHED_WITH_RETURN', 2: 'FINISHED_WITH_ERROR', 3: 'TIMEOUT', 4: 'NONDET_DISAGREE', 5: 'DETERMINISTIC_VIOLATION' }
const nameOf = (v, table) => (v === undefined || v === null ? '' : table[String(v)] ?? String(v))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitTx(hash) {
  let tx
  for (let i = 0; i < 120; i += 1) {
    try {
      tx = await owner.getTransaction({ hash })
      const status = nameOf(tx?.statusName ?? tx?.status, STATUS)
      if (['FINALIZED', 'CANCELED', 'VALIDATORS_TIMEOUT', 'LEADER_TIMEOUT'].includes(status)) break
    } catch {
      // Studio returns not-found while the transaction is still pending.
    }
    await sleep(5000)
  }
  const leader = tx?.consensus_data?.leader_receipt?.[0]
  return {
    hash,
    status: nameOf(tx?.statusName ?? tx?.status, STATUS),
    execution: nameOf(tx?.txExecutionResultName ?? tx?.txExecutionResult ?? leader?.execution_result, EXEC),
    error: String(leader?.result?.payload ?? leader?.error ?? ''),
  }
}

async function write(label, client, account, functionName, args) {
  const fees = await writeFees(client, { account, address: ADDRESS, functionName, args, value: 0n })
  const hash = await client.writeContract({ address: ADDRESS, functionName, args, value: 0n, fees })
  const out = await waitTx(hash)
  if (out.status !== 'FINALIZED' || out.execution !== 'FINISHED_WITH_RETURN') {
    throw new Error(`${label} ${out.status}/${out.execution}: ${out.error}`)
  }
  console.log(`${label}: ${out.status} ${out.execution} ${hash}`)
  return hash
}

async function expectedFailure(label, pattern) {
  const fees = await owner.estimateTransactionFees({})
  const hash = await owner.writeContract({
    address: ADDRESS,
    functionName: 'record_funding',
    args: [invoiceId, FUNDING_TX],
    value: 0n,
    fees: { distribution: fees.distribution, messageAllocations: fees.messageAllocations, feeValue: fees.feeValue },
  })
  const out = await waitTx(hash)
  const ok = out.status === 'FINALIZED' && out.execution !== 'FINISHED_WITH_RETURN' && pattern.test(out.error)
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${out.status}/${out.execution} ${hash}`)
  if (!ok) throw new Error(`${label} did not fail as expected: ${out.error.slice(0, 500)}`)
  return out
}

const stamp = Date.now().toString(36)
const invoiceId = `live-gate-${stamp}`
const buyerId = `live-gate-buyer-${stamp}`

await write('set_config min_invoice', owner, ownerAccount, 'set_config', ['min_invoice', 50_000_000n])
await write('register_buyer', owner, ownerAccount, 'register_buyer', [
  buyerId, 'Live gate buyer', 'https://example.com', 'https://example.com', 'base-sepolia', buyerAccount.address,
])
await write('confirm_buyer', buyer, buyerAccount, 'confirm_buyer', [buyerId])
await write('create_invoice', owner, ownerAccount, 'create_invoice', [
  invoiceId, buyerId, 50_000_000n, 7n, 'Live gate: no acceptance / used tx', 'https://example.com', 'https://example.com',
])
const decisionTx = await write('underwrite', owner, ownerAccount, 'underwrite', [invoiceId])
await assertDecisionFinal(owner, decisionTx, ADDRESS)
const pending = await owner.readContract({ address: ADDRESS, functionName: 'get_invoice', args: [invoiceId] })
if (pending.status !== 'APPROVED' || Number(pending.buyer_accepted_at) !== 0) {
  throw new Error(`gate invoice is ${pending.status}/accepted=${pending.buyer_accepted_at}`)
}
console.log(`  pending invoice ${invoiceId}: APPROVED, no buyer acceptance`)
await expectedFailure('record_funding rejects missing buyer acceptance', /buyer has not accepted/)
await write('accept_invoice', buyer, buyerAccount, 'accept_invoice', [invoiceId])
await expectedFailure('record_funding rejects reused Base tx', /already used/)
const final = await owner.readContract({ address: ADDRESS, functionName: 'get_invoice', args: [invoiceId] })
if (final.status !== 'APPROVED' || final.funding_tx !== '') throw new Error(`gate invoice changed: ${final.status}/${final.funding_tx}`)
const stats = await owner.readContract({ address: ADDRESS, functionName: 'get_stats', args: [] })
console.log(JSON.stringify({
  invoice_id: invoiceId,
  buyer_id: buyerId,
  funding_tx: FUNDING_TX,
  invoice_key: keccak256(toHex(invoiceId)),
  decision_tx: decisionTx,
  final_status: final.status,
  funded_total: stats.funded,
}, null, 2))
