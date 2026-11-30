import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Grade, Status } from './types'
import { statusLabel } from './format'

export function Reveal({
  children,
  delay = 0,
  className = '',
  as: Tag = 'div',
}: {
  children: ReactNode
  delay?: number
  className?: string
  as?: 'div' | 'section' | 'li' | 'article' | 'header'
}) {
  const ref = useRef<HTMLElement | null>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (!('IntersectionObserver' in window)) {
      setSeen(true)
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true)
          io.disconnect()
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.06 },
    )
    io.observe(node)
    return () => io.disconnect()
  }, [])
  return (
    <Tag
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ref={ref as any}
      className={`reveal ${seen ? 'is-in' : ''} ${className}`}
      style={{ ['--d' as string]: `${delay}ms` }}
    >
      {children}
    </Tag>
  )
}

export function GradeBadge({ grade }: { grade: Grade | '' }) {
  if (!grade) return <span className="badge badge--ghost">—</span>
  const tone = grade === 'A' ? 'a' : grade === 'B' ? 'b' : grade === 'C' ? 'c' : 'd'
  return <span className={`badge badge--${tone}`}>Grade {grade}</span>
}

export function StatusBadge({ status }: { status: Status }) {
  const tone = status === 'REPAID' ? 'a' : status === 'FUNDED' ? 'ink' : status === 'DECLINED' || status === 'DEFAULTED' || status === 'LATE' ? 'd' : 'ghost'
  return <span className={`badge badge--${tone}`}>{statusLabel(status)}</span>
}

export function LiveDot({ state }: { state: 'live' | 'offline' | 'idle' }) {
  const cls = state === 'live' ? 'dot dot--live' : state === 'offline' ? 'dot dot--dead' : 'dot'
  return <i className={cls} aria-hidden="true" />
}

export function Dash({ children }: { children?: ReactNode }) {
  return <span className="muted">{children ?? '—'}</span>
}