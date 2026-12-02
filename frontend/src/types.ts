export type Grade = 'A' | 'B' | 'C' | 'D'
export type Status = 'DRAFT' | 'APPROVED' | 'DECLINED' | 'FUNDED' | 'LATE' | 'REPAID' | 'DEFAULTED'

export interface Buyer {
  buyer_id: string
  name: string
  treasury_url: string
  governance_url: string
  chain: string
  wallet: string
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED'
  verified: boolean
  grade: Grade
  grade_source: string
  limit: number
  outstanding: number
  available: number
  invoices: number
  repaid: number
  late: number
  defaults: number
  lifetime_advanced: number
  lifetime_repaid: number
  registered_at: number
  confirmed_at: number
  last_underwrite_at: number
  note: string
}

export interface Invoice {
  invoice_id: string
  supplier: string
  buyer_id: string
  amount: number
  tenor_days: number
  description: string
  po_url: string
  delivery_url: string
  status: Status
  created_at: number
  due_at: number
  grade: Grade | ''
  advance_bps: number
  discount_bps: number
  advance_amount: number
  discount_amount: number
  risk_flags: string
  rationale: string
  evidence_hash: string
  evidence_urls: string
  wallet_listed: boolean
  confidence: number
  attempts: number
  resubmissions: number
  underwritten_at: number
  declined_reason: string
  funded_at: number
  funding_tx: string
  buyer_accepted_at: number
  buyer_accepted_by: string
  acceptance_hash: string
  repaid_amount: number
  repayment_tx: string
  repayment_source: string
  buyer_paid: boolean
  settled_at: number
  default_outcome: string
  default_reason: string
  last_default_check_at: number
  written_off_at: number
  write_off_amount: number
}

export interface Stats {
  buyers_registered: number
  buyers_confirmed: number
  invoices_created: number
  underwriting_attempts: number
  underwritten: number
  approved: number
  declined: number
  funded: number
  repaid: number
  repaid_manual: number
  buyer_acceptances: number
  defaulted: number
  kept_open: number
  advance_volume: number
  write_off_volume: number
}

export interface Config {
  owner: string
  pool: string
  base_rpc: string
  usdc: string
  relayer: string
  paused: boolean
  min_invoice: number
  max_invoice: number
  max_tenor_days: number
  min_tenor_days: number
  max_discount_bps: number
  grace_days: number
  max_late_days: number
  max_supplier_open: number
  grade_limits: Record<Grade, number>
  base_discount_bps: Record<Grade, number>
}

export interface PoolLike {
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

export interface Receipt {
  schema: string
  kind: 'FUND' | 'LOSS'
  invoice_id: string
  supplier: string
  buyer_id: string
  face_amount: number
  advance_amount: number
  discount_bps: number
  tenor_days: number
  due_at: number
  loss_amount: number
  nonce: number
  evidence_flags: string
  status: Status
  buyer_wallet: string
  buyer_accepted_at: number
  buyer_accepted_by: string
  acceptance_hash: string
  accepted: boolean
}

export interface Book {
  config: Config
  stats: Stats
  buyers: Buyer[]
  invoices: Invoice[]
}