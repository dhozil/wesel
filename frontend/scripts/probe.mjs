import { createClient } from 'genlayer-js'
import { studionet } from 'genlayer-js/chains'
const client = createClient({ chain: studionet })
const address = process.argv[2] ?? '0x249eB0Eb4231321b614a35ED797a44dd4eF72001'
const config = await client.readContract({ address, functionName: 'get_config', args: [] })
const stats = await client.readContract({ address, functionName: 'get_stats', args: [] })
const buyers = await client.readContract({ address, functionName: 'get_buyers', args: [100, 0] })
const invoices = await client.readContract({ address, functionName: 'get_invoices', args: ['ALL', 100, 0] })
console.log(JSON.stringify({ config, stats, buyers, invoices }, null, 2))