import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { readFileSync } from 'node:fs'

const key = (process.env.GENLAYER_KEY ?? '').trim()
if (!key) throw new Error('GENLAYER_KEY is not set')
const account = privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`)
const client = createClient({ chain: studionet, account })

const code = readFileSync(new URL('../contracts/wesel.py', import.meta.url), 'utf8')
const [pool, rpc, usdc] = process.argv.slice(2)
if (!pool || !rpc || !usdc) throw new Error('usage: node deploy-genlayer.mjs <pool> <base_rpc> <usdc>')

// Studio's embedded consensus validates every fee field and now requires a
// nonzero deposit. Build the envelope from the live policy instead of
// hand-rolling a distribution that no longer matches the chain.
const estimate = await client.estimateTransactionFees({})
const fees = {
  distribution: estimate.distribution,
  messageAllocations: estimate.messageAllocations,
  feeValue: estimate.feeValue,
}
console.log('deployer', account.address)
const hash = await client.deployContract({ code, args: [pool, rpc, usdc], fees })
console.log('tx', hash)

const receipt = await client.waitForTransactionReceipt({
  hash,
  retries: 80,
  interval: 5000,
  waitUntil: 'finalized',
  fullTransaction: true,
})
const address = receipt?.data?.contract_address ?? receipt?.txDataDecoded?.contractAddress
console.log('status', receipt?.statusName ?? receipt?.status)
console.log('execution', receipt?.txExecutionResultName ?? receipt?.txExecutionResult)
console.log('contract_address', address)
if (!address) console.log(JSON.stringify(receipt, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2).slice(0, 4000))
if (String(receipt?.statusName ?? receipt?.status) !== 'FINALIZED') throw new Error('deployment did not finalize')
if (!address) throw new Error('deployment returned no contract address')