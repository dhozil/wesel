import type { ReactNode } from 'react'
import type { Grade } from './types'
import { gradeLabel } from './format'

export function Chip({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'quiet'
}) {
  return <span className={`chip chip--${tone}`}>{children}</span>
}

export function Stat({
  label,
  value,
  hint,
  accent,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  accent?: boolean
}) {
  return (
    <div className={`stat${accent ? ' stat--accent' : ''}`}>
      <span className="stat__label">{label}</span>
      <span className="stat__value">{value}</span>
      {hint ? <span className="stat__hint">{hint}</span> : null}
    </div>
  )
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  )
}

export function GradeBadge({ grade, size = 'md' }: { grade: Grade | ''; size?: 'sm' | 'md' }) {
  const tone = grade === 'A' ? 'a' : grade === 'B' ? 'b' : grade === 'C' ? 'c' : 'd'
  return (
    <span className={`grade grade--${tone} grade--${size}`} title={gradeLabel(grade)}>
      {grade || '–'}
    </span>
  )
}

export function Meter({ used, total }: { used: number; total: number }) {
  const ratio = total > 0 ? Math.min(1, used / total) : 0
  const tone = ratio > 0.85 ? 'bad' : ratio > 0.6 ? 'warn' : 'good'
  return (
    <div className="meter" role="progressbar" aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
      <span className={`meter__fill meter__fill--${tone}`} style={{ width: `${ratio * 100}%` }} />
    </div>
  )
}

export function Modal({
  open,
  title,
  eyebrow,
  onClose,
  children,
  wide,
}: {
  open: boolean
  title: string
  eyebrow?: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  if (!open) return null
  return (
    <div className="overlay" onClick={onClose} role="presentation">
      <div
        className={`modal${wide ? ' modal--wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modal__head">
          <div>
            {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
            <h2 className="modal__title">{title}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>
        <div className="modal__body">{children}</div>
      </div>
    </div>
  )
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />
}

export function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty">
      <p className="empty__title">{title}</p>
      <p className="empty__body">{body}</p>
    </div>
  )
}
