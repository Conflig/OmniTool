import type { MindNode, V3 } from './graph'
import { phases } from './stages'
import { tint } from './tone'

export interface Projected { x: number; y: number; z: number; scale: number }
export type Project = (point: V3) => Projected
const TAU = Math.PI * 2
// Agent colours. Red (failure), cyan (needs input), teal (apps) and violet (compacted memory)
// keep their meaning, so agents take colours away from them. Each agent keeps the slot it was
// given (setAgentColor) for as long as it is shown; the hash is only a fallback.
export const AGENT_PALETTE = ['255,170,40', '120,160,255', '150,230,90', '255,120,190', '240,220,120', '255,130,70', '200,200,220', '110,200,170']
const palettes = AGENT_PALETTE
const assigned = new Map<string, string>()
export function setAgentColor(id: string, rgb: string) { assigned.set(id, rgb) }
export function agentColor(id: string) {
  const known = assigned.get(id)
  if (known) return known
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return palettes[hash % palettes.length]
}
const color = (rgb: string, alpha: number) => `rgba(${rgb},${alpha})`
function path(ctx: CanvasRenderingContext2D, points: Projected[], close = false) {
  ctx.beginPath()
  points.forEach((p, index) => { if (index) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y) })
  if (close) ctx.closePath()
}

// A bounded set of projected optical surfaces. These are visual scaffolds; the
// actual memory marks, graph nodes, hit targets and camera remain in the renderer.
export function drawCoreGlass(ctx: CanvasRenderingContext2D, project: Project, time: number, light: number, rgb: string) {
  const faces: { points: Projected[]; alpha: number }[] = [], rims: Projected[][] = []
  for (let petal = 0; petal < 3; petal++) {
    const angle = petal * TAU / 3 + time * .035, ca = Math.cos(angle), sa = Math.sin(angle)
    const edge: Projected[] = []
    const point = (u: number, outer: boolean): Projected => {
      const r = (.35 + .08 * Math.sin(u * 2 + petal)) * (outer ? 1 : .68)
      const x = Math.cos(u) * r, y = Math.sin(u) * (outer ? .61 : .54), z = Math.sin(u * 2) * .16 + (outer ? 0 : .055)
      return project([x * ca + z * sa, y, -x * sa + z * ca])
    }
    for (let i = 0; i < 64; i++) {
      const u = i / 64 * TAU, next = (i + 1) / 64 * TAU
      const points = [point(u, true), point(next, true), point(next, false), point(u, false)]
      faces.push({ points, alpha: .025 + .065 * Math.pow(Math.abs(Math.cos(u + angle)), 5) })
      edge.push(points[0])
    }
    edge.push(edge[0]); rims.push(edge)
  }
  ctx.save(); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1
  faces.sort((a, b) => b.points[0].z - a.points[0].z)
  for (const face of faces) {
    path(ctx, face.points, true); ctx.fillStyle = color(rgb, face.alpha * light); ctx.fill()
  }
  for (const rim of rims) {
    path(ctx, rim); ctx.strokeStyle = color(rgb, .46 * light); ctx.lineWidth = 1; ctx.stroke()
    path(ctx, rim.slice(8, 28)); ctx.strokeStyle = color(rgb, .9 * light); ctx.lineWidth = 1.25; ctx.stroke()
  }
  ctx.restore()
}

export function drawContextGlass(ctx: CanvasRenderingContext2D, project: Project, light: number) {
  ctx.save(); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1
  for (let band = 0; band < 3; band++) {
    const upper: Projected[] = [], lower: Projected[] = []
    for (let i = 0; i <= 48; i++) {
      const u = -.9 + i / 48 * 3.6 + band * .35, r = 1.38
      upper.push(project([Math.sin(u) * r, -.55 + band * .5 + .17, Math.cos(u) * r]))
      lower.unshift(project([Math.sin(u) * r, -.55 + band * .5 - .17, Math.cos(u) * r]))
    }
    path(ctx, [...upper, ...lower], true); ctx.fillStyle = color(tint('230,140,40'), .018 * light); ctx.fill()
    path(ctx, upper); ctx.strokeStyle = color(tint('255,180,70'), .2 * light); ctx.lineWidth = .7; ctx.stroke()
  }
  ctx.restore()
}

// A faceted crystal: two tips over a slowly turning ring of four points.
function drawCrystal(ctx: CanvasRenderingContext2D, project: Project, at: V3, rgb: string, strength: number, time: number, size = 1) {
  const points: V3[] = [[0, .15 * size, 0], [0, -.15 * size, 0], ...Array.from({ length: 4 }, (_, i): V3 => {
    const angle = i / 4 * TAU + time * .08
    return [Math.cos(angle) * .105 * size, 0, Math.sin(angle) * .105 * size]
  })]
  const vertices = points.map(p => project([at[0] + p[0], at[1] + p[1], at[2] + p[2]]))
  const faces = Array.from({ length: 8 }, (_, i) => [vertices[i % 2], vertices[2 + (i >> 1)], vertices[2 + ((i >> 1) + 1) % 4]])
  faces.sort((a, b) => b[0].z + b[1].z + b[2].z - a[0].z - a[1].z - a[2].z)
  ctx.globalCompositeOperation = 'source-over'
  for (const face of faces) {
    path(ctx, face, true); ctx.fillStyle = color(rgb, .09 * strength); ctx.fill()
    ctx.strokeStyle = color(rgb, .58 * strength); ctx.lineWidth = .8; ctx.stroke()
  }
  ctx.globalCompositeOperation = 'lighter'
}

// A soft curve between two points that bows away from the core.
function arc(a: V3, b: V3, t: number, lift: number): V3 {
  const bend = Math.sin(t * Math.PI) * lift
  return [a[0] + (b[0] - a[0]) * t + (a[0] + b[0]) * bend, a[1] + (b[1] - a[1]) * t + (a[1] + b[1]) * bend + bend * .3, a[2] + (b[2] - a[2]) * t + (a[2] + b[2]) * bend]
}
function strokeArc(ctx: CanvasRenderingContext2D, project: Project, a: V3, b: V3, lift: number, style: string, width: number, steps = 32) {
  path(ctx, Array.from({ length: steps + 1 }, (_, i) => project(arc(a, b, i / steps, lift)))); ctx.strokeStyle = style; ctx.lineWidth = width; ctx.stroke()
}
function spark(ctx: CanvasRenderingContext2D, point: Projected, rgb: string, alpha: number, radius = 1.8) {
  ctx.beginPath(); ctx.arc(point.x, point.y, radius, 0, TAU); ctx.fillStyle = color(rgb, alpha); ctx.fill()
}

// The core's particle swarm in miniature, the same for every stage: each point
// circles the centre on its own tilted orbit, the inner ones fastest.
const swarm = (() => {
  let seed = 7
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
  return Array.from({ length: 90 }, () => {
    const axis = norm([rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1]), helper: V3 = Math.abs(axis[0]) < .9 ? [1, 0, 0] : [0, 1, 0]
    const u = norm([axis[1] * helper[2] - axis[2] * helper[1], axis[2] * helper[0] - axis[0] * helper[2], axis[0] * helper[1] - axis[1] * helper[0]])
    const v: V3 = [axis[1] * u[2] - axis[2] * u[1], axis[2] * u[0] - axis[0] * u[2], axis[0] * u[1] - axis[1] * u[0]]
    const r = .012 + Math.pow(rnd(), 1.8) * .09
    return { u, v, r, ph: rnd() * TAU, w: (.4 + rnd() * .6) / (r * 13 + .2) * (rnd() < .5 ? 1 : -1), s: .6 + rnd() * 1.1 }
  })
})()

// A small core in the stage's color: the swirling particles with short trails,
// and a steady heart; a working one's particles breathe. It has no glass and no
// black hole; those belong to the main core alone.
function drawMiniCore(ctx: CanvasRenderingContext2D, project: Project, at: V3, rgb: string, strength: number, spin: number, size: number, breath: number) {
  ctx.globalCompositeOperation = 'lighter'
  for (const p of swarm) {
    const place = (ph: number) => {
      const co = Math.cos(ph) * p.r * size * breath, si = Math.sin(ph) * p.r * size * breath
      return project([at[0] + p.u[0] * co + p.v[0] * si, at[1] + p.u[1] * co + p.v[1] * si, at[2] + p.u[2] * co + p.v[2] * si])
    }
    const ph = p.ph + p.w * spin, now = place(ph), was = place(ph - p.w * .09)
    ctx.beginPath(); ctx.moveTo(was.x, was.y); ctx.lineTo(now.x, now.y); ctx.strokeStyle = color(rgb, .45 * strength); ctx.lineWidth = p.s * .6; ctx.stroke()
    ctx.beginPath(); ctx.arc(now.x, now.y, p.s * .7, 0, TAU); ctx.fillStyle = color(rgb, .7 * strength); ctx.fill()
  }
  const center = project(at), heart = Math.max(4, center.scale * .07 * size)
  const glow = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, heart * 2.4)
  glow.addColorStop(0, color('255,246,226', .55 * strength)); glow.addColorStop(.18, color(rgb, .4 * strength)); glow.addColorStop(.5, color(rgb, .16 * strength)); glow.addColorStop(1, color(rgb, 0))
  ctx.fillStyle = glow; ctx.fillRect(center.x - heart * 2.4, center.y - heart * 2.4, heart * 4.8, heart * 4.8)
}

// Stages of work as small cores in their own part of the sky. The running stage
// sparks along its thread from the core and reaches out to what it touches;
// finished stages stay dim. A new stage is lit by a spark from the one before.
export function drawStages(ctx: CanvasRenderingContext2D, project: Project, stages: MindNode[], touched: MindNode[], time: number, light: number, now: number) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1
  const core: V3 = [0, 0, 0]
  stages.forEach((node, index) => {
    const rgb = node.status === 'failed' ? '255,60,80' : phases[node.phase!].rgb, running = node.status === 'running'
    const age = node.born ? (now - node.born) / 1000 : 99, grow = Math.min(1, age / .7), ease = 1 - (1 - grow) ** 3
    const strength = light * (running ? 1 : node.status === 'failed' ? .8 : .42) * (.35 + .65 * ease)
    strokeArc(ctx, project, core, node.p, .12, color(rgb, .05 * strength), 4)
    strokeArc(ctx, project, core, node.p, .12, color(rgb, .32 * strength), .7)
    if (running) for (let i = 0; i < 3; i++) spark(ctx, project(arc(core, node.p, (time * .35 + i / 3) % 1, .12)), rgb, .85 * strength)
    const before = stages[index - 1]
    if (before) {
      strokeArc(ctx, project, before.p, node.p, .08, color(rgb, .16 * strength), .6)
      if (age < 1.2) spark(ctx, project(arc(before.p, node.p, Math.min(1, age / .9), .08)), '255,244,220', light * (1 - Math.max(0, age - .9) / .3), 2.6)
    }
    if (running) touched.forEach((target, i) => {
      strokeArc(ctx, project, node.p, target.p, .05, color(rgb, .14 * strength), .5, 20)
      spark(ctx, project(arc(node.p, target.p, (time * .5 + i * .37) % 1, .05)), rgb, .7 * strength, 1.3)
    })
    // A new stage swells in and settles.
    const pop = age < 2 ? Math.sin(age * 9) * Math.exp(-age * 3.5) * .15 : 0
    const center = project(node.p), radius = Math.max(5, center.scale * .11) * (.4 + .6 * ease) * (1 + pop)
    const glow = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius * 2.2)
    glow.addColorStop(0, color(rgb, (running ? .22 : .12) * strength)); glow.addColorStop(1, color(rgb, 0))
    ctx.fillStyle = glow; ctx.fillRect(center.x - radius * 2.2, center.y - radius * 2.2, radius * 4.4, radius * 4.4)
    // The flash of a stage lighting up.
    if (age < 1.1) { ctx.beginPath(); ctx.arc(center.x, center.y, radius * (1 + age * 3), 0, TAU); ctx.strokeStyle = color(rgb, .5 * light * (1 - age / 1.1)); ctx.lineWidth = 1.2; ctx.stroke() }
    // Like the main core: a working stage swirls fast and breathes; a finished one turns slowly.
    const breath = running ? 1 + Math.sin(time * 2.4 + index) * .16 : 1
    drawMiniCore(ctx, project, node.p, rgb, strength, running ? time * 2.6 + index * 5 : time * .5 + index * 5, (.4 + .6 * ease) * (1 + pop), breath)
  })
  ctx.restore()
}

// A helper's finish: how long its satellite flares and its label holds the report, how long the
// report takes to reach the core, and how long the ring around it opens.
export const FINISH_SHOW = 14, FINISH_RETURN = 1.4, FINISH_RING = 2.6
export function drawAgentConstellations(ctx: CanvasRenderingContext2D, project: Project, nodes: MindNode[], time: number, light: number, animate = true, prominence: (node: MindNode) => number = () => 1) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1
  for (const node of nodes) {
    const rgb = node.status === 'failed' ? '255,60,80' : node.status === 'waiting' ? '40,230,255' : node.status === 'stopped' ? '150,140,130' : agentColor(node.actorId!)
    // A resting agent (idle for a while) shrinks to a small, dim crystal.
    const rest = node.rest || 0, live = node.status === 'running' || node.status === 'waiting'
    // Strands start at the agent's parent when it is a helper, else at the core.
    const from: V3 = node.parentAgent ? node.parentAgent.p : [0, 0, 0]
    // The moment a helper stops working (seen by this view): for FINISH_SHOW seconds it flares,
    // sends its report down its strands to the core, and a ring opens around it.
    const since = node.finishedAt && animate ? (Date.now() - node.finishedAt) / 1000 : Infinity, flare = since < FINISH_SHOW ? 1 - since / FINISH_SHOW : 0
    const strength = light * prominence(node) * (live ? 1 : .65 + .6 * flare) * (1 - .55 * rest)
    // Three gently braided strands. Travelling points appear only for a running
    // agent, so a completed or unavailable child never falsely signals work.
    const curve = (t: number, strand: number): Projected => {
      const bend = Math.sin(t * Math.PI), phase = t * TAU + strand * TAU / 3
      return project([from[0] + (node.p[0] - from[0]) * t + Math.sin(phase) * bend * .035,
        from[1] + (node.p[1] - from[1]) * t + Math.sin(t * TAU) * .16 + Math.cos(phase) * bend * .045,
        from[2] + (node.p[2] - from[2]) * t + bend * .2])
    }
    for (let strand = 0; strand < 3; strand++) {
      const points = Array.from({ length: 49 }, (_, i) => curve(i / 48, strand))
      path(ctx, points); ctx.lineWidth = 5; ctx.strokeStyle = color(rgb, .025 * strength); ctx.stroke()
      path(ctx, points); ctx.lineWidth = strand === 1 ? 1.2 : .65; ctx.strokeStyle = color(rgb, .5 * strength); ctx.stroke()
      if (since < FINISH_RETURN) {
        const p = curve(1 - since / FINISH_RETURN, strand)
        ctx.beginPath(); ctx.arc(p.x, p.y, 3.2, 0, TAU); ctx.fillStyle = color(rgb, .95 * light); ctx.fill()
        ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, TAU); ctx.fillStyle = color(rgb, .18 * light); ctx.fill()
      }
      if (node.status === 'running') for (let i = 0; i < 2; i++) {
        const p = curve((time * .13 + i * .5 + strand * .07) % 1, strand)
        ctx.beginPath(); ctx.arc(p.x, p.y, 1.8, 0, TAU); ctx.fillStyle = color(rgb, .9 * strength); ctx.fill()
      }
    }
    const center = project(node.p), radius = Math.max(5, center.scale * .13)
    const glow = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius * 2.1)
    glow.addColorStop(0, color(rgb, .16 * strength)); glow.addColorStop(1, color(rgb, 0))
    ctx.fillStyle = glow; ctx.fillRect(center.x - radius * 2.1, center.y - radius * 2.1, radius * 4.2, radius * 4.2)
    if (since < FINISH_RING) {
      const k = since / FINISH_RING
      ctx.beginPath(); ctx.arc(center.x, center.y, radius * (1 + 4 * k), 0, TAU); ctx.lineWidth = 2 * (1 - k) + .5; ctx.strokeStyle = color(rgb, .8 * (1 - k) * light); ctx.stroke()
    }
    drawCrystal(ctx, project, node.p, rgb, strength, time, 1 - .45 * rest)
    if (rest > .7) continue
    for (let ring = 0; ring < 2; ring++) {
      const orbit = Array.from({ length: 65 }, (_, i) => {
        const a = i / 64 * TAU, r = .21 + ring * .06
        return project([node.p[0] + Math.cos(a) * r, node.p[1] + Math.sin(a) * r * .4, node.p[2] + Math.sin(a) * r * (ring ? -.7 : .7)])
      })
      path(ctx, orbit); ctx.lineWidth = .65; ctx.strokeStyle = color(rgb, .3 * strength); ctx.stroke()
      for (let i = 0; i < 4; i++) {
        const p = orbit[(i * 16 + ring * 7) % 64]
        ctx.beginPath(); ctx.arc(p.x, p.y, 1.6, 0, TAU); ctx.fillStyle = color(rgb, .8 * strength); ctx.fill()
      }
    }
  }
  ctx.restore()
}

// Completed edit events get a small faceted mark at their existing file hit target.
// This never means that the overall task or deliverable has been approved.
export function drawCompletedCrystal(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, light: number) {
  const r = Math.max(3, Math.min(9, scale * .025))
  ctx.save(); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'
  ctx.beginPath(); ctx.moveTo(x, y - r * 1.5); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath()
  ctx.fillStyle = color(tint('255,180,50'), .18 * light); ctx.fill(); ctx.strokeStyle = color(tint('255,226,150'), .75 * light); ctx.lineWidth = .8; ctx.stroke()
  ctx.beginPath(); ctx.moveTo(x, y - r * 1.5); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.lineTo(x + r, y); ctx.stroke()
  ctx.restore()
}
