#!/usr/bin/env node
/**
 * Route A live proof: a contract-wallet buyer (BuyerSmartWallet on Base
 * Sepolia) accepts a GenLayer invoice through its EOA controller, enrolls an
 * EIP-1271 witness for that exact invoice, funds it as msg.sender, and repays.
 *
 * The relayer cannot fund: only the wallet itself may call fund() for route A,
 * and the pool re-checks the witness it recorded.
 *
 * Usage:
 *   OWNER_KEY=.. BUYER_KEY=.. WESEL_CONTRACT=.. POOL_ADDRESS=.. WALLET_ADDRESS=.. \
 *     node frontend/scripts/live-contract-buyer.mjs
 */
import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
import { createPublicClient, createWalletClient, encodeFunctionData, formatUnits, http, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { baseSepolia } from 'viem/chains'
import {
  FINAL,
  POOL_ABI as ATTEST_POOL_ABI,
  assertDecisionFinal,
  assertFinalFunding,
  domainFor,
  readFinalReceipt,
  signFunding,
} from '../../scripts/attest.mjs'
import { writeFees } from './write-fees.mjs'

const BOOK = (process.env.WESEL_CONTRACT ?? '').trim()
const POOL = (process.env.POOL_ADDRESS ?? '').trim()
const WALLET = (process.env.WALLET_ADDRESS ?? '').trim()
if (!/^0x[0-9a-fA-F]{40}$/.test(BOOK) || !/^0x[0-9a-fA-F]{40}$/.test(POOL)) {
  throw new Error('WESEL_CONTRACT and POOL_ADDRESS must be set')
}
if (!/^0x[0-9a-fA-F]{40}$/.test(WALLET)) throw new Error('WALLET_ADDRESS must be set')
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e'
const RPC = process.env.BASE_RPC ?? 'https://sepolia.base.org'
const AMOUNT = BigInt(process.env.AMOUNT ?? '5000000')
const TENOR_DAYS = BigInt(process.env.TENOR_DAYS ?? '7')
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

const ERC20_ABI = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
])
const WALLET_ABI = parseAbi(['function execute(address target, uint256 value, bytes data) returns (bytes)'])
const POOL_ABI = [
  ...ATTEST_POOL_ABI,
  ...parseAbi([
    'function buyerAcceptanceDigest((bytes32,bytes32,address,address,uint256,uint256,uint256,bytes32,uint256)) view returns (bytes32)',
    'function buyerWitnessDigest(address wallet, bytes32 invoiceKey, bytes32 digest, uint256 notAfter) view returns (bytes32)',
    'function acceptInvoiceAsContract(address wallet, bytes32 invoiceKey, bytes32 digest, uint256 notAfter, bytes signature) returns (bytes32)',
    'function buyerWitnessRecorded(bytes32 witness) view returns (bool)',
    'function repay(bytes32 invoiceKey, uint256 amount) returns (uint256)',
    'function idleLiquidity() view returns (uint256)',
    'function totalAssets() view returns (uint256)',
    'function totalSupply() view returns (uint256)',
  ]),
]
const DOMAIN = domainFor(POOL, baseSepolia.id)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const terminal = new Set(['FINALIZED', 'UNDETERMINED', 'CANCELED', 'VALIDATORS_TIMEOUT', 'LEADER_TIMEOUT'])
const replacer = (_k, v) => (typeof v === 'bigint' ? v.toString() : v)

function key(name) {
  const raw = (process.env[name] ?? '').trim()
  if (!raw) throw new Error(`${name} is not set`)
  return raw.startsWith('0x') ? raw : `0x${raw}`
}

const ownerAccount = privateKeyToAccount(key('OWNER_KEY'))
const buyerAccount = privateKeyToAccount(key('BUYER_KEY'))
const owner = createClient({ chain: studionet, account: ownerAccount })
const buyer = createClient({ chain: studionet, account: buyerAccount })
const base = createPublicClient({ chain: baseSepolia, transport: http(RPC) })
const ownerBase = createWalletClient({ account: ownerAccount, chain: baseSepolia, transport: http(RPC) })
const buyerBase = createWalletClient({ account: buyerAccount, chain: baseSepolia, transport: http(RPC) })

const stamp = Date.now().toString(36)
const buyerId = (process.env.BUYER_ID ?? `live-1271-buyer-${stamp}`).trim()
const invoiceId = (process.env.INVOICE_ID ?? `live-1271-inv-${stamp}`).trim()
const evidence = (process.env.EVIDENCE_URL ?? 'https://example.com').trim()

async function waitGen(client, hash, label) {
  let tx = null
  let last = ''
  for (let i = 0; i < 180; i++) {
    await sleep(5000)
    try { tx = await client.getTransaction({ hash }) } catch { continue }
    const status = String(tx?.statusName ?? tx?.status ?? 'PENDING').toUpperCase()
    if (status !== last) { console.log(`  ${label}: ${status}`); last = status }
    if (terminal.has(status)) break
  }
  const status = String(tx?.statusName ?? tx?.status ?? 'PENDING').toUpperCase()
  const leader = tx?.consensus_data?.leader_receipt?.[0]
  const execution = leader?.execution_result ?? 'SUCCESS'
  if (status !== 'FINALIZED' || !['SUCCESS', 0, '0'].includes(execution)) {
    const detail = leader?.result?.payload ?? leader?.error ?? execution
    throw new Error(`${label} failed: status=${status} detail=${String(detail).slice(0, 400)}`)
  }
  return tx
}

async function write(label, client, account, functionName, args) {
  console.log(`\n== ${label} ==`)
  const fees = await writeFees(client, { account, address: BOOK, functionName, args })
  const hash = await client.writeContract({ account, address: BOOK, functionName, args, fees })
  console.log(`  tx ${hash}`)
  await waitGen(client, hash, label)
  return hash
}

async function readBook(functionName, args = []) {
  return owner.readContract({ address: BOOK, functionName, args, transactionHashVariant: FINAL })
}

async function waitBase(hash, label) {
  const receipt = await base.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`${label} reverted in ${hash}`)
  console.log(`  ${label} ${hash} block ${receipt.blockNumber}`)
  return receipt
}

function transferTo(logs, from, to) {
  let total = 0n
  for (const log of logs) {
    if (log.address.toLowerCase() !== USDC.toLowerCase()) continue
    if (log.topics[0]?.toLowerCase() !== TRANSFER_TOPIC) continue
    const source = `0x${log.topics[1].slice(26)}`.toLowerCase()
    const target = `0x${log.topics[2].slice(26)}`.toLowerCase()
    if (source === from.toLowerCase() && target === to.toLowerCase()) total += BigInt(log.data)
  }
  return total
}

console.log('Wesel route A: contract-wallet buyer')
console.log('book   ', BOOK)
console.log('pool   ', POOL)
console.log('wallet ', WALLET)
console.log('owner  ', ownerAccount.address)
console.log('buyer  ', buyerAccount.address, '(controller)')
console.log('face   ', formatUnits(AMOUNT, 6), 'USDC /', Number(TENOR_DAYS), 'days')

const code = await base.getCode({ address: WALLET })
if (!code || code === '0x') throw new Error('WALLET_ADDRESS is not a contract on this chain')

const buyerRecord = await readBook('get_buyer', [buyerId]).catch(() => null)
if (!buyerRecord) {
  await write('register_buyer (contract wallet)', owner, ownerAccount, 'register_buyer', [
    buyerId, 'Contract-wallet buyer', evidence, evidence, 'base-sepolia', WALLET,
  ])
  await write('set_buyer_controller', owner, ownerAccount, 'set_buyer_controller', [buyerId, buyerAccount.address])
  await write('confirm_buyer (controller)', buyer, buyerAccount, 'confirm_buyer', [buyerId])
}
const record = await readBook('get_buyer', [buyerId])
if (record.wallet.toLowerCase() !== WALLET.toLowerCase()) throw new Error(`buyer wallet is ${record.wallet}`)
if (record.controller.toLowerCase() !== buyerAccount.address.toLowerCase()) {
  throw new Error(`buyer controller is ${record.controller}`)
}
if (record.status !== 'ACTIVE') throw new Error(`buyer is ${record.status}`)
console.log(`  buyer ${buyerId}: wallet ${record.wallet}, controller ${record.controller}, ${record.status}`)

const config = await readBook('get_config')
if (BigInt(config.min_invoice) > AMOUNT) {
  await write('set_config min_invoice', owner, ownerAccount, 'set_config', ['min_invoice', AMOUNT])
}

const resumeInvoice = (process.env.INVOICE_ID ?? '').trim()
let invoice
let underwriteTx = (process.env.DECISION_TX ?? '').trim()
if (resumeInvoice) {
  invoice = await readBook('get_invoice', [invoiceId])
  if (invoice.buyer_id !== buyerId) throw new Error(`invoice belongs to ${invoice.buyer_id}`)
  if (!underwriteTx) throw new Error('resuming needs DECISION_TX for the final underwrite')
  console.log(`  resuming ${invoiceId}: ${invoice.status}, accepted=${invoice.buyer_accepted_at}`)
} else {
  await write('create_invoice (supplier)', owner, ownerAccount, 'create_invoice', [
    invoiceId, buyerId, AMOUNT, TENOR_DAYS, `Route A contract-wallet settlement ${stamp}`, evidence, evidence,
  ])
  underwriteTx = await write('underwrite', owner, ownerAccount, 'underwrite', [invoiceId])
  invoice = await readBook('get_invoice', [invoiceId])
}
await assertDecisionFinal(owner, underwriteTx, BOOK)
if (invoice.status !== 'APPROVED') throw new Error(`invoice is ${invoice.status}: ${invoice.declined_reason}`)

if (!invoice.buyer_accepted_at) {
  await write('accept_invoice (controller signs for the wallet)', buyer, buyerAccount, 'accept_invoice', [invoiceId])
  invoice = await readBook('get_invoice', [invoiceId])
}
if (!invoice.buyer_accepted_at) throw new Error('acceptance did not finalize')
if (invoice.buyer_accepted_by.toLowerCase() !== WALLET.toLowerCase()) {
  throw new Error(`acceptance attributed to ${invoice.buyer_accepted_by}, not the wallet`)
}
console.log(`  accepted by wallet ${invoice.buyer_accepted_by}`)

const attestInput = {
  kind: 'FUND',
  invoice_id: invoiceId,
  buyer_id: buyerId,
  supplier: ownerAccount.address,
  genlayer_contract: BOOK,
  decision_tx: underwriteTx,
  pool: POOL,
  chain_id: baseSepolia.id,
  witness_approved: true,
  witness_wallet: WALLET,
  not_after: Math.floor(Date.now() / 1000) + 3600,
}
const receipt = await readFinalReceipt(attestInput, owner)
const acceptance = assertFinalFunding(receipt, attestInput)
const advance = BigInt(acceptance.advanceAmount)
const face = BigInt(acceptance.faceAmount)
const signed = await signFunding(ownerAccount, receipt, attestInput, DOMAIN)
console.log(`  attestor signed funding: advance ${formatUnits(advance, 6)}, face ${formatUnits(face, 6)}`)

const invoiceKey = acceptance.invoiceKey
// The parsed ABI keeps the inline tuple unnamed, so pass the fields in order
// instead of a struct object (viem only maps objects onto named components).
const digest = await base.readContract({
  address: POOL,
  abi: POOL_ABI,
  functionName: 'buyerAcceptanceDigest',
  args: [[
    invoiceKey,
    acceptance.buyerKey,
    acceptance.buyer,
    acceptance.supplier,
    acceptance.faceAmount,
    acceptance.advanceAmount,
    acceptance.dueAt,
    acceptance.acceptanceHash,
    acceptance.notAfter,
  ]],
})
const witness = await base.readContract({
  address: POOL,
  abi: POOL_ABI,
  functionName: 'buyerWitnessDigest',
  args: [WALLET, invoiceKey, digest, acceptance.notAfter],
})
const witnessSig = await buyerAccount.signMessage({ message: { raw: witness } })
console.log('\n== acceptInvoiceAsContract (EIP-1271 witness) ==')
const enrollHash = await ownerBase.writeContract({
  address: POOL, abi: POOL_ABI, functionName: 'acceptInvoiceAsContract',
  args: [WALLET, invoiceKey, digest, acceptance.notAfter, witnessSig],
})
const enrollReceipt = await waitBase(enrollHash, 'acceptInvoiceAsContract')
const enrollLogs = enrollReceipt.logs.length
if (!(await base.readContract({ address: POOL, abi: POOL_ABI, functionName: 'buyerWitnessRecorded', args: [witness] }))) {
  throw new Error('pool did not record the witness')
}
console.log(`  witness recorded ${witness} (${enrollLogs} logs)`)

// Negative proof: the relayer cannot fund this invoice even with the attestor
// signature, because msg.sender is not the buyer wallet.
let relayerRejected = 'unexpected-success'
try {
  await base.simulateContract({
    address: POOL, abi: POOL_ABI, functionName: 'fund',
    args: [signed.funding, signed.acceptance, '', signed.signature], account: ownerAccount,
  })
} catch (err) {
  relayerRejected = String(err?.shortMessage ?? err?.message ?? err).split('\n')[0].slice(0, 120)
}
console.log(`  relayer fund rejected: ${relayerRejected}`)
if (relayerRejected === 'unexpected-success') throw new Error('relayer funded a contract buyer')

const fundData = await buyerBase.writeContract({
  address: WALLET, abi: WALLET_ABI, functionName: 'execute',
  args: [POOL, 0n, encodeFund(signed)],
})
const fundReceipt = await waitBase(fundData, 'wallet.execute(fund)')
const paid = transferTo(fundReceipt.logs, POOL, ownerAccount.address)
console.log(`  supplier received ${formatUnits(paid, 6)} USDC`)
if (paid < advance) throw new Error('funding transfer is below the advance')

await write('record_funding (relayer)', owner, ownerAccount, 'record_funding', [invoiceId, fundData])
invoice = await readBook('get_invoice', [invoiceId])
if (invoice.status !== 'FUNDED') throw new Error(`invoice did not reach FUNDED: ${invoice.status}`)

const walletUsdc = await base.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [WALLET] })
if (walletUsdc < face) {
  console.log('\n== fund the wallet with the face value (owner) ==')
  const topUp = await ownerBase.writeContract({
    address: USDC, abi: ERC20_ABI, functionName: 'transfer', args: [WALLET, face],
  })
  await waitBase(topUp, 'USDC transfer to wallet')
}
const approveData = await buyerBase.writeContract({
  address: WALLET, abi: WALLET_ABI, functionName: 'execute',
  args: [USDC, 0n, encodeApprove(POOL, face)],
})
await waitBase(approveData, 'wallet.execute(approve)')

const repayData = await buyerBase.writeContract({
  address: WALLET, abi: WALLET_ABI, functionName: 'execute',
  args: [POOL, 0n, encodeRepay(invoiceKey, face)],
})
const repayReceipt = await waitBase(repayData, 'wallet.execute(repay)')
const received = transferTo(repayReceipt.logs, WALLET, POOL)
console.log(`  pool received ${formatUnits(received, 6)} USDC from the wallet`)
if (received < face) throw new Error('repayment is below face value')

await write('record_repayment (relayer)', owner, ownerAccount, 'record_repayment', [invoiceId, repayData])
const [finalInvoice, stats] = await Promise.all([readBook('get_invoice', [invoiceId]), readBook('get_stats')])
if (finalInvoice.status !== 'REPAID') throw new Error(`invoice is ${finalInvoice.status}, not REPAID`)
const [totalAssets, totalSupply, idle] = await Promise.all([
  base.readContract({ address: POOL, abi: POOL_ABI, functionName: 'totalAssets' }),
  base.readContract({ address: POOL, abi: POOL_ABI, functionName: 'totalSupply' }),
  base.readContract({ address: POOL, abi: POOL_ABI, functionName: 'idleLiquidity' }),
])
console.log('\n== result ==')
console.log(JSON.stringify({
  invoice_id: invoiceId,
  buyer_id: buyerId,
  buyer_wallet: WALLET,
  buyer_controller: buyerAccount.address,
  invoice_key: invoiceKey,
  witness,
  witness_tx: enrollHash,
  funding_tx_base: fundData,
  repayment_tx_base: repayData,
  face: face.toString(),
  advance: advance.toString(),
  supplier_received: paid.toString(),
  relayer_fund_rejection: relayerRejected,
  pool_total_assets: totalAssets.toString(),
  pool_total_supply: totalSupply.toString(),
  pool_idle: idle.toString(),
  stats,
}, replacer, 2))

function encodeFund(signedFunding) {
  return encodeFunctionData({
    abi: POOL_ABI,
    functionName: 'fund',
    args: [signedFunding.funding, signedFunding.acceptance, '', signedFunding.signature],
  })
}

function encodeApprove(spender, amount) {
  return encodeFunctionData({ abi: ERC20_ABI, functionName: 'approve', args: [spender, amount] })
}

function encodeRepay(invoiceKey_, amount) {
  return encodeFunctionData({ abi: POOL_ABI, functionName: 'repay', args: [invoiceKey_, amount] })
}
