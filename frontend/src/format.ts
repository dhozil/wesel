import type { Grade, Status } from './types'

export const USDC_DECIMALS = 6

export function usdc(value: number | string | undefined | null, opts: { compact?: boolean } = {}) {
  const raw = Number(value ?? 0) / 10 ** USDC_DECIMALS
  if (!Number.isFinite(raw)) return '—'
  if (opts.compact && Math.abs(raw) >= 1000) {
    return new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(raw)
  }
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: raw > 0 && raw < 1000 ? 2 : 0,
    maximumFractionDigits: raw < 1 ? 4 : 2,
  }).format(raw)
}

export function pct(bps: number | undefined) {
  return `${((bps ?? 0) / 100).toFixed(2)}%`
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

export function download(name: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  URL.revokeObjectURL(url)
}
