import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  parseAbi,
  parseUnits,
  formatUnits,
  type Address,
} from 'viem'
import { baseSepolia } from 'viem/chains'

export const POOL = (import.meta.env.VITE_POOL_ADDRESS ?? '').trim() as Address
export const USDC = (import.meta.env.VITE_USDC_ADDRESS ??
  '0x036CbD53842c5426634e7929541eC2318f3dCF7e') as Address
export const RPC = import.meta.env.VITE_BASE_RPC ?? 'https://sepolia.base.org'
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
export const POOL_CONFIGURED = /^0x[0-9a-fA-F]{40}$/.test(POOL) && POOL.toLowerCase() !== ZERO_ADDRESS

const transport = http(RPC)
export const publicClient = createPublicClient({ chain: baseSepolia, transport })

export const poolAbi = parseAbi([
  'function deposit(uint256 amount) returns (uint256)',
  'function withdraw(uint256 shares) returns (uint256)',
  'function totalAssets() view returns (uint256)',
  'function totalBook() view returns (uint256)',
  'function totalFace() view returns (uint256)',
  'function idleLiquidity() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function sharePrice() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
  'function fundingPaused() view returns (bool)',
])

export const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
  'function decimals() view returns (uint8)',
])

export interface PoolSnapshot {
  assets: number
  book: number
  face: number
  idle: number
  supply: number
  sharePrice: number
  paused: boolean
  userShares: number
  userUsdc: number
  allowance: number
}

const ZERO = 0

export async function readPool(account?: string): Promise<PoolSnapshot> {
  if (!POOL_CONFIGURED) {
    return {
      assets: ZERO,
      book: ZERO,
      face: ZERO,
      idle: ZERO,
      supply: ZERO,
      sharePrice: 1,
      paused: false,
      userShares: ZERO,
      userUsdc: ZERO,
      allowance: ZERO,
    }
  }
  const owner = (
    account && /^0x[0-9a-fA-F]{40}$/.test(account) ? account : '0x0000000000000000000000000000000000000000'
  ) as Address
  const [assets, book, face, idle, supply, price, paused, shares, usdc, allowance] =
    await Promise.all([
      publicClient.readContract({ address: POOL, abi: poolAbi, functionName: 'totalAssets' }),
      publicClient.readContract({ address: POOL, abi: poolAbi, functionName: 'totalBook' }),
      publicClient.readContract({ address: POOL, abi: poolAbi, functionName: 'totalFace' }),
      publicClient.readContract({ address: POOL, abi: poolAbi, functionName: 'idleLiquidity' }),
      publicClient.readContract({ address: POOL, abi: poolAbi, functionName: 'totalSupply' }),
      publicClient.readContract({ address: POOL, abi: poolAbi, functionName: 'sharePrice' }),
      publicClient.readContract({ address: POOL, abi: poolAbi, functionName: 'fundingPaused' }),
      publicClient.readContract({ address: POOL, abi: poolAbi, functionName: 'balanceOf', args: [owner] }),
      publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
      publicClient.readContract({
        address: USDC,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [owner, POOL],
      }),
    ])

  const toNumber = (value: bigint) => Number(formatUnits(value, 6))
  return {
    assets: toNumber(assets),
    book: toNumber(book),
    face: toNumber(face),
    idle: toNumber(idle),
    supply: toNumber(supply),
    sharePrice: Number(price) / 1e18,
    paused,
    userShares: toNumber(shares),
    userUsdc: toNumber(usdc),
    allowance: toNumber(allowance),
  }
}

function wallet(account: string) {
  if (!window.ethereum) throw new Error('No injected wallet found.')
  return createWalletClient({
    account: account as Address,
    chain: baseSepolia,
    transport: custom(window.ethereum),
  })
}

export async function deposit(account: string, amountUsdc: string, onStage?: (s: string) => void) {
  const amount = parseUnits(amountUsdc, 6)
  const client = wallet(account)
  if (amount <= 0n) throw new Error('Enter an amount above zero.')

  const allowance = await publicClient.readContract({
    address: USDC,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [account as Address, POOL],
  })

  if (allowance < amount) {
    onStage?.('Approving USDC')
    const approval = await client.writeContract({
      address: USDC,
      abi: erc20Abi,
      functionName: 'approve',
      args: [POOL, amount],
    })
    await publicClient.waitForTransactionReceipt({ hash: approval })
  }

  onStage?.('Depositing')
  const hash = await client.writeContract({
    address: POOL,
    abi: poolAbi,
    functionName: 'deposit',
    args: [amount],
  })
  await publicClient.waitForTransactionReceipt({ hash })
  onStage?.('Done')
  return hash
}

export async function withdraw(account: string, sharesUsdc: string, onStage?: (s: string) => void) {
  const shares = parseUnits(sharesUsdc, 6)
  const client = wallet(account)
  onStage?.('Withdrawing')
  const hash = await client.writeContract({
    address: POOL,
    abi: poolAbi,
    functionName: 'withdraw',
    args: [shares],
  })
  await publicClient.waitForTransactionReceipt({ hash })
  onStage?.('Done')
  return hash
}

export const explorer = (hash: string) => `https://sepolia.basescan.org/tx/${hash}`
