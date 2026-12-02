import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
const client = createClient({ chain: studionet })
const address = process.argv[2] ?? (process.env.WESEL_CONTRACT ?? '')
if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
  console.error('usage: WESEL_CONTRACT=0x... node scripts/probe.mjs [address]')
  process.exit(2)
}
const config = await client.readContract({ address, functionName: 'get_config', args: [] })
const stats = await client.readContract({ address, functionName: 'get_stats', args: [] })
const buyers = await client.readContract({ address, functionName: 'get_buyers', args: [100, 0] })
const invoices = await client.readContract({ address, functionName: 'get_invoices', args: ['ALL', 100, 0] })
console.log(JSON.stringify({ config, stats, buyers, invoices }, null, 2))