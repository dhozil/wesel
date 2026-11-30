import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Guilloche } from './art'

/** Fixed nocturne layers behind the whole app. Pointer moves only steer the
 *  ambient light; the 3D coin keeps its own stricter pointer rule. */
export function Atmosphere() {
  const host = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const root = document.documentElement
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let frame = 0
    const onMove = (event: PointerEvent) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        root.style.setProperty('--mx', (event.clientX / window.innerWidth).toFixed(3))
        root.style.setProperty('--my', (event.clientY / window.innerHeight).toFixed(3))
      })
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
    }
  }, [])

  const layers = (
    <div className="atmosphere" ref={host} aria-hidden="true">
      <div className="atmosphere__aurora atmosphere__aurora--blue" />
      <div className="atmosphere__aurora atmosphere__aurora--brass" />
      <div className="atmosphere__grid" />
      <div className="atmosphere__halo" />
      <div className="atmosphere__guilloche">
        <Guilloche size={1400} seed={11} tone="light" />
      </div>
      <div className="atmosphere__beam" />
      <div className="atmosphere__vignette" />
      <div className="atmosphere__grain" />
    </div>
  )
  return createPortal(layers, document.body)
}