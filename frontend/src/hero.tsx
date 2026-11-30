import { useEffect, useRef } from 'react'
import * as THREE from 'three'

const PAPER = '#e9dec7'
const INK = '#14202f'
const BRASS = '#b08643'
const USDC_BLUE = '#2f6cb4'

function faceTexture(): THREE.CanvasTexture {
  const size = 1024
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const c = size / 2

  const grad = ctx.createRadialGradient(c, c * 0.8, 40, c, c, c)
  grad.addColorStop(0, '#3f82cd')
  grad.addColorStop(0.45, USDC_BLUE)
  grad.addColorStop(1, '#12304f')
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(c, c, c, 0, Math.PI * 2)
  ctx.fill()

  // engraved security rings
  ctx.strokeStyle = 'rgba(233,242,255,0.22)'
  ctx.lineWidth = 1.2
  for (let i = 0; i < 7; i += 1) {
    ctx.beginPath()
    ctx.arc(c, c, 210 + i * 22, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.strokeStyle = 'rgba(233,242,255,0.16)'
  for (let i = 0; i < 96; i += 1) {
    const a = (i / 96) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(c + Math.cos(a) * 366, c + Math.sin(a) * 366)
    ctx.lineTo(c + Math.cos(a) * 388, c + Math.sin(a) * 388)
    ctx.stroke()
  }

  // guilloche rosette behind the mark
  ctx.save()
  ctx.translate(c, c)
  ctx.strokeStyle = 'rgba(230,240,255,0.13)'
  ctx.lineWidth = 0.9
  for (let layer = 0; layer < 3; layer += 1) {
    const R = 268 - layer * 14
    const r = 9 + layer * 4
    const d = 92 - layer * 12
    ctx.beginPath()
    for (let i = 0; i <= 900; i += 1) {
      const t = (Math.PI * 2 * 7 * i) / 900
      const k = (R - r) / r
      const x = (R - r) * Math.cos(t) + d * Math.cos(k * t)
      const y = (R - r) * Math.sin(t) - d * Math.sin(k * t)
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  ctx.restore()

  // rim legends
  const ringText = (text: string, radius: number, start: number, end: number, font: string) => {
    ctx.save()
    ctx.translate(c, c)
    ctx.fillStyle = 'rgba(235,244,255,0.9)'
    ctx.font = font
    ctx.textAlign = 'center'
    const chars = text.split('')
    const step = (end - start) / Math.max(1, chars.length - 1)
    chars.forEach((ch, i) => {
      const a = start + step * i
      ctx.save()
      ctx.rotate(a)
      ctx.translate(0, -radius)
      ctx.fillText(ch, 0, 0)
      ctx.restore()
    })
    ctx.restore()
  }
  ringText('WESEL  ·  BILL OF EXCHANGE  ·  GENLAYER CONSENSUS  ·', 418, Math.PI * 1.17, Math.PI * 1.83, '600 22px Georgia, serif')
  ringText('ONE HUNDRED USDC  ·  STUDIONET  ·', 418, Math.PI * 0.17, Math.PI * 0.83, '600 22px Georgia, serif')

  // centre mark
  ctx.fillStyle = '#f2f6fb'
  ctx.textAlign = 'center'
  ctx.font = '600 330px Georgia, serif'
  ctx.fillText('$', c, c + 112)
  ctx.font = '600 44px Georgia, serif'
  ctx.fillStyle = 'rgba(240,246,253,0.95)'
  ctx.fillText('USDC', c, c + 190)
  ctx.font = '500 19px monospace'
  ctx.fillStyle = 'rgba(219,233,248,0.7)'
  ctx.fillText('WESEL · No. 0001 · 1.00', c, c + 228)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

function backTexture(): THREE.CanvasTexture {
  const size = 1024
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const c = size / 2
  ctx.fillStyle = '#d9c8a5'
  ctx.fillRect(0, 0, size, size)
  ctx.strokeStyle = 'rgba(20,32,47,0.35)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(c, c, 470, 0, Math.PI * 2)
  ctx.stroke()
  ctx.save()
  ctx.translate(c, c)
  ctx.strokeStyle = 'rgba(20,32,47,0.35)'
  ctx.lineWidth = 1
  for (let layer = 0; layer < 4; layer += 1) {
    const R = 360 - layer * 34
    const r = 8 + layer * 3
    const d = 110 - layer * 18
    ctx.beginPath()
    for (let i = 0; i <= 720; i += 1) {
      const t = (Math.PI * 2 * 6 * i) / 720
      const k = (R - r) / r
      const x = (R - r) * Math.cos(t) + d * Math.cos(k * t)
      const y = (R - r) * Math.sin(t) - d * Math.sin(k * t)
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  ctx.restore()
  ctx.fillStyle = 'rgba(20,32,47,0.82)'
  ctx.textAlign = 'center'
  ctx.font = '600 60px Georgia, serif'
  ctx.fillText('WESEL', c, c - 34)
  ctx.font = '500 22px monospace'
  ctx.fillText('BILL OF EXCHANGE', c, c + 8)
  ctx.font = '500 18px monospace'
  ctx.fillStyle = 'rgba(20,32,47,0.6)'
  ctx.fillText('PAYABLE IN USDC · BASE', c, c + 46)
  ctx.strokeStyle = 'rgba(139,42,36,0.7)'
  ctx.lineWidth = 4
  ctx.strokeRect(c - 150, c + 80, 300, 74)
  ctx.fillStyle = 'rgba(139,42,36,0.8)'
  ctx.font = '600 30px monospace'
  ctx.fillText('UNDERWRITTEN', c, c + 127)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

function rimTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#c3a166'
  ctx.fillRect(0, 0, 2048, 128)
  const grad = ctx.createLinearGradient(0, 0, 0, 128)
  grad.addColorStop(0, 'rgba(255,246,224,0.55)')
  grad.addColorStop(0.5, 'rgba(120,90,44,0.15)')
  grad.addColorStop(1, 'rgba(70,50,24,0.45)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 2048, 128)
  ctx.strokeStyle = 'rgba(70,50,24,0.35)'
  ctx.lineWidth = 2
  for (let i = 0; i < 256; i += 1) {
    const x = (i / 256) * 2048
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, 128)
    ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.repeat.set(2, 1)
  return tex
}

function billTexture(label: string, amount: string, stamp: string): THREE.CanvasTexture {
  const w = 640
  const h = 420
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = 'rgba(20,32,47,0.5)'
  ctx.lineWidth = 3
  ctx.strokeRect(14, 14, w - 28, h - 28)
  ctx.strokeStyle = 'rgba(20,32,47,0.22)'
  ctx.lineWidth = 1
  ctx.strokeRect(22, 22, w - 44, h - 44)
  ctx.fillStyle = INK
  ctx.font = '600 40px Georgia, serif'
  ctx.fillText('INVOICE', 46, 74)
  ctx.font = '500 15px monospace'
  ctx.fillStyle = 'rgba(20,32,47,0.65)'
  ctx.fillText(label, 46, 100)
  ctx.fillStyle = 'rgba(20,32,47,0.15)'
  ctx.fillRect(46, 128, w - 92, 1)
  for (let i = 0; i < 4; i += 1) {
    ctx.fillStyle = 'rgba(20,32,47,0.22)'
    ctx.fillRect(46, 154 + i * 22, (w - 92) * (0.86 - i * 0.12), 2)
  }
  ctx.fillStyle = INK
  ctx.font = '600 44px Georgia, serif'
  ctx.textAlign = 'right'
  ctx.fillText(amount, w - 46, 300)
  ctx.font = '500 13px monospace'
  ctx.fillStyle = 'rgba(20,32,47,0.6)'
  ctx.fillText('FACE VALUE · USDC', w - 46, 322)
  ctx.textAlign = 'left'
  ctx.font = '500 13px monospace'
  ctx.fillText('WESEL · No. 0001', 46, h - 46)
  ctx.save()
  ctx.translate(w - 150, 250)
  ctx.rotate(-0.18)
  ctx.strokeStyle = 'rgba(139,42,36,0.55)'
  ctx.lineWidth = 3
  ctx.strokeRect(-92, -26, 184, 52)
  ctx.fillStyle = 'rgba(139,42,36,0.7)'
  ctx.font = '600 22px monospace'
  ctx.textAlign = 'center'
  ctx.fillText(stamp, 0, 8)
  ctx.restore()
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

export function CoinWorld({ className = '' }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.05
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block'
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50)
    camera.position.set(0, 0.15, 7.6)

    const group = new THREE.Group()
    group.rotation.x = -0.06
    scene.add(group)

    const rim = rimTexture()
    const face = faceTexture()
    const back = backTexture()
    const coinGeo = new THREE.CylinderGeometry(1.72, 1.72, 0.19, 160, 1)
    const side = new THREE.MeshPhysicalMaterial({
      map: rim,
      color: 0xffffff,
      metalness: 0.92,
      roughness: 0.28,
      clearcoat: 0.5,
    })
    const faceMat = new THREE.MeshPhysicalMaterial({
      map: face,
      metalness: 0.34,
      roughness: 0.4,
      clearcoat: 0.55,
      clearcoatRoughness: 0.25,
    })
    const backMat = new THREE.MeshStandardMaterial({ map: back, metalness: 0.2, roughness: 0.72 })
    const coin = new THREE.Mesh(coinGeo, [side, faceMat, backMat])
    coin.rotation.x = Math.PI / 2
    group.add(coin)

    const ringMat = new THREE.MeshBasicMaterial({ color: BRASS, transparent: true, opacity: 0.55 })
    const outer = new THREE.Mesh(new THREE.TorusGeometry(2.46, 0.008, 6, 220), ringMat)
    outer.position.z = -0.5
    group.add(outer)
    const inner = new THREE.Mesh(new THREE.TorusGeometry(2.18, 0.004, 6, 200), ringMat)
    inner.position.z = -0.45
    group.add(inner)

    const billDefs = [
      { label: 'DAO TREASURY · 30 DAYS', amount: '48,000.00', stamp: 'GRADED A', pos: [-2.5, 0.92, -1.5], rot: [0.06, 0.34, 0.1], scale: 1 },
      { label: 'PROTOCOL GRANTS · 60 DAYS', amount: '12,500.00', stamp: 'FUNDED', pos: [2.5, -0.72, -1.9], rot: [-0.05, -0.32, -0.08], scale: 0.86 },
      { label: 'INFRA RETAINER · 90 DAYS', amount: '96,000.00', stamp: 'APPROVED', pos: [1.9, 1.55, -2.6], rot: [0.1, -0.24, 0.05], scale: 0.7 },
    ]
    const bills: THREE.Mesh[] = []
    billDefs.forEach((def) => {
      const tex = billTexture(def.label, def.amount, def.stamp)
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        transparent: true,
        opacity: 0.96,
        roughness: 0.86,
        metalness: 0.02,
        side: THREE.DoubleSide,
      })
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.38), mat)
      mesh.position.set(def.pos[0], def.pos[1], def.pos[2])
      mesh.rotation.set(def.rot[0], def.rot[1], def.rot[2])
      mesh.scale.setScalar(def.scale)
      group.add(mesh)
      bills.push(mesh)
    })

    scene.add(new THREE.HemisphereLight(0xfff1d4, 0x2b3b50, 1.55))
    const key = new THREE.DirectionalLight(0xffe9c4, 2.6)
    key.position.set(4, 4.5, 5)
    scene.add(key)
    const rimLight = new THREE.DirectionalLight(0x5a8fd0, 1.8)
    rimLight.position.set(-5, -1.4, 2.4)
    scene.add(rimLight)
    const fill = new THREE.PointLight(0xd8b578, 22, 12)
    fill.position.set(0, 1.8, 3.4)
    scene.add(fill)

    let frame = 0
    let visible = true
    const pointer = { x: 0, y: 0 }
    const smooth = { x: 0, y: 0 }
    const start = performance.now()

    const resize = () => {
      const w = Math.max(1, el.clientWidth)
      const h = Math.max(1, el.clientHeight)
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      // The orbiting slips read as clutter once the case is phone-width.
      const compact = w < 520
      bills.forEach((bill) => { bill.visible = !compact })
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(el)

    const onPointer = (event: PointerEvent) => {
      const rect = el.getBoundingClientRect()
      const dx = (event.clientX - rect.left) / rect.width - 0.5
      const dy = (event.clientY - rect.top) / rect.height - 0.5
      // Only the coin's own circular reach steers it; corners stay at rest.
      const reach = 0.54
      if (dx * dx + dy * dy > reach * reach) {
        pointer.x = 0
        pointer.y = 0
        return
      }
      pointer.x = dx * 2
      pointer.y = dy * 2
    }
    const onLeave = () => {
      pointer.x = 0
      pointer.y = 0
    }
    if (!reduced) {
      el.addEventListener('pointermove', onPointer, { passive: true })
      el.addEventListener('pointerleave', onLeave, { passive: true })
    }
    const onVisibility = () => {
      visible = document.visibilityState === 'visible'
      if (visible && !reduced) frame = requestAnimationFrame(tick)
    }
    document.addEventListener('visibilitychange', onVisibility)

    const draw = (now: number) => {
      const t = (now - start) / 1000
      smooth.x += (pointer.x - smooth.x) * 0.05
      smooth.y += (pointer.y - smooth.y) * 0.05
      group.rotation.y = smooth.x * 0.26 + Math.sin(t * 0.22) * 0.12
      group.rotation.x = -0.035 + smooth.y * 0.12
      coin.rotation.z = Math.sin(t * 0.3) * 0.05
      coin.rotation.y = Math.sin(t * 0.24) * 0.16
      outer.rotation.z = t * 0.035
      inner.rotation.z = -t * 0.05
      bills.forEach((bill, i) => {
        bill.position.y = billDefs[i].pos[1] + Math.sin(t * 0.55 + i * 1.7) * 0.055
        bill.rotation.z = billDefs[i].rot[2] + Math.sin(t * 0.4 + i) * 0.012
      })
      renderer.render(scene, camera)
    }

    const tick = (now: number) => {
      if (!visible) return
      draw(now)
      frame = requestAnimationFrame(tick)
    }

    draw(start)
    if (!reduced) frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      el.removeEventListener('pointermove', onPointer)
      el.removeEventListener('pointerleave', onLeave)
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined
        if (Array.isArray(material)) material.forEach((m) => m.dispose())
        else material?.dispose()
      })
      face.dispose()
      back.dispose()
      rim.dispose()
      renderer.dispose()
      el.replaceChildren()
    }
  }, [])

  return <div ref={host} className={`coin-world ${className}`} aria-hidden="true" />
}