import { createClient } from 'genlayer-js'
import { localnet, studionet, testnetAsimov, testnetBradbury } from 'genlayer-js/chains'
import { TransactionHashVariant } from 'genlayer-js/types'
import type { Address } from 'viem'
import type { Book, Buyer, Config, Invoice, Receipt, Stats } from './types'
export { shortAddr } from './format'

type Eip1193 = {
  request: (args: { method: string; params?: unknown[] | object }) => Promise<unknown>
}

const NETWORKS = {
  localnet,
  studionet,
  'testnet-bradbury': testnetBradbury,
  'testnet-asimov': testnetAsimov,
} as const

export type NetworkKey = keyof typeof NETWORKS

export const NETWORK_NAME = (import.meta.env.VITE_NETWORK ?? 'studionet') as NetworkKey
export const CHAIN = NETWORKS[NETWORK_NAME] ?? studionet
export const CONTRACT = (import.meta.env.VITE_CONTRACT_ADDRESS ?? '').trim()
export const IS_CONFIGURED = /^0x[0-9a-fA-F]{40}$/.test(CONTRACT)
export const EXPLORER = 'https://explorer-studio.genlayer.com'

const readClient = createClient({ chain: CHAIN })

export function walletClient(account: string, provider: Eip1193) {
  return createClient({
    chain: CHAIN,
    account: account as Address,
    provider: provider as never,
  })
}

// Studio's public RPC allows a small number of non-eth_* calls per minute.
const MAX_READS = 2
let activeReads = 0
const waiters: Array<() => void> = []

async function withReadSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeReads >= MAX_READS) {
    await new Promise<void>((resolve) => waiters.push(resolve))
  }
  activeReads += 1
  try {
    return await task()
  } finally {
    activeReads -= 1
    waiters.shift()?.()
  }
}

export async function read<T>(functionName: string, args: unknown[] = []): Promise<T> {
  if (!IS_CONFIGURED) throw new Error('Contract address is not configured.')
  return withReadSlot(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return (await readClient.readContract({
          address: CONTRACT as Address,
          functionName,
          args: args as never[],
          // Never display or sign against a non-final state root. A pending
          // write can otherwise look successful while validators still disagree.
          transactionHashVariant: TransactionHashVariant.LATEST_FINAL,
        })) as T
      } catch (err) {
        const message = String((err as Error)?.message ?? err)
        const transient = /Failed to fetch|rate limit|429|timed out|unknown RPC|socket/i.test(message)
        if (attempt >= 3 || !transient) {
          if (transient) throw new Error('Studionet is throttling reads. Wait a moment, then retry.')
          throw err
        }
        await new Promise((resolve) => setTimeout(resolve, 1_600 * (attempt + 1)))
      }
    }
  })
}

export async function loadBook(): Promise<Book> {
  const [config, stats, buyers, invoices] = await Promise.all([
    read<Config>('get_config'),
    read<Stats>('get_stats'),
    read<Buyer[]>('get_buyers', [100, 0]),
    read<Invoice[]>('get_invoices', ['ALL', 100, 0]),
  ])
  return { config, stats, buyers, invoices }
}

export const previewQuote = (grade: string, tenorDays: number) =>
  read<{ grade: string; tenor_days: number; discount_bps: number; advance_bps: number; limit: number }>(
    'preview_quote',
    [grade, tenorDays],
  )

export const settlementReceipt = (invoiceId: string) =>
  read<Receipt>('settlement_receipt', [invoiceId])

export async function connectWallet(): Promise<string> {
  if (!window.ethereum) {
    throw new Error('No injected wallet found. Install MetaMask or Rabby to sign transactions.')
  }
  const accounts = (await window.ethereum.request({ method: 'eth_requestAccounts' })) as string[]
  if (!accounts?.length) throw new Error('The wallet returned no account.')
  await ensureChain()
  return accounts[0]
}

export async function silentAccount(): Promise<string> {
  if (!window.ethereum) return ''
  try {
    const accounts = (await window.ethereum.request({ method: 'eth_accounts' })) as string[]
    return accounts?.[0] ?? ''
  } catch {
    return ''
  }
}

async function ensureChain() {
  if (!window.ethereum) return
  const hexId = `0x${CHAIN.id.toString(16)}`
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexId }],
    })
  } catch (err) {
    const code = (err as { code?: number })?.code
    if (code !== 4902) return
    try {
      await window.ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexId,
            chainName: CHAIN.name,
            nativeCurrency: CHAIN.nativeCurrency,
            rpcUrls: CHAIN.rpcUrls.default.http,
            blockExplorerUrls: CHAIN.blockExplorers?.default?.url
              ? [CHAIN.blockExplorers.default.url]
              : [],
          },
        ],
      })
    } catch {
      // StudioNet is gasless; the wallet may refuse to add it.
    }
  }
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type RawTx = {
  status?: number
  statusName?: string
  consensus_data?: {
    leader_receipt?: Array<{ execution_result?: string; error?: string | null; result?: string }>
  }
}

const TERMINAL = new Set([
  'FINALIZED',
  'UNDETERMINED',
  'CANCELED',
  'VALIDATORS_TIMEOUT',
  'LEADER_TIMEOUT',
])

export type Stage = 'SIGNING' | 'SUBMITTED' | 'CONSENSUS' | 'FINALIZED' | 'FAILED'

export interface SendResult {
  hash: string
  status: string
  execution: string
  error?: string
  ok: boolean
}

export async function send(
  functionName: string,
  args: unknown[] = [],
  onStage?: (stage: Stage, detail?: string) => void,
): Promise<SendResult> {
  if (!window.ethereum) throw new Error('No injected wallet found.')
  const account = await connectWallet()
  const client = walletClient(account, window.ethereum)

  onStage?.('SIGNING')
  let fees: { distribution?: unknown; messageAllocations?: unknown; feeValue?: bigint } | undefined
  const estimateClient = createClient({ chain: CHAIN, account: account as Address })
  try {
    fees = await estimateClient.estimateTransactionFeesForWrite({
      address: CONTRACT as Address,
      functionName,
      args: args as never[],
      value: 0n,
    })
  } catch {
    // Localnet does not charge the Studio fee envelope. On every hosted chain
    // the fee is mandatory, so fall back to the documented generic envelope
    // rather than broadcasting without fees.
    if (CHAIN.id !== localnet.id) {
      try {
        fees = await estimateClient.estimateTransactionFees({})
      } catch (fallbackErr) {
        const detail = String((fallbackErr as Error)?.message ?? fallbackErr).split('\n')[0].slice(0, 180)
        throw new Error(`Fee estimation failed for ${functionName}; nothing was sent. ${detail}`)
      }
    }
  }

  if (CHAIN.id !== localnet.id && !fees) {
    throw new Error(`Fee estimation returned no envelope for ${functionName}; nothing was sent.`)
  }

  const hash = (await client.writeContract({
    address: CONTRACT as Address,
    functionName,
    args: args as never[],
    value: 0n,
    ...(fees ? { fees: fees as never } : {}),
  })) as string
  onStage?.('SUBMITTED', hash)

  let tx: RawTx | null = null
  let status = 'PENDING'
  for (let attempt = 0; attempt < 90; attempt++) {
    await sleep(3_000)
    try {
      tx = (await client.getTransaction({ hash: hash as never })) as unknown as RawTx
    } catch {
      continue
    }
    status = tx?.statusName ?? String(tx?.status ?? 'PENDING')
    onStage?.('CONSENSUS', status)
    if (TERMINAL.has(status)) break
  }

  const leader = tx?.consensus_data?.leader_receipt?.[0]
  const execution = leader?.execution_result ?? 'UNKNOWN'
  const error = (leader?.error ?? '').trim()
  return {
    hash,
    status,
    execution,
    error: error.length > 0 ? error.slice(0, 400) : undefined,
    // An accepted transaction is not a successful one: require finality and a
    // successful execution before the UI reports that a write landed.
    ok: status === 'FINALIZED' && execution === 'SUCCESS',
  }
}

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`