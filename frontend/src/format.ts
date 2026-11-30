import type { Grade, Status } from './types'

export const USDC_DECIMALS = 6

export function usdc(value: number | string | undefined | null, opts: { compact?: boolean; digits?: number } = {}) {
  const raw = Number(value ?? 0) / 10 ** USDC_DECIMALS
  if (!Number.isFinite(raw)) return '—'
  if (opts.compact && Math.abs(raw) >= 1000) {
    return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(raw)
  }
  const digits = opts.digits ?? (raw > 0 && raw < 1000 ? 2 : 0)
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: raw < 1 ? 4 : digits,
  }).format(raw)
}

export function pct(bps: number | undefined, digits = 2) {
  return `${((bps ?? 0) / 100).toFixed(digits)}%`
}

export function shortAddr(value?: string) {
  if (!value) return '—'
  return `${value.slice(0, 6)}…${value.slice(-4)}`
}

export function dateFrom(unix?: number) {
  if (!unix) return '—'
  return new Date(unix * 1000).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export function daysBetween(fromUnix: number, toUnix: number) {
  return Math.max(0, Math.round((toUnix - fromUnix) / 86_400))
}

export function daysLeft(unix?: number) {
  if (!unix) return null
  return Math.ceil((unix * 1000 - Date.now()) / 86_400_000)
}

export function gradeLabel(grade: Grade | '' | undefined) {
  return grade ? `Grade ${grade}` : 'Ungraded'
}

export function statusLabel(status: Status) {
  const map: Record<Status, string> = {
    DRAFT: 'Awaiting review',
    APPROVED: 'Approved',
    DECLINED: 'Declined',
    FUNDED: 'Funded',
    LATE: 'Past due',
    REPAID: 'Settled',
    DEFAULTED: 'Written off',
  }
  return map[status] ?? status
}

export function serial(n: number | string, width = 4) {
  return String(n).padStart(width, '0')
}

export function download(name: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}