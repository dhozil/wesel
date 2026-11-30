import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
const client = createClient({ chain: studionet })
const address = process.argv[2] ?? '0x0a911F5D9D25909eB3DB1320e4871D8079c2a9BB'
const config = await client.readContract({ address, functionName: 'get_config', args: [] })
const stats = await client.readContract({ address, functionName: 'get_stats', args: [] })
const buyers = await client.readContract({ address, functionName: 'get_buyers', args: [100, 0] })
const invoices = await client.readContract({ address, functionName: 'get_invoices', args: ['ALL', 100, 0] })
console.log(JSON.stringify({ config, stats, buyers, invoices }, null, 2))