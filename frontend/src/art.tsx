import { useId } from 'react'

type Pt = { x: number; y: number }

function spiro(R: number, r: number, d: number, turns: number, steps = 2400): Pt[] {
  const pts: Pt[] = []
  const span = Math.PI * 2 * turns
  for (let i = 0; i <= steps; i += 1) {
    const t = (span * i) / steps
    const k = (R - r) / r
    pts.push({
      x: (R - r) * Math.cos(t) + d * Math.cos(k * t),
      y: (R - r) * Math.sin(t) - d * Math.sin(k * t),
    })
  }
  return pts
}

function pathFrom(points: Pt[]) {
  return points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join(' ')
}

export function Guilloche({
  size = 520,
  seed = 1,
  className = '',
  tone = 'brass',
}: {
  size?: number
  seed?: number
  className?: string
  tone?: 'brass' | 'ink' | 'light'
}) {
  const id = useId().replace(/:/g, '')
  const curves = [
    { R: 88, r: 9 + (seed % 3), d: 12, turns: 13 },
    { R: 80, r: 13, d: 15, turns: 9 },
    { R: 93, r: 11 + (seed % 2), d: 8, turns: 17 },
  ]
  const stroke = tone === 'ink' ? 'rgba(20,28,40,.20)' : tone === 'light' ? 'rgba(236,227,207,.26)' : 'rgba(150,110,52,.30)'
  return (
    <svg
      className={`guilloche ${className}`}
      viewBox="-100 -100 200 200"
      width={size}
      height={size}
      role="presentation"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={`g${id}`} cx="50%" cy="50%" r="52%">
          <stop offset="70%" stopColor="transparent" />
          <stop offset="100%" stopColor="rgba(20,28,40,.16)" />
        </radialGradient>
      </defs>
      <g fill="none" stroke={stroke} strokeWidth="0.4">
        {curves.map((c, i) => (
          <path key={i} d={pathFrom(spiro(c.R, c.r, c.d, c.turns))} />
        ))}
        <circle cx="0" cy="0" r="95" strokeWidth="0.9" />
        <circle cx="0" cy="0" r="90" strokeWidth="0.35" strokeDasharray="0.6 3" />
      </g>
      <ellipse cx="0" cy="0" rx="96" ry="96" fill={`url(#g${id})`} opacity="0.5" />
    </svg>
  )
}

export function Seal({ size = 44, className = '' }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <path id={`p${id}`} d="M 50,50 m -35,0 a 35,35 0 1,1 70,0 a 35,35 0 1,1 -70,0" />
      </defs>
      <circle cx="50" cy="50" r="47" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="50" cy="50" r="40" fill="none" stroke="currentColor" strokeWidth="0.8" />
      <text fontSize="8.2" letterSpacing="2.1" fill="currentColor" fontFamily="var(--font-mono)">
        <textPath href={`#p${id}`} startOffset="2%">WESEL · BILL OF EXCHANGE · WESEL · </textPath>
      </text>
      <text x="50" y="58" textAnchor="middle" fontFamily="var(--font-display)" fontSize="34" fill="currentColor">W</text>
      <path d="M50 68 L50 72 M44 70 L56 70" stroke="currentColor" strokeWidth="1" />
    </svg>
  )
}

export function Rule({ label }: { label?: string }) {
  return (
    <div className="rule" aria-hidden="true">
      <span />
      {label ? <em>{label}</em> : null}
      <span />
    </div>
  )
}

export function Arrow({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" className="arrow">
      <path d="M2 8h11M9 3.5 13.5 8 9 12.5" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  )
}