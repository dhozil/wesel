#!/usr/bin/env node
/**
 * One complete Wesel cycle with three distinct signers.
 *
 * owner  registers the buyer, funds the pool, attests and mirrors funding
 * seller creates and underwrites the invoice
 * buyer  self-confirms and accepts the invoice, signs the EIP-712
 *        acceptance, pays USDC on Base and records the repayment
 *
 * Every GenLayer write is fee-estimated for that exact method and signer with
 * estimateTransactionFeesForWrite(), then passed as
 * { distribution, messageAllocations, feeValue }. That is the fix for Studio's
 * "fees are required on this chain" rejection.
 *
 * Usage:
 *   OWNER_KEY=0x... SELLER_KEY=0x... BUYER_KEY=0x... node scripts/live-cycle.mjs
 *
 * Required: WESEL_CONTRACT and POOL_ADDRESS, because both addresses are
 * chain-specific and hardcoding one turns a redeploy into a silent replay
 * against the wrong book or pool.
 *
 * Optional: AMOUNT_USDC (default 10), TENOR_DAYS (default 7), BASE_RPC,
 * BUYER_ID / INVOICE_ID (resume an existing row), EVIDENCE_URL (default
 * https://example.com for this testnet harness).
 * The buyer must already hold USDC and Base ETH. Never commit a key.
 */
import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  formatUnits,
  http,
  keccak256,
  parseAbi,
  parseUnits,
  toHex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { baseSepolia } from 'viem/chains'
import {
  FINAL,
  POOL_ABI as ATTEST_POOL_ABI,
  TYPES,
  assertDecisionFinal,
  assertFinalFunding,
  domainFor,
  readFinalReceipt,
  signFunding,
} from '../../scripts/attest.mjs'
import { writeFees } from './write-fees.mjs'

const BOOK = (process.env.WESEL_CONTRACT ?? '').trim()
const POOL = (process.env.POOL_ADDRESS ?? '').trim()
if (!/^0x[0-9a-fA-F]{40}$/.test(BOOK) || !/^0x[0-9a-fA-F]{40}$/.test(POOL)) {
  throw new Error('WESEL_CONTRACT and POOL_ADDRESS must be set to deployed addresses')
}
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e'
const BASE_RPC = process.env.BASE_RPC ?? 'https://sepolia.base.org'
const AMOUNT = parseUnits(process.env.AMOUNT_USDC ?? '10', 6)
const TENOR_DAYS = Number(process.env.TENOR_DAYS ?? '7')
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

const ERC20_ABI = parseAbi([
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
])

const POOL_ABI = [
  ...ATTEST_POOL_ABI,
  ...parseAbi([
    'function repay(bytes32 invoiceKey, uint256 amount) returns (uint256)',
    'function totalAssets() view returns (uint256)',
    'function totalSupply() view returns (uint256)',
    'function idleLiquidity() view returns (uint256)',
  ]),
]
const DOMAIN = domainFor(POOL, baseSepolia.id)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const terminal = new Set(['FINALIZED', 'UNDETERMINED', 'CANCELED', 'VALIDATORS_TIMEOUT', 'LEADER_TIMEOUT'])

function key(name) {
  const raw = (process.env[name] ?? '').trim()
  if (!raw) throw new Error(`${name} is not set`)
  return raw.startsWith('0x') ? raw : `0x${raw}`
}

const ownerAccount = privateKeyToAccount(key('OWNER_KEY'))
const sellerAccount = privateKeyToAccount(key('SELLER_KEY'))
const buyerAccount = privateKeyToAccount(key('BUYER_KEY'))
const owner = createClient({ chain: studionet, account: ownerAccount })
const seller = createClient({ chain: studionet, account: sellerAccount })
const buyer = createClient({ chain: studionet, account: buyerAccount })
const base = createPublicClient({ chain: baseSepolia, transport: http(BASE_RPC) })
const ownerBase = createWalletClient({ account: ownerAccount, chain: baseSepolia, transport: http(BASE_RPC) })
const buyerBase = createWalletClient({ account: buyerAccount, chain: baseSepolia, transport: http(BASE_RPC) })

const stamp = Date.now().toString(36)
const existingBuyerId = (process.env.BUYER_ID ?? '').trim()
const existingInvoiceId = (process.env.INVOICE_ID ?? '').trim()
const resumeRepay = process.env.REPAY_ONLY === '1'
const buyerId = existingBuyerId || `live-buyer-${stamp}`
const invoiceId = existingInvoiceId || `live-inv-${stamp}`
const EVIDENCE_URL = (process.env.EVIDENCE_URL ?? 'https://example.com').trim()
const treasury = EVIDENCE_URL
const governance = EVIDENCE_URL
const po = EVIDENCE_URL
const delivery = EVIDENCE_URL
const description = `Independent buyer/seller cycle ${stamp} - ${formatUnits(AMOUNT, 6)} USDC receivable`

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

async function rpcRetry(fn, label, attempts = 4) {
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      if (i === attempts - 1) throw err
      const detail = String(err?.shortMessage ?? err?.message ?? err).slice(0, 120)
      console.log(`  ${label}: transient RPC error, retrying (${i + 1}/${attempts}): ${detail}`)
      await sleep(3000 * (i + 1))
    }
  }
}

async function write(label, client, account, functionName, args) {
  console.log(`\n== ${label} ==`)
  console.log(`  signer ${account.address}`)
  let fees
  try {
    fees = await rpcRetry(
      () => writeFees(client, { account, address: BOOK, functionName, args }),
      `fee estimate ${functionName}`,
      2,
    )
  } catch (err) {
    if (functionName !== 'underwrite') throw err
    // The Studio estimator simulates the call. If that simulation cannot run,
    // build the chain's default envelope instead. estimateTransactionFees() is
    // the documented fallback, and the write still goes through consensus.
    console.log(`  ${functionName}: write-specific simulation unavailable; using the generic fee envelope`)
    const estimate = await rpcRetry(() => client.estimateTransactionFees({}), 'generic fee estimate')
    fees = {
      distribution: estimate.distribution,
      messageAllocations: estimate.messageAllocations,
      feeValue: estimate.feeValue,
    }
  }
  console.log(`  fee ${formatEther(BigInt(fees.feeValue))} GEN`)
  const hash = await client.writeContract({ account, address: BOOK, functionName, args, fees })
  console.log(`  tx ${hash}`)
  await waitGen(client, hash, label)
  return hash
}

async function readBook(functionName, args = []) {
  return rpcRetry(
    () => owner.readContract({ address: BOOK, functionName, args, transactionHashVariant: FINAL }),
    `read ${functionName}`,
  )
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

const replacer = (_k, v) => (typeof v === 'bigint' ? v.toString() : v)

let floorRaised = false
try {
  console.log('Wesel independent buyer/seller cycle')
  console.log('book  ', BOOK)
  console.log('pool  ', POOL)
  console.log('owner ', ownerAccount.address)
  console.log('seller', sellerAccount.address)
  console.log('buyer ', buyerAccount.address)
  console.log('face  ', formatUnits(AMOUNT, 6), 'USDC /', TENOR_DAYS, 'days')

  const [sellerUsdc, buyerUsdc, sellerEth, buyerEth, idle] = await Promise.all([
    base.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [sellerAccount.address] }),
    base.readContract({ address: USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [buyerAccount.address] }),
    base.getBalance({ address: sellerAccount.address }),
    base.getBalance({ address: buyerAccount.address }),
    base.readContract({ address: POOL, abi: POOL_ABI, functionName: 'idleLiquidity' }),
  ])
  console.log(`  seller USDC ${formatUnits(sellerUsdc, 6)}, ETH ${formatEther(sellerEth)}`)
  console.log(`  buyer  USDC ${formatUnits(buyerUsdc, 6)}, ETH ${formatEther(buyerEth)}`)
  console.log(`  pool   idle ${formatUnits(idle, 6)} USDC`)
  if (buyerUsdc < AMOUNT) throw new Error(`buyer needs ${formatUnits(AMOUNT, 6)} USDC, has ${formatUnits(buyerUsdc, 6)}`)

  if (existingBuyerId) {
    const record = await readBook('get_buyer', [buyerId])
    if (record.wallet.toLowerCase() !== buyerAccount.address.toLowerCase()) {
      throw new Error(`buyer ${buyerId} is bound to ${record.wallet}, not ${buyerAccount.address}`)
    }
    if (record.status !== 'ACTIVE') throw new Error(`buyer ${buyerId} is ${record.status}, not ACTIVE`)
    console.log(`  using existing buyer ${buyerId} (${record.status}, confirmed by its wallet)`)
    if (record.treasury_url !== treasury || record.governance_url !== governance) {
      await write('update_buyer_evidence (buyer wallet)', buyer, buyerAccount, 'update_buyer_evidence', [
        buyerId,
        treasury,
        governance,
      ])
    }
  }

  let invoice
  let underwriteTx = (process.env.DECISION_TX ?? '').trim()
  if (existingInvoiceId) {
    invoice = await readBook('get_invoice', [invoiceId])
    if (invoice.supplier.toLowerCase() !== sellerAccount.address.toLowerCase()) {
      throw new Error(`invoice ${invoiceId} belongs to ${invoice.supplier}, not the seller wallet`)
    }
    if (invoice.buyer_id !== buyerId) throw new Error(`invoice ${invoiceId} belongs to ${invoice.buyer_id}`)
    console.log(`  using existing invoice ${invoiceId} (${invoice.status}, attempts ${invoice.attempts})`)
    if (invoice.status === 'DRAFT' || invoice.status === 'DECLINED') {
      underwriteTx = await write('underwrite (seller wallet)', seller, sellerAccount, 'underwrite', [invoiceId])
      invoice = await readBook('get_invoice', [invoiceId])
    }
    if (!underwriteTx) throw new Error('resuming an approved invoice requires DECISION_TX for its final underwrite')
  } else {
    const config = await readBook('get_config')
    if (BigInt(config.min_invoice) > AMOUNT) {
      await write('set_config min_invoice', owner, ownerAccount, 'set_config', ['min_invoice', AMOUNT])
      floorRaised = true
    }

    if (!existingBuyerId) {
      await write('register_buyer', owner, ownerAccount, 'register_buyer', [
        buyerId,
        'Independent Base Sepolia Buyer',
        treasury,
        governance,
        'base-sepolia',
        buyerAccount.address,
      ])

      await write('confirm_buyer (buyer wallet)', buyer, buyerAccount, 'confirm_buyer', [buyerId])
    }

    await write('create_invoice (seller wallet)', seller, sellerAccount, 'create_invoice', [
      invoiceId,
      buyerId,
      AMOUNT,
      TENOR_DAYS,
      description,
      po,
      delivery,
    ])

    underwriteTx = await write('underwrite (seller wallet)', seller, sellerAccount, 'underwrite', [invoiceId])
    invoice = await readBook('get_invoice', [invoiceId])
  }

  let face
  let advance
  let fundHash = String(invoice.funding_tx ?? '')

  if (resumeRepay) {
    if (invoice.status !== 'FUNDED' && invoice.status !== 'LATE') {
      throw new Error(`REPAY_ONLY needs a funded invoice, got ${invoice.status}`)
    }
    if (!fundHash) throw new Error('REPAY_ONLY needs the invoice funding_tx')
    face = BigInt(invoice.amount)
    advance = BigInt(invoice.advance_amount)
    console.log(`  resuming funded invoice ${invoiceId} (${invoice.status}), funding ${fundHash}`)
  } else {
    console.log('  underwriting', JSON.stringify({
      status: invoice.status,
      grade: invoice.grade,
      advance: invoice.advance_amount,
      discount_bps: invoice.discount_bps,
      flags: invoice.risk_flags,
    }, replacer))
    if (invoice.status !== 'APPROVED') {
      throw new Error(`invoice is ${invoice.status}, expected APPROVED before funding: ${invoice.declined_reason}`)
    }

    if (!invoice.buyer_accepted_at) {
      await write('accept_invoice (buyer wallet)', buyer, buyerAccount, 'accept_invoice', [invoiceId])
      invoice = await readBook('get_invoice', [invoiceId])
    }
    if (invoice.status !== 'APPROVED' || !invoice.buyer_accepted_at) {
      throw new Error(`buyer acceptance did not finalize: ${invoice.status}/accepted=${invoice.buyer_accepted_at}`)
    }
    console.log(`  buyer accepted at ${invoice.buyer_accepted_at} by ${invoice.buyer_accepted_by}`)

    const attestInput = {
      kind: 'FUND',
      invoice_id: invoiceId,
      buyer_id: buyerId,
      supplier: sellerAccount.address,
      genlayer_contract: BOOK,
      decision_tx: underwriteTx,
      pool: POOL,
      chain_id: baseSepolia.id,
    }
    await assertDecisionFinal(owner, underwriteTx, BOOK)
    const receipt = await readFinalReceipt(attestInput, owner)
    const acceptance = assertFinalFunding(receipt, attestInput)
    advance = BigInt(acceptance.advanceAmount)
    face = BigInt(acceptance.faceAmount)
    if (advance <= 0n || face <= advance) throw new Error('invalid settlement receipt')
    if (idle < advance) throw new Error(`pool has ${formatUnits(idle, 6)} idle, advance is ${formatUnits(advance, 6)}`)

    // The buyer signs the exact invoice, not a standing buyer registration.
    // signFunding verifies this signature before the attestor signs.
    const buyerSignature = await buyerAccount.signTypedData({
      domain: DOMAIN,
      types: TYPES,
      primaryType: 'BuyerAcceptance',
      message: acceptance,
    })
    const signed = await signFunding(ownerAccount, receipt, {
      ...attestInput,
      buyer_signature: buyerSignature,
    }, DOMAIN)
    console.log('  attestor verified buyer acceptance and signed funding')

    console.log('\n== fund (owner LP, Base) ==')
    fundHash = await ownerBase.writeContract({
      address: POOL,
      abi: POOL_ABI,
      functionName: 'fund',
      args: [signed.funding, signed.acceptance, signed.buyerSignature, signed.signature],
    })
    const fundReceipt = await waitBase(fundHash, 'fund')
    const paid = transferTo(fundReceipt.logs, POOL, sellerAccount.address)
    console.log(`  supplier received ${formatUnits(paid, 6)} USDC`)
    if (paid < advance) throw new Error('funding transfer is below the advance')

    await write('record_funding (owner relayer)', owner, ownerAccount, 'record_funding', [invoiceId, fundHash])
    invoice = await readBook('get_invoice', [invoiceId])
    if (invoice.status !== 'FUNDED') throw new Error(`invoice did not reach FUNDED: ${invoice.status}`)
  }

  const allowance = await base.readContract({
    address: USDC,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: [buyerAccount.address, POOL],
  })
  if (allowance < face) {
    console.log('\n== approve USDC (buyer wallet, Base) ==')
    const approveHash = await buyerBase.writeContract({
      address: USDC,
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [POOL, face],
    })
    await waitBase(approveHash, 'approve')
  }

  console.log('\n== repay (buyer wallet, Base) ==')
  const repayHash = await buyerBase.writeContract({
    address: POOL,
    abi: POOL_ABI,
    functionName: 'repay',
    args: [keccak256(toHex(invoiceId)), face],
  })
  const repayReceipt = await waitBase(repayHash, 'repay')
  const received = transferTo(repayReceipt.logs, buyerAccount.address, POOL)
  console.log(`  pool received ${formatUnits(received, 6)} USDC from the buyer`)
  if (received < face) throw new Error('buyer transfer is below face value')

  await write('record_repayment (buyer wallet)', buyer, buyerAccount, 'record_repayment', [invoiceId, repayHash])

  const [finalInvoice, stats] = await Promise.all([
    readBook('get_invoice', [invoiceId]),
    readBook('get_stats'),
  ])
  const [totalAssets, totalSupply, finalIdle] = await Promise.all([
    base.readContract({ address: POOL, abi: POOL_ABI, functionName: 'totalAssets' }),
    base.readContract({ address: POOL, abi: POOL_ABI, functionName: 'totalSupply' }),
    base.readContract({ address: POOL, abi: POOL_ABI, functionName: 'idleLiquidity' }),
  ])
  if (finalInvoice.status !== 'REPAID' || finalInvoice.repayment_source !== 'RPC') {
    throw new Error(`repayment was not mirrored: ${finalInvoice.status}/${finalInvoice.repayment_source}`)
  }

  console.log('\n== result ==')
  console.log(JSON.stringify({
    buyer_id: buyerId,
    invoice_id: invoiceId,
    seller: sellerAccount.address,
    buyer: buyerAccount.address,
    face: face.toString(),
    advance: advance.toString(),
    buyer_paid: received.toString(),
    buyer_repayment_source: finalInvoice.repayment_source,
    funding_tx_base: fundHash,
    repayment_tx_base: repayHash,
    pool_total_assets: totalAssets.toString(),
    pool_total_supply: totalSupply.toString(),
    pool_idle: finalIdle.toString(),
    stats,
  }, replacer, 2))
} finally {
  if (floorRaised) {
    try {
      await write('restore min_invoice', owner, ownerAccount, 'set_config', ['min_invoice', 50_000_000n])
    } catch (err) {
      console.error('restore min_invoice failed:', err?.message ?? err)
    }
  }
}
