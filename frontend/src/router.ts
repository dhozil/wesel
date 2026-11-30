import { useEffect, useState } from 'react'

const clean = () => window.location.hash.replace(/^#/, '') || '/'

export function useRoute() {
  const [route, setRoute] = useState(clean)
  useEffect(() => {
    const onChange = () => setRoute(clean())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

export function navigate(to: string, opts: { keepScroll?: boolean } = {}) {
  if (clean() === to) return
  window.location.hash = to
  if (!opts.keepScroll) window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
}

export function href(to: string) {
  return `#${to}`
}