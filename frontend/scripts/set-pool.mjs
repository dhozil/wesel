import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
import { privateKeyToAccount } from 'viem/accounts'

const key = (process.env.GENLAYER_KEY ?? '').trim()
if (!key) throw new Error('GENLAYER_KEY is not set')
const account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`)
const client = createClient({ chain: studionet, account })

const [book, pool, rpc, usdc] = process.argv.slice(2)
if (!book || !pool || !rpc || !usdc) throw new Error('usage: node set-pool.mjs <book> <pool> <base_rpc> <usdc>')

const estimate = await client.estimateTransactionFees({})
const fees = {
  distribution: estimate.distribution,
  messageAllocations: estimate.messageAllocations,
  feeValue: estimate.feeValue,
}
console.log('owner', account.address)
console.log('book', book)
const hash = await client.writeContract({ address: book, functionName: 'set_pool', args: [pool, rpc, usdc], fees })
console.log('tx', hash)
const receipt = await client.waitForTransactionReceipt({ hash, retries: 80, interval: 5000, waitUntil: 'decided' })
console.log('status', receipt?.statusName ?? receipt?.status)