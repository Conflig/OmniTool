import { tokens, type MindEdge, type MindGraph, type MindNode, type V3 } from './graph'
import { BAND_LATS, MindMemory, tokenText, type MemorySnapshot } from './memory'
import { changeCounts, drawTextHologram, scrollText, textLines, textRect, type FileChange, type TextShowing } from './textHologram'
import { defaultMindPreferences, type MindPreferences } from './preferences'
import { agentColor, drawAgentConstellations, FINISH_RETURN, FINISH_SHOW, drawCompletedCrystal, drawContextGlass, drawCoreGlass, drawStages, type Project } from './constellation'
import { phases, type Loop } from './stages'
import { archiveSignature, buildArchive, buildTaskTree, filament, folderKey, type Archive, type Listing } from './archive'
import { buildWeb, webSignature } from './web'
import { setToneMix, tint, toneMix } from './tone'

// Canvas renderer for the Mind view: an amber hologram with the graph inside
// it. Ported from the MIT-licensed constellation plugin (see THIRD_PARTY_NOTICES.md) and
// extended for several agents at once: each agent is a crystal with its own colour, its own
// thought floating over what it works on, and its plan and context limits beside it. In the
// default (active-only) view, places fade out over the last LIVE_FADE_MS of LIVE_WINDOW_MS
// after they were last touched (see mindLive.ts).
//
// Original notes follow. The Mind view: an amber hologram with the graph inside
// it. Its shell is the chat's memory (see memory.ts): live context as streaks,
// compacted context as a violet inner sphere, and loaded instruction and memory
// files as the innermost ring. A trace lights the path from the core to a node
// hop by hop, then keeps signals flowing along it.
//
// The core shows the chat's mood: amber while working, a slow breath when
// idle, a breathing particle core with a gentle hue drift and fast-turning rings while the
// agent works (even when it records nothing for a while), cyan when the agent needs you and red after a failed tool. When nothing
// moves, frames drop to a low rate, and they stop while the pane is out of sight.
// Messages queued while the agent works circle outside the shell in a line,
// unlinked, and fall into the core when the agent takes them.

const TAU = Math.PI * 2
const HOP = .2, HOLD = 7, FOV = 3.2
const rand = (a: number, b?: number) => b === undefined ? Math.random() * a : a + Math.random() * (b - a)
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

export type MindMood = 'working' | 'idle' | 'waiting' | 'failed' | 'stopped'
type Stops = [number, string][]
const amber: Stops = [[0, 'rgba(255,244,214,1)'], [.16, 'rgba(255,176,40,.9)'], [.42, 'rgba(255,110,0,.42)'], [1, 'rgba(255,90,0,0)']]
const amberHaze: Stops = [[0, 'rgba(255,150,20,.5)'], [.4, 'rgba(255,90,0,.24)'], [1, 'rgba(230,60,0,0)']]
const cyan: Stops = [[0, 'rgba(225,250,255,1)'], [.16, 'rgba(40,230,255,.9)'], [.42, 'rgba(0,170,255,.42)'], [1, 'rgba(0,120,255,0)']]
const cyanHaze: Stops = [[0, 'rgba(30,210,255,.5)'], [.4, 'rgba(0,140,255,.24)'], [1, 'rgba(0,80,200,0)']]
const red: Stops = [[0, 'rgba(255,228,218,1)'], [.16, 'rgba(255,70,80,.9)'], [.42, 'rgba(255,20,50,.42)'], [1, 'rgba(220,0,30,0)']]
const redHaze: Stops = [[0, 'rgba(255,50,70,.5)'], [.4, 'rgba(240,10,40,.24)'], [1, 'rgba(200,0,30,0)']]
// size, swell, rate and alpha drive the central glow; speed spins the core particles.
const moods: Record<MindMood, { glow: Stops; haze: Stops; hazeA: number; ring: string; stroke: string; speed: number; size: number; swell: number; rate: number; alpha: number }> = {
  working: { glow: amber, haze: amberHaze, hazeA: .35, ring: 'rgba(255,140,10,.8)', stroke: 'rgba(255,180,30,.8)', speed: 2.6, size: .54, swell: 0, rate: 2.4, alpha: .55 },
  idle: { glow: amber, haze: amberHaze, hazeA: .3, ring: 'rgba(255,140,10,.65)', stroke: 'rgba(255,180,30,.8)', speed: .8, size: .42, swell: .05, rate: 1.2, alpha: .45 },
  waiting: { glow: cyan, haze: cyanHaze, hazeA: .4, ring: 'rgba(30,220,255,.8)', stroke: 'rgba(90,235,255,.8)', speed: 1.3, size: .46, swell: .06, rate: 3.2, alpha: .6 },
  failed: { glow: red, haze: redHaze, hazeA: .4, ring: 'rgba(255,50,70,.8)', stroke: 'rgba(255,90,100,.8)', speed: 1.6, size: .46, swell: .03, rate: 6, alpha: .6 },
  stopped: { glow: amber, haze: amberHaze, hazeA: .14, ring: 'rgba(255,140,10,.25)', stroke: 'rgba(255,180,30,.5)', speed: .3, size: .36, swell: 0, rate: 1, alpha: .25 },
}
const IDLE_FPS = 20
// How fast the rings around the core turn: barely when idle, quickly while working.
const RING_IDLE = .3, RING_BUSY = 3.5
// While working, the core's amber drifts this many degrees of hue, toward gold and back.
const HUE_DRIFT = 14
// How far the working core's particles swell out and draw in with each breath.
const BREATH = .16
// Working with no new step for QUIET_AFTER seconds, the agent is thinking: the core turns into
// the lava lamp and a timer counts the silence. The breath slows and deepens toward DEEP_BREATH
// and exhales send ripples only while the lava lamp is not showing (motion off, not working);
// in the lava lamp the breath, ripples, glass shell and big glow fade out, leaving the bodies.
const QUIET_AFTER = 4, DEEP_BREATH = .6, RATE_BUSY = 2.4, RATE_QUIET = 1.5, RIPPLE_LIFE = 3.2
// Seconds without camera input before the view follows the activity again.
const IDLE_RETURN = 10
const ORBIT = 1.66, GAP = .62, LAND = 1.5, SPIN = .018
// Queued messages behind the sphere fade no further than this.
const QUEUE_FLOOR = .85
// The visible edge of the orange core, in scene units: the particle swarm reaches .215
// (plus the glow of its dots), where the heart sprite has faded to a faint halo.
// The black hole's visible dark area is the same share of this disc's area as the plan
// limit spent, from the first percent, so its dark edge sits at CORE_R * sqrt(spent).
// Owner's requirement, see docs/mind-view.md "The core as a black hole".
const CORE_R = .23
// Over the last stretch of the limit the hole swells by up to HORIZON_SWALLOW so that at 100%
// even the halo of the orange is gone (its full radius, .36, as before the area rule).
const HORIZON_SWALLOW = .25
const THOUGHT_HOLD = 12
// At most this many agents' thoughts float at once; the newest win.
const MAX_THOUGHTS = 4
// With the last tenth of the plan left, the whole map's glow fades, to 40% at the limit.
export const LOW = .9, LOW_GLOW = .4
export const planGlow = (used: number) => 1 - (1 - LOW_GLOW) * clamp((used - LOW) / (1 - LOW), 0, 1)
const VIOLET = '165,85,255'
// A search's pulse takes this many seconds to run out along a branch of the file tree and back.
const SWEEP = 2.4
// The archive stands this many seconds after the last step that looked through files,
// and the morph into it or back takes MORPH seconds.
const ARCHIVE_HOLD = 6, MORPH = 1.6
const smooth = (t: number) => t * t * (3 - 2 * t)
// On the sphere, paths lean this far toward the file tree's filaments: they leave the core
// radially and arrive from below, so paths sharing a start run together like nerve fibres.
const FIBRE = .65
// Each older trace is drawn this much weaker than the next newer one, down to TRACE_FLOOR.
const TRACE_DECAY = .62, TRACE_FLOOR = .3

interface Trace { actor?: string; chain: MindNode[]; edges: MindEdge[]; notes: Map<MindNode, string>; start: number; fadeAt: number | null; burst: boolean; hold: number; strength: number }
interface Signal { tr: Trace; u: number; sp: number; j: V3; ph: number; px: number | null; py: number | null }
interface Spark { p: V3; v: V3; life: number; age: number }
interface Orbit { u: V3; v: V3; r: number; ph: number; w: number; s: number; px: number | null; py: number | null }
// `seen`: handed to the agent, which has not started on it yet.
interface Satellite { id: string; text: string; slot: number; land: number | null; p: V3; seen?: boolean }
interface Ring { r: number; tilt: [number, number]; speed: number; pts: { t: number; on: boolean }[] }

function sprite(stops: [number, string][]) {
  const c = document.createElement('canvas'); c.width = c.height = 64
  const g = c.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  stops.forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, 64, 64)
  return c
}

// A small implicit field gives the quiet core continuous necks as bodies approach.
// It is a bounded 2-D visual approximation, not a physical fluid simulation.
function coreFlow(x: number, y: number, z: number, index: number, time: number, shrink: number, flow: number): V3 {
  if (flow <= .001) return [x, y, z]
  const t = time * .3, phase = (index % 3) * TAU / 3
  const twist = y * 4 + t * .7 + phase
  return [
    x + ((Math.sin(twist) * .075 + x * .48) * shrink - x) * flow,
    y + ((Math.sin(t + phase) * .25 + y * .65) * shrink - y) * flow,
    z + ((Math.cos(twist) * .075 + z * .48) * shrink - z) * flow,
  ]
}

function liquidContours(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, time: number, color: string, alpha: number) {
  if (radius < 1 || alpha < .001) return
  const t = time * .28
  const bodies = [0, 1, 2].map(i => {
    const phase = t + i * TAU / 3
    return { x: Math.sin(phase * .7 + i) * .25, y: Math.sin(phase) * .72, r: .30 + .06 * Math.sin(phase + 1) }
  })
  const n = 40, extent = 1.4, step = extent * 2 / n
  const field = (px: number, py: number) => bodies.reduce((sum, b) => sum + b.r ** 2 / Math.max((px - b.x) ** 2 + (py - b.y) ** 2, .0001), 0)
  const values = Array.from({ length: (n + 1) ** 2 }, (_, i) => field(-extent + (i % (n + 1)) * step, -extent + Math.floor(i / (n + 1)) * step))
  ctx.save(); ctx.translate(x, y); ctx.scale(radius, radius); ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath()
  // Clip each triangle against the field threshold; neighboring cells share vertices.
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) {
    const px = -extent + col * step, py = -extent + row * step, at = row * (n + 1) + col
    const points = [[px, py, values[at]], [px + step, py, values[at + 1]], [px + step, py + step, values[at + n + 2]], [px, py + step, values[at + n + 1]]]
    for (const ids of [[0, 1, 2], [0, 2, 3]]) {
      const poly: number[][] = []
      for (let j = 0; j < 3; j++) {
        const a = points[ids[j]], b = points[ids[(j + 1) % 3]], inside = a[2] >= 1, next = b[2] >= 1
        if (inside) poly.push(a)
        if (inside !== next) { const k = (1 - a[2]) / (b[2] - a[2]); poly.push([a[0] + k * (b[0] - a[0]), a[1] + k * (b[1] - a[1])]) }
      }
      if (poly.length) { ctx.moveTo(poly[0][0], poly[0][1]); for (const p of poly.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath() }
    }
  }
  ctx.fill(); ctx.restore()
}

export class MindRenderer {
  onDetail: ((level: 'systems' | 'files' | 'steps') => void) | null = null
  private lastDetail = ''
  get detailLevel(): 'systems' | 'files' | 'steps' { return this.zoom < 1.3 ? 'systems' : this.zoom < 2.1 ? 'files' : 'steps' }
  setDetail(level: 'systems' | 'files' | 'steps') {
    this.zoomGoal = { systems: 1, files: 1.65, steps: 2.6 }[level]
    this.steeredAt = this.T; this.wake()
  }
  private nearbyTask: MindNode | null = null
  private taskOf(node: MindNode | null) {
    return node?.taskCore || (node?.actorId || node?.kind === 'ask' ? node : null)
  }
  private inspectingTask(node: MindNode) {
    const task = this.taskOf(node)
    const inspected = this.nearbyTask || this.taskOf(this.hover) || this.taskOf(this.focused)
    return !!inspected && (task === inspected || !!node.taskOrbits?.has(inspected))
  }
  private quietHelper(node: MindNode) {
    return !!node.actorId && !!node.parentAgent && this.detailLevel === 'systems' && node.status !== 'running' &&
      node.status !== 'failed' && !this.inspectingTask(node) && node !== this.hover && node !== this.focused &&
      !(node.finishedAt && Date.now() - node.finishedAt < FINISH_SHOW * 1000)
  }
  private visibleNode(node: MindNode) {
    if (node.kind === 'stage' && this.detailLevel === 'systems' && node.status !== 'running' && node.status !== 'failed' && node !== this.focused) return false
    if (this.archive?.taskParents && this.shape > .1) {
      if (node.kind === 'stage') return node.status === 'running' || node.status === 'failed' || node === this.focused
      return this.archive.spots.has(node.key) || node === this.focused || node === this.liveTarget()
    }
    if (!this.graph.architecture && this.shape < .1) {
      if (node.compacted && !node.actorId && node.kind !== 'thought' && node.kind !== 'ask' && !node.edited && !this.inspectingTask(node)) return false
      if (node.taskAnchor || node.taskCore && this.inspectingTask(node) || node.kind === 'ask' && node.compacted || node.edited && node.compacted) return true
      if (node.kind === 'thought') return true
    }
    if (this.shape > .1 || node === this.focused || node === this.hover || node === this.liveTarget() || node.status === 'running' || node.status === 'failed') return true
    if (node.system || node.actorId || ['core', 'stage', 'case'].includes(node.kind)) return true
    return this.detailLevel === 'steps' || this.detailLevel === 'files' && ['file', 'folder', 'image'].includes(node.kind)
  }
  hover: MindNode | null = null
  memory = new MindMemory()
  private hoverInfo: { x: number; y: number; title: string; sub: string } | null = null
  // The agent's latest thought, floating above whatever it is working on.
  // What the agent says between steps floats the same way, marked as said rather than thought.
  // One per agent (keyed by its actor id; '' for none), so every agent's latest thought shows.
  private thoughts = new Map<string, { eventId?: string; text: string; at: number; x: number; y: number; voice: 'thinking' | 'says'; actor: string; name: string }>()
  private fileSpots: { x: number; y: number; title: string; sub: string }[] = []
  private mood: MindMood = 'idle'; private lastMood: MindMood = 'idle'; private moodFade = 1
  // How much of the account plan limit is spent, 0..1, eased toward the latest reading.
  private fill = 0; private fillGoal = 0
  // A file's text: what an edit changed, or a file read or created. One stands at a time;
  // new edits wait behind it, and one opened by a click stays until it is closed.
  private text: TextShowing | null = null; private textQueue: TextShowing[] = []; private textHover = -99
  // Told when file text starts or stops standing, so the page can step the activity stream back.
  onText: ((open: boolean) => void) | null = null; private textOpen = false
  // Where the text may start from the left, clear of a panel the page shows there.
  textInset = 18
  private ctx: CanvasRenderingContext2D
  private actx: CanvasRenderingContext2D
  private sprites = new Map<Stops, HTMLCanvasElement>([amber, amberHaze, cyan, cyanHaze, red, redHaze].map(stops => [stops, sprite(stops)]))
  private glow = this.sprites.get(amber)!
  // Theme tone (tone.ts): the amber glow and haze sprites have toned twins that dot() fades
  // in by the mix, so every place drawing the base glow turns with the theme without its own branch.
  private greens = new Map([amber, amberHaze].map(stops => [this.sprites.get(stops)!, sprite(stops.map(([o, col]) => [o, tint(col, 1)]))]))
  private toned = false; private toneLevel = 0
  // 'clear': trails fade to transparent so a themed backdrop behind the canvas shows through.
  private backdrop: 'dark' | 'clear' = 'dark'
  // Active-only: how strongly a place still shows (1 = fully, 0 = gone); see mindLive.ts.
  liveFade: (node: MindNode) => number = () => 1
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  private preferences = { ...defaultMindPreferences }
  private visualTime = 0
  // How busy the chat looks, 0 to 1, eased so spinning up and settling take a moment.
  private busy = 0; private ringTurn = 0
  // When the working agent last showed a step (ms), or null when it isn't working.
  private quietSince: number | null = null
  // How deep into a silent think the core is, 0 to 1, eased; the breath's phase; ripples' birth times.
  private hush = 0; private breathPhase = 0; private ripples: number[] = []
  // Steps that failed again and again in the latest request, drawn as loops around their nodes.
  private loops: Loop[] = []
  // The archive (see archive.ts): how far the map has turned into it, 0 to 1, and until when it stands.
  // `roomDots` eases the room's points toward a rebuilt layout so a new file never makes them jump.
  private shape = 0; private shapeUntil = -99; private archive: Archive | null = null
  private roomDots: Float32Array | null = null; private delays: Float32Array
  // What else is in the folders behind the shelves, asked of the page once per folder.
  private listings = new Map<string, Listing>(); private listed = 0; private asked = new Set<string>(); private archiveSig = ''
  onListing: ((dirs: string[]) => void) | null = null
  // Faint files and search results under the pointer tell what they are.
  private hoverSpots: { x: number; y: number; title: string; sub: string }[] = []
  // How much the chat's memory shell shows; it steps back while the archive stands.
  private shell = 1
  private motionQuery = matchMedia('(prefers-reduced-motion: reduce)')
  private motionChanged = () => { this.reduced = this.motionQuery.matches || this.preferences.motion !== 'full' }
  setPreferences(value: MindPreferences) {
    this.preferences = value; this.motionChanged()
    if (value.motion === 'static' || value.shapes === 'constellation') this.shapeUntil = -99
    if (value.motion === 'static') { this.traces = []; this.signals = []; this.sparks = []; this.queue = []; this.textQueue = [] }
  }
  private w = 0; private h = 0; private cx = 0; private cy = 0; private scale = 1; private dpr = 1
  private yaw = .6; private pitch = .3
  // Your camera: drag to orbit, scroll to zoom, click a node to orbit around it.
  // While you steer (and for a while after), the automatic camera holds still.
  private zoom = 1; private zoomGoal = 1; private pivot: V3 = [0, 0, 0]
  private focused: MindNode | null = null; private steeredAt = -99
  private drag: { x: number; y: number; moved: boolean; pan: boolean; at: number } | null = null
  // The camera eases toward these goals, and a released drag keeps gliding, so it feels weighty.
  private yawGoal = .6; private pitchGoal = .3; private spinYaw = 0; private spinPitch = 0
  private pan: V3 = [0, 0, 0]
  private PX = 0; private PY = 0; private PZ = 0; private PS = 1
  private T = 0; private last = 0; private raf = 0; private queueClock = 0
  private traces: Trace[] = []; private signals: Signal[] = []; private sparks: Spark[] = []
  private queue: { chain: MindNode[]; note: string; actor?: string }[] = []
  private satellites: Satellite[] = []
  private rings: Ring[]; private core: Orbit[]
  private observer: ResizeObserver
  private sight: IntersectionObserver
  private onScreen = true; private shown = !document.hidden; private stopped = true
  private tmp: V3 = [0, 0, 0]; private tmp2: V3 = [0, 0, 0]
  private projectOptics: Project = point => {
    this.proj(...point)
    return { x: this.PX, y: this.PY, z: this.PZ, scale: this.scale * this.zoom * this.PS }
  }

  constructor(private canvas: HTMLCanvasElement, private overlay: HTMLCanvasElement, private graph: MindGraph, private codex = false, private coreOnly = false) {
    this.ctx = canvas.getContext('2d')!
    this.actx = overlay.getContext('2d')!
    this.rings = ([[.62, [.9, .2], 240, .12], [1.02, [-.35, .6], 320, -.07], [1.52, [.15, -.25], 420, .035]] as [number, [number, number], number, number][])
      .map(([r, tilt, n, speed]) => ({ r, tilt, speed, pts: Array.from({ length: n }, (_, i) => ({ t: i / n * TAU + rand(-.01, .01), on: Math.sin(i * .21) + Math.sin(i * .053) > -.4 })) }))
    this.core = Array.from({ length: this.reduced ? 260 : 520 }, () => {
      const ax = norm([rand(-1, 1), rand(-1, 1), rand(-1, 1)]), h: V3 = Math.abs(ax[0]) < .9 ? [1, 0, 0] : [0, 1, 0]
      const u = norm(cross(ax, h)), v = cross(ax, u), r = .015 + Math.pow(Math.random(), 1.8) * .2
      return { u, v, r, ph: rand(TAU), w: (.4 + rand(.6)) / (r * 6 + .2) * (Math.random() < .5 ? 1 : -1), s: rand(1, 3.2), px: null, py: null }
    })
    this.delays = Float32Array.from({ length: this.ringCount }, () => Math.random())
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(canvas)
    this.sight = new IntersectionObserver(([entry]) => { this.onScreen = entry.isIntersecting; this.wake() })
    this.sight.observe(canvas)
    if (coreOnly) this.zoom = this.zoomGoal = 2.4
    this.resize()
  }

  start() { this.stopped = false; document.addEventListener('visibilitychange', this.visibility); this.motionQuery.addEventListener('change', this.motionChanged); this.wake() }
  stop() { this.stopped = true; this.wake(); this.observer.disconnect(); this.sight.disconnect(); document.removeEventListener('visibilitychange', this.visibility); this.motionQuery.removeEventListener('change', this.motionChanged) }
  setMood(mood: MindMood) {
    if (mood === this.mood) return
    this.lastMood = this.mood; this.mood = mood; this.moodFade = 0
    if (mood === 'failed') this.pulse()
  }

  // The theme's tone (the Vista aurora green); it fades in like a mood.
  setTone(on: boolean) { if (on === this.toned) return; this.toned = on; this.wake() }
  setBackdrop(mode: 'dark' | 'clear') { if (mode === this.backdrop) return; this.backdrop = mode; this.resize() }

  // Working, with the time of the latest sign of progress; null when the agent isn't working.
  setThinking(since: number | null) { this.quietSince = since }
  setLoops(loops: Loop[]) { this.loops = loops }
  // The task the agent declared it is on, shown under the running stage.
  private task = ''
  setTask(text: string) { this.task = text.length > 44 ? `${text.slice(0, 43)}…` : text }

  // A step looked through files (the archive) or online (the web): the map takes that shape,
  // or keeps it a while longer. Going from one shape to the other, the points fly straight across.
  private kind: Archive['kind'] = 'archive'
  explore(kind: Archive['kind'] = 'archive') { if (this.preferences.motion !== 'static' && this.preferences.shapes !== 'constellation') { this.kind = kind; this.shapeUntil = this.T + ARCHIVE_HOLD } }
  // Program checks (cases) are not part of this port; these stay false.
  private readonly caseOn = false
  private readonly caseOnly = false
  // Folder listings from the service: files beside the touched ones, shown faint on the shelves.
  setListing(folders: { dir: string; files?: string[]; more?: number; folders?: number }[]) {
    for (const folder of folders) if (folder.files) this.listings.set(folderKey(folder.dir), { files: folder.files, more: folder.more || 0, folders: folder.folders || 0 })
    this.listed++
  }
  // Other work began: the shape turns back into the constellation shortly.
  settle() { this.shapeUntil = Math.min(this.shapeUntil, this.T + .8) }
  private get ringCount() { return this.rings.reduce((sum, g) => sum + g.pts.length, 0) }
  private taskTreeEvents: MindGraph['events'] | null = null
  private taskTreeFocus: MindNode | null = null
  private taskTree: Archive | null = null
  private stepArchive(dt: number) {
    // With "only this program" on, a file or web step no longer takes the map over.
    const open = null, passing = !this.graph.architecture && this.T < this.shapeUntil
    const tasks = !passing && !open && !this.graph.architecture && this.preferences.shapes === 'tree'
    if (tasks && (this.taskTreeEvents !== this.graph.events || this.taskTreeFocus !== this.graph.inspectingTask)) {
      this.taskTreeFocus = this.graph.inspectingTask
      this.taskTreeEvents = this.graph.events
      this.taskTree = buildTaskTree(this.graph, this.ringCount)
      this.archiveSig = ''
    }
    const wanted = passing || !!open || tasks && !!this.taskTree
    if (wanted || this.shape > 0) {
      const web = this.kind === 'web', sig = tasks ? 'tasks' : web ? `web#${webSignature(this.graph)}` : `${archiveSignature(this.graph)}#${this.listed}`
      if (sig !== this.archiveSig || !this.archive) {
        this.archiveSig = sig
        const passingShape = !passing ? null : web ? buildWeb(this.graph, this.ringCount) : buildArchive(this.graph, this.ringCount, this.listings)
        this.archive = tasks ? this.taskTree : passingShape
        const fresh = (this.archive?.dirs || []).filter(dir => !this.asked.has(folderKey(dir)))
        fresh.forEach(dir => this.asked.add(folderKey(dir)))
        if (fresh.length) this.onListing?.(fresh)
      }
    }
    const archive = this.archive, goal = wanted && archive ? 1 : 0
    this.shape = this.preferences.motion === 'static' ? goal : clamp(this.shape + (goal ? dt : -dt) / MORPH, 0, 1)
    this.shell = archive?.taskParents ? 1 : 1 - (this.caseOnly ? 1 : .85) * smooth(this.shape)
    // Files and folders go to their leaves, pages to their threads; everything else gathers
    // in a shell around the tree, or under the web, out of the way of the camera looking down.
    const onWeb = archive?.kind === 'web'
    this.graph.shape = goal && archive ? node => {
      const spot = archive.spots.get(node.key)
      if (spot || node === this.graph.root) return spot ?? node.goal
      if (node.kind === 'thought' && node.taskCore && node.taskGoal) {
        const owner = archive.spots.get(node.taskCore.key) || node.taskCore.p
        return node.taskGoal.map((value, i) => owner[i] + value - node.taskCore!.goal[i]) as V3
      }
      if (onWeb) return [node.goal[0] * 1.1, -.8 + node.goal[1] * .22, node.goal[2] * 1.1]
      const out = (archive.reach + .18) / (Math.hypot(...node.goal) || 1)
      return [node.goal[0] * out, node.goal[1] * out, node.goal[2] * out]
    } : null
    if (!archive) return
    if (!this.roomDots) this.roomDots = Float32Array.from(archive.dots.flat())
    const ease = this.preferences.motion === 'static' ? 1 : Math.min(1, dt * 3)
    archive.dots.forEach((p, i) => { for (let j = 0; j < 3; j++) this.roomDots![i * 3 + j] += (p[j] - this.roomDots![i * 3 + j]) * ease })
    if (!this.shape && !goal) { this.archive = null; this.roomDots = null; this.archiveSig = '' }
  }

  private visibility = () => { this.shown = !document.hidden; this.wake() }
  // Runs the loop only while the pane is on screen; a resumed loop starts with a fresh clock.
  private wake() {
    if (this.stopped || !this.shown || !this.onScreen) { cancelAnimationFrame(this.raf); this.raf = 0; return }
    if (!this.raf) { this.last = performance.now() / 1000; this.raf = requestAnimationFrame(this.frame) }
  }
  private calm() { return this.toneLevel === +this.toned && this.mood !== 'working' && this.quietSince === null && !this.ripples.length && this.moodFade >= 1 && !this.queue.length && !this.traces.length && !this.sparks.length && !this.satellites.length && !this.text && !this.textQueue.length && !this.thoughts.size && (this.shape === 0 || this.shape === 1) && this.T - this.steeredAt > 1.5 && !this.drag && Math.abs(this.yawGoal - this.yaw) < .002 && Math.abs(this.pitchGoal - this.pitch) < .002 && Math.abs(this.zoomGoal - this.zoom) < .01 && [...this.memory.motes.values()].every(m => this.T - m.born > 2 && Math.abs(m.goal.len - m.len) < .002 && Math.abs(m.goal.r - m.r) < .005) }

  // Messages still waiting for the agent, oldest first.
  setQueue(items: { id: string; text: string; seen?: boolean }[]) {
    const ids = new Set(items.map(item => item.id))
    for (const s of this.satellites) s.seen = items.find(item => item.id === s.id)?.seen
    if (this.preferences.motion === 'static') this.satellites = this.satellites.filter(s => ids.has(s.id))
    for (const s of this.satellites) if (s.land === null && !ids.has(s.id)) s.land = this.T
    for (const item of items) if (!this.satellites.some(s => s.id === item.id)) {
      const tail = this.satellites.filter(s => s.land === null).length
      this.satellites.push({ id: item.id, text: item.text, slot: tail + 1.5, land: null, p: [0, 0, 0], seen: item.seen })
    }
  }

  // Live events arrive in bursts; they play one after another, faster when many are waiting.
  enqueue(chain: MindNode[], note: string, actor?: string) { if (this.preferences.motion === 'static' || this.caseOnly) return; this.queue.push({ chain, note, actor }); if (this.queue.length > 24) this.queue.splice(0, this.queue.length - 24) }
  trace(chain: MindNode[], note = '', hold = HOLD, actor?: string) {
    if (this.preferences.motion === 'static') { this.hover = chain[chain.length - 1] || null; return }
    if (chain.length < 2) { this.pulse(); return }
    const target = chain[chain.length - 1]
    if (this.caseOnly && target.kind !== 'case') return
    this.traces.forEach(tr => { if (tr.fadeAt === null && this.T - tr.start > HOP * tr.edges.length) tr.hold = Math.min(tr.hold, this.T - tr.start + 1.5) })
    const edges = chain.slice(1).map((node, i) => this.edge(chain[i], node))
    this.traces.push({ actor, chain, edges, notes: new Map(note ? [[target, note]] : []), start: this.T, fadeAt: null, burst: false, hold, strength: rand(.55, 1) })
    if (this.traces.length > 14) this.traces.shift()
  }
  // A new thought replaces the same agent's last one; it fades after THOUGHT_HOLD seconds.
  think(text: string, voice: 'thinking' | 'says' = 'thinking', eventId?: string, actor = '', name = '') {
    if (!text.trim()) return
    const was = this.thoughts.get(actor)
    this.thoughts.delete(actor)
    this.thoughts.set(actor, { eventId, text: text.trim(), at: this.T, x: was?.x ?? NaN, y: was?.y ?? NaN, voice, actor, name })
    while (this.thoughts.size > MAX_THOUGHTS) this.thoughts.delete(this.thoughts.keys().next().value!)
    this.pulse()
  }
  // A helper stopped working: keep drawing while its satellite flares, and pulse the core when its report arrives.
  agentFinished() { this.wake(); if (this.preferences.motion !== 'static') setTimeout(() => this.pulse(), FINISH_RETURN * 1000) }
  pulse() { if (this.preferences.motion === 'static') return; for (let i = 0; i < (this.reduced ? 10 : 40); i++) { const v = norm([rand(-1, 1), rand(-1, 1), rand(-1, 1)]), sp = rand(.1, .5); this.sparks.push({ p: [0, 0, 0], v: [v[0] * sp, v[1] * sp, v[2] * sp], life: rand(.5, 1.2), age: 0 }) } }

  compact() {
    this.queue = []; this.traces = []; this.thoughts.clear()
    this.focused = null; this.hover = null; this.nearbyTask = null
    this.settle()
  }

  setMemory(snapshot: MemorySnapshot) {
    this.memory.update(snapshot, this.T)
    // Only the account plan limit drives the black hole. Unknown usage stays unknown:
    // without plan data the core stays bright (context never stands in for it).
    this.fillGoal = snapshot.plan ? clamp(snapshot.plan.used / 100, 0, 1) : 0
  }

  // Hover: a map node first, then a memory streak, a compacted dot or a memory file.
  pointer(x: number, y: number) {
    if (this.textHit(x, y)) { this.textHover = this.T; this.leave(); return true }
    this.nearbyTask = null
    let nearest = 72 * 72
    for (const node of this.graph.nodes.values()) {
      if ((!node.actorId && node.kind !== 'ask') || node.sx === undefined) continue
      const distance = (node.sx - x) ** 2 + (node.sy! - y) ** 2
      if (distance < nearest) { nearest = distance; this.nearbyTask = node }
    }
    this.hover = this.nodeAt(x, y)
    this.hoverInfo = null
    if (this.hover) return true
    let best = 10 * 10
    // In a shape, its faint files and search results tell what they are.
    if (this.shape > .5) {
      best = 12 * 12
      for (const spot of this.hoverSpots) { const d = (spot.x - x) ** 2 + (spot.y - y) ** 2; if (d < best) { best = d; this.hoverInfo = spot } }
      return !!this.hoverInfo
    }
    for (const m of this.memory.motes.values()) {
      if (m.sx === undefined || m.sz! > .9) continue
      const d = (m.sx - x) ** 2 + (m.sy! - y) ** 2
      if (d < best) { best = d; this.hoverInfo = { x: m.sx, y: m.sy!, title: m.item.label, sub: `${m.item.kind} · ${tokenText(m.item.tokens)} tokens${m.item.chat ? ` · from ${m.item.chat}` : m.goal.c ? ' · compacted' : ''}` } }
    }
    for (const spot of this.fileSpots) { const d = (spot.x - x) ** 2 + (spot.y - y) ** 2; if (d < best) { best = d; this.hoverInfo = spot } }
    return !!this.hoverInfo
  }
  leave() { this.nearbyTask = null; this.hover = null; this.hoverInfo = null }

  // A file's text beside the map. `pinned` (from a click) stays until closed and replaces
  // what is showing; a new edit stands for a few seconds, longer the bigger it is, and
  // waits for anything already showing. The static overview shows only pinned text.
  showText(chain: MindNode[], change: FileChange, pinned: boolean) {
    if (!pinned && (this.preferences.motion === 'static' || this.caseOnly)) return
    const node = chain[chain.length - 1], lines = textLines(change), { added, removed } = changeCounts(lines)
    const what = change.mode === 'current' ? 'current file · read' : change.mode === 'page' ? 'what the agent took from the page' : change.mode === 'created' ? `created · ${added} lines` : change.mode === 'deleted' ? 'deleted' : `+${added} −${removed}`
    const notes = [what, change.failed && 'failed', change.estimated && 'from the step input, line numbers unknown', change.truncated && 'cut to the first 2000 lines', change.binary && 'not readable text'].filter(Boolean)
    const showing: TextShowing = {
      key: node.key, lines: change.binary ? [] : lines, title: `${change.tool ? `${change.tool} · ` : ''}${change.path}`, sub: notes.join(' · '),
      start: this.T, hold: pinned ? Infinity : clamp(4 + lines.length * .1, 5, 12), leave: null, pinned, scroll: 0, scrollGoal: 0, seen: new Map(),
      target: () => node.sx === undefined ? null : [node.sx, node.sy!],
    }
    if (pinned) { this.text = showing; return }
    this.textQueue = [...this.textQueue.filter(item => item.key !== showing.key), showing].slice(-3)
  }
  closeText() { if (this.text) { this.text.pinned = false; this.text.leave ??= this.T } }
  private textBox() {
    const narrow = this.w < 900
    const x = narrow ? 12 : this.textInset
    return narrow ? { x, y: 60, w: this.w - 24, h: this.h * .45 } : { x, y: 64, w: Math.min(this.w * .4, 640, this.w - x - 24), h: this.h - 214 }
  }
  // Where a point falls on the standing text: its close mark, the panel, or nothing.
  textHit(x: number, y: number): 'close' | 'panel' | null {
    if (!this.text || this.text.leave !== null) return null
    const r = textRect(this.text, this.textBox())
    if (x < r.x - 4 || x > r.x + r.w + 4 || y < r.y - 4 || y > r.y + r.h + 4) return null
    return this.text.pinned && x > r.x + r.w - 24 && y < r.y + 20 ? 'close' : 'panel'
  }
  scrollTextAt(x: number, y: number, delta: number) {
    if (!this.textHit(x, y)) return false
    scrollText(this.text!, this.textBox(), delta); this.textHover = this.T
    return true
  }
  private drawText(still: boolean) {
    if (!this.text && this.textQueue.length) { this.text = this.textQueue.shift()!; this.text.start = this.T }
    const s = this.text
    if (!!s !== this.textOpen) { this.textOpen = !!s; this.onText?.(this.textOpen) }
    if (!s) return
    // Read for as long as the pointer rests on it.
    if (this.T - this.textHover < .3) s.hold = Math.max(s.hold, this.T - s.start + 2)
    if (s.leave === null && this.T - s.start > s.hold) s.leave = this.T
    if (!drawTextHologram(this.actx, s, this.T, this.textBox(), this.reduced || still)) this.text = null
  }

  private thoughtLabels: { node: MindNode; x: number; y: number; w: number; h: number }[] = []
  nodeAt(x: number, y: number): MindNode | null {
    for (const label of this.thoughtLabels)
      if (x >= label.x && x <= label.x + label.w && y >= label.y && y <= label.y + label.h) return label.node
    let best: MindNode | null = null, bd = 18 * 18
    for (const node of this.graph.nodes.values()) {
      if (node === this.graph.root || node.sx === undefined) continue
      const d = (node.sx - x) ** 2 + (node.sy! - y) ** 2 - (node.sz! < 0 ? 30 : 0)
      if (d < bd) { bd = d; best = node }
    }
    return best
  }

  private edge(a: MindNode, b: MindNode): MindEdge {
    if (b.parent === a) return { a, b, lift: .07, jitter: b.jitter }
    const key = [a.key, b.key].sort().join('|'), known = this.graph.assoc.get(key)
    return { a, b, lift: known?.lift ?? .2, jitter: known?.jitter ?? b.jitter }
  }

  private resize() {
    const box = this.canvas.getBoundingClientRect()
    this.dpr = Math.min(2, devicePixelRatio || 1)
    this.w = Math.max(1, box.width); this.h = Math.max(1, box.height)
    for (const c of [this.canvas, this.overlay]) { c.width = Math.round(this.w * this.dpr); c.height = Math.round(this.h * this.dpr) }
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    this.cx = this.w / 2; this.cy = this.h * .46
    this.scale = Math.min(this.w, this.h * 1.05) * .32
    if (this.backdrop === 'clear') this.ctx.clearRect(0, 0, this.w, this.h)
    else { this.ctx.fillStyle = '#050302'; this.ctx.fillRect(0, 0, this.w, this.h) }
  }


  // Left drag orbits, middle drag pans.
  dragStart(x: number, y: number, pan = false) { this.drag = { x, y, moved: false, pan, at: performance.now() }; this.spinYaw = this.spinPitch = 0 }
  // Returns true while the pointer is steering rather than hovering.
  dragMove(x: number, y: number) {
    const d = this.drag
    if (!d) return false
    if (!d.moved && Math.hypot(x - d.x, y - d.y) < 4) return false
    const dx = x - d.x, dy = y - d.y, now = performance.now(), seconds = Math.max(.016, (now - d.at) / 1000)
    if (d.pan) {
      // Move the centre within the screen plane, so the map follows the pointer.
      const cyw = Math.cos(this.yaw), syw = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch)
      const k = 1 / (this.scale * this.zoom), right: V3 = [cyw, 0, syw], up: V3 = [syw * sp, cp, -cyw * sp]
      for (let i = 0; i < 3; i++) this.pan[i] -= (right[i] * dx - up[i] * dy) * k
    } else {
      const yaw = -dx * .008, pitch = -dy * .006
      this.yawGoal += yaw; this.pitchGoal = clamp(this.pitchGoal + pitch, -1.3, 1.3)
      // Remember how fast it was turning, so letting go keeps it gliding.
      this.spinYaw = this.spinYaw * .5 + yaw / seconds * .5; this.spinPitch = this.spinPitch * .5 + pitch / seconds * .5
    }
    d.x = x; d.y = y; d.at = now; d.moved = true; this.steeredAt = this.T
    return true
  }
  // Returns true when the gesture was a drag, so it does not also count as a click.
  dragEnd() {
    const d = this.drag
    // A pointer held still before release should not fling the view.
    if (!d || d.pan || performance.now() - d.at > 120) this.spinYaw = this.spinPitch = 0
    this.drag = null
    return !!d?.moved
  }
  zoomBy(delta: number) { this.zoomGoal = clamp(this.zoomGoal * Math.exp(-delta * .0012), .6, 4); this.steeredAt = this.T }
  focus(node: MindNode | null) {
    this.focused = node === this.graph.root ? null : node
    this.pan = [0, 0, 0]
    if (this.focused) { this.zoomGoal = Math.max(this.zoomGoal, 2); this.steeredAt = this.T }
    else { this.zoomGoal = 1; this.steeredAt = -99 }
  }
  // Without input for this long, the camera lets go and follows the activity again.
  get steering() { return !!this.drag || this.T - this.steeredAt < IDLE_RETURN }

  private proj(x: number, y: number, z: number) {
    x -= this.pivot[0]; y -= this.pivot[1]; z -= this.pivot[2]
    const cyw = Math.cos(this.yaw), syw = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch)
    const x1 = x * cyw + z * syw, z1 = -x * syw + z * cyw, y1 = y * cp - z1 * sp, z2 = y * sp + z1 * cp
    this.PS = FOV / (FOV + z2); this.PX = this.cx + x1 * this.PS * this.scale * this.zoom; this.PY = this.cy - y1 * this.PS * this.scale * this.zoom; this.PZ = z2
  }
  private prominence(node: MindNode) {
    return this.baseProminence(node) * this.liveFade(node)
  }
  private baseProminence(node: MindNode) {
    if (node === this.focused || node === this.hover || this.inspectingTask(node)) return 1
    if (node.kind === 'thought' && !this.graph.recentThought(node)) return .055
    if ((!node.finishedAt || Date.now() - node.finishedAt > FINISH_SHOW * 1000) && node.status !== 'failed' && node.status !== 'running' && (node.compacted || node.actorId && node.status === 'completed')) return .17
    return this.graph.prominence(node) * (this.detailLevel === 'systems' && node !== this.liveTarget() && node.status !== 'running' && node.status !== 'failed' ? .3 : 1)
  }

  private depthA(z: number) { return .22 + .78 * clamp((1.6 - z) / 3.2, 0, 1) }
  private get glowLevel() { return this.preferences.glow / 100 * planGlow(this.fill) }
  private dot(img: HTMLCanvasElement, x: number, y: number, s: number, a: number, on = this.ctx) {
    const m = toneMix(), green = m > 0 ? this.greens.get(img) : undefined
    if (green) { if (m < 1) { on.globalAlpha = a * (1 - m) * this.glowLevel; on.drawImage(img, x - s / 2, y - s / 2, s, s) } img = green; a *= m }
    on.globalAlpha = a * this.glowLevel; on.drawImage(img, x - s / 2, y - s / 2, s, s)
  }

  // A curve that bows outward from the core, recomputed every frame because nodes drift.
  private bez(e: MindEdge, t: number) {
    const a = e.a.p, b = e.b.p, m: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
    const len = Math.hypot(...m) || 1, reach = Math.max(len + e.lift, (this.graph.radius(e.a.depth) + this.graph.radius(e.b.depth)) / 2 + e.lift) / len
    const c = [m[0] * reach + e.jitter[0] * .06, m[1] * reach + e.jitter[1] * .06, m[2] * reach + e.jitter[2] * .06], n = 1 - t, out = this.tmp
    // In the file tree, paths follow the tree's own filaments.
    if (this.shape && this.archive?.kind === 'archive') {
      const k = smooth(this.shape), f = filament(a, b, t, this.tmp2)
      for (let i = 0; i < 3; i++) out[i] = (n * n * a[i] + 2 * n * t * c[i] + t * t * b[i]) * (1 - k) + f[i] * k
      return out
    }
    // On the web, paths arc up over the threads instead of bowing out from the core.
    if (this.shape) {
      const k = smooth(this.shape), up = m[1] + .1 + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * .25
      c[0] += (m[0] - c[0]) * k; c[1] += (up - c[1]) * k; c[2] += (m[2] - c[2]) * k
    }
    for (let i = 0; i < 3; i++) out[i] = n * n * a[i] + 2 * n * t * c[i] + t * t * b[i]
    const fk = FIBRE * (1 - smooth(this.shape))
    if (fk > 0) { const f = filament(a, b, t, this.tmp2); for (let i = 0; i < 3; i++) out[i] += (f[i] - out[i]) * fk }
    return out
  }
  private strokeEdge(e: MindEdge, upto: number, width: number, color: string, dash?: number[]) {
    const steps = 16, end = Math.max(1, Math.ceil(steps * upto)), ctx = this.ctx
    ctx.beginPath()
    for (let i = 0; i <= end; i++) { const p = this.bez(e, Math.min(i / steps, upto)); this.proj(p[0], p[1], p[2]); if (i) ctx.lineTo(this.PX, this.PY); else ctx.moveTo(this.PX, this.PY) }
    ctx.setLineDash(dash || []); ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke(); ctx.setLineDash([])
  }
  private intensity(tr: Trace) {
    const life = this.T - tr.start
    let k = life > tr.hold ? 1 - (life - tr.hold) / 3 : 1
    if (tr.fadeAt !== null) k = Math.min(k, 1 - (this.T - tr.fadeAt) / 1.2)
    return clamp(k, 0, 1)
  }

  private frame = (ms: number) => {
    const now = ms / 1000
    if ((this.calm() || this.preferences.motion === 'static' && !this.steering) && now - this.last < 1 / IDLE_FPS) { this.raf = requestAnimationFrame(this.frame); return }
    const dt = Math.min(.1, now - this.last), ctx = this.ctx, graph = this.graph
    this.last = now; this.T += dt
    const still = this.preferences.motion === 'static', motion = still ? 0 : this.reduced ? .25 : 1
    this.visualTime += dt * motion
    graph.inspectingTask = this.nearbyTask || this.taskOf(this.hover) || this.taskOf(this.focused)
    this.stepArchive(dt)
    graph.step(still ? 1 : dt)
    this.memory.step(still ? 1 : dt)

    this.queueClock -= dt
    if (this.queue.length && this.queueClock <= 0) {
      const next = this.queue.shift()!
      this.trace(next.chain, next.note, HOLD, next.actor)
      this.queueClock = this.queue.length > 6 ? .08 : .35
    }

    // Camera: yours while you steer; after a quiet spell it eases back to its own steady orbit.
    // The orbit ignores what the view shows: traces, the file tree and the web never turn it.
    if (this.focused && !graph.nodes.has(this.focused.key)) this.focus(null)
    if (!this.steering && this.steeredAt > -99) this.focus(null)
    const look = smooth(this.shape), base: V3 = this.focused ? this.focused.p : [0, 0, 0], ease = still ? 1 : Math.min(1, dt * 2.2)
    for (let i = 0; i < 3; i++) this.pivot[i] += (base[i] + this.pan[i] - this.pivot[i]) * ease
    this.zoom += (this.zoomGoal - this.zoom) * ease
    if (this.detailLevel !== this.lastDetail) { this.lastDetail = this.detailLevel; this.onDetail?.(this.detailLevel) }
    if (this.steering) {
      if (!this.drag) {
        const decay = Math.exp(-dt * 3.2)
        this.yawGoal += this.spinYaw * dt; this.pitchGoal = clamp(this.pitchGoal + this.spinPitch * dt, -1.3, 1.3)
        this.spinYaw *= decay; this.spinPitch *= decay
      }
      const turn = Math.min(1, dt * 4.5)
      this.yaw += (this.yawGoal - this.yaw) * turn; this.pitch += (this.pitchGoal - this.pitch) * turn
    } else if (!still) {
      // One slow orbit with a gentle tilt, the same in every shape and whatever the agent does.
      this.yaw += dt * (this.reduced ? .02 : .07)
      this.pitch += (.3 + Math.sin(this.visualTime * .17) * .08 - this.pitch) * Math.min(1, dt)
    }
    // The automatic camera keeps the goals in step, so grabbing it never jumps.
    if (!this.steering) { this.yawGoal = this.yaw; this.pitchGoal = this.pitch; this.spinYaw = this.spinPitch = 0 }

    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1
    if (this.coreOnly || this.backdrop === 'clear' && (this.reduced || still)) ctx.clearRect(0, 0, this.w, this.h)
    else if (this.backdrop === 'clear') {
      // Trails fade toward transparent, so the themed backdrop behind the canvas shows through.
      ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(0, 0, this.w, this.h)
      ctx.globalCompositeOperation = 'source-over'
    } else { ctx.fillStyle = this.reduced || still ? '#050302' : 'rgba(5,3,2,.3)'; ctx.fillRect(0, 0, this.w, this.h) }
    ctx.globalCompositeOperation = 'lighter'
    this.moodFade = still ? 1 : Math.min(1, this.moodFade + dt / .8)
    if (still) this.fill = this.fillGoal
    // Set before anything is drawn: tint() and dot() read the mix for the whole frame.
    this.toneLevel = still ? +this.toned : clamp(this.toneLevel + (this.toned ? 1 : -1) * dt / .8, 0, 1); setToneMix(this.toneLevel)
    const amberMood = (css: string, of: (typeof moods)[MindMood]) => of.glow === amber ? tint(css) : css
    const mood = moods[this.mood], before = moods[this.lastMood], fade = this.moodFade
    const thinking = this.quietSince !== null
    const busyGoal = this.mood === 'working' || thinking ? 1 : this.mood === 'waiting' || this.mood === 'failed' ? .3 : 0
    const hushGoal = thinking && (Date.now() - this.quietSince!) / 1000 > QUIET_AFTER ? 1 : 0
    this.hush += (hushGoal - this.hush) * Math.min(1, still ? 1 : dt * .7)
    this.busy += (busyGoal - this.busy) * Math.min(1, still ? 1 : dt * .9)
    this.ringTurn += dt * motion * (RING_IDLE + this.busy * (RING_BUSY - RING_IDLE))
    // Working, the amber leans toward gold and back; it never leans toward red, which means failure.
    const hue = this.mood === 'working' || this.mood === 'idle' ? this.busy * HUE_DRIFT * (.35 + .65 * Math.sin(this.visualTime * .5)) : 0
    // Working, the core itself breathes: its particles swell out and draw in. The glow stays steady.
    // Thinking in silence, the breath slows and deepens so the swarm spills well past the glow.
    // The lava lamp (`liquid`) is the thinking look while working: there the amber bodies are the
    // core, so the breath, its ripples, the glass shell and the big glow fade out as it eases in.
    const liquid = this.hush * (this.mood === 'working' && !still ? 1 : 0)
    const round = Math.floor(this.breathPhase / TAU)
    this.breathPhase += dt * motion * (RATE_BUSY + (RATE_QUIET - RATE_BUSY) * this.hush)
    if (Math.floor(this.breathPhase / TAU) > round && this.hush > .3 && liquid < .3 && !still) this.ripples.push(this.visualTime)
    const inhale = 1 + Math.sin(this.breathPhase) * this.busy * (BREATH + (DEEP_BREATH - BREATH) * this.hush) * (1 - liquid)
    // The haze belongs to the core, so it moves and scales with your camera.
    this.proj(0, 0, 0)
    const shrink = 1 - .45 * look, hazeX = this.PX, hazeY = this.PY, hazeSize = this.scale * 3.4 * this.zoom * this.PS * shrink
    const hazeA = 1 - .75 * liquid
    if (Math.abs(hue) > .3) ctx.filter = `hue-rotate(${hue.toFixed(1)}deg)`
    if (fade < 1) this.dot(this.sprites.get(before.haze)!, hazeX, hazeY, hazeSize, before.hazeA * (1 - fade) * hazeA)
    this.dot(this.sprites.get(mood.haze)!, hazeX, hazeY, hazeSize, mood.hazeA * fade * hazeA)
    ctx.filter = 'none'

    if (this.shell > .01) {
      if (!this.coreOnly && this.memory.motes.size) drawContextGlass(ctx, this.projectOptics, this.glowLevel * this.shell * (this.detailLevel === 'systems' ? .15 : 1) * (this.graph.architecture ? .07 : .35 - .25 * this.busy))
      if (!this.coreOnly && this.detailLevel !== 'systems') this.drawBands()
      this.drawMemory(shrink, liquid)
    }
    const caseOn = this.caseOn, caseOnly = this.caseOnly
    if (!this.coreOnly) {
    const lit = this.drawRings(amberMood(mood.ring, mood))

    // The standing web: the tree, plus dashed arcs from each prompt to what it touched.
    // Files that were only read stay faint; changed files burn solid.
    for (const node of graph.nodes.values()) {
      if (!node.parent || node.kind === 'stage' || (node.kind === 'case' ? !caseOn : caseOnly)) continue
      if (!this.visibleNode(node)) continue
      this.proj(...node.p)
      const faint = this.prominence(node) * (node.kind === 'file' && !node.edited ? .5 : 1)
      // App links (MCP) are teal and dashed so they read as a connection, not a place.
      const app = node.kind === 'mcp'
      const orbitOwner = graph.inspectingTask && node.taskOrbits?.has(graph.inspectingTask) ? graph.inspectingTask : node.kind === 'thought' ? node.taskCore : undefined
      const parent = this.archive?.taskParents?.get(node.key) || (!graph.architecture && !look && orbitOwner) || node.parent
      if (parent.compacted && !this.visibleNode(parent)) continue
      this.strokeEdge({ a: parent, b: node, lift: .07, jitter: node.jitter }, 1, app ? .9 : .7, app ? `rgba(0,255,220,${.22 * this.prominence(node) * this.depthA(this.PZ) * (1 - .85 * look)})` : tint(`rgba(255,122,0,${.13 * faint * this.depthA(this.PZ) * (1 - .85 * look)})`), app ? [6, 4] : undefined)
    }
    if (!caseOnly) for (const e of graph.assoc.values()) { if (!this.visibleNode(e.a) || !this.visibleNode(e.b)) continue; this.proj(...e.b.p); this.strokeEdge(e, 1, .8, tint(`rgba(255,150,20,${.09 * Math.min(this.prominence(e.a), this.prominence(e.b)) * this.depthA(this.PZ) * (1 - .85 * look)})`), [2, 5]) }
    this.drawDependencies()
    const completedFiles = graph.completedFiles
    for (const node of graph.nodes.values()) {
      if (node === graph.root) continue
      // A case's findings exist only while its shape stands.
      if (node.kind === 'case' ? !caseOn : caseOnly) { node.sx = undefined; continue }
      if (!this.visibleNode(node)) { node.sx = undefined; continue }
      this.proj(...node.p)
      // Stages draw as crystals of their own; they only need a place to be hovered.
      if (node.kind === 'stage') { node.sx = this.PX; node.sy = this.PY; node.sz = this.PZ; continue }
      const read = node.kind === 'file' && !node.edited, depth = this.depthA(this.PZ)
      // Nodes the agent keeps coming back to grow and brighten: x1.2 at 2 visits, up to x1.8 at 16.
      const grow = node.kind === 'cluster' || node.kind === 'folder' ? 1 : 1 + Math.min(1, Math.log2(Math.max(1, node.visits)) / 4) * .8
      const tw = .6 + .4 * Math.sin(this.visualTime * 2 + node.twinkle), size = (node.kind === 'cluster' ? 15 : node.kind === 'folder' || node.edited ? 12 : read ? 7 : 9) * grow
      this.dot(this.glow, this.PX, this.PY, size * this.PS, (.35 + .4 * tw) * depth * this.prominence(node) * (read ? .45 + .25 * (grow - 1) : 1))
      if (node.edited) this.dot(this.glow, this.PX, this.PY, 5 * this.PS * grow, .9 * depth * this.prominence(node))
      node.sx = this.PX; node.sy = this.PY; node.sz = this.PZ
      if (completedFiles.has(node.key)) drawCompletedCrystal(ctx, this.PX, this.PY, this.scale * this.zoom * this.PS, this.glowLevel * depth * this.prominence(node))
    }

    this.drawSystems()
    this.drawArchiveMarkers(lit)
    drawAgentConstellations(ctx, this.projectOptics, [...graph.nodes.values()].filter(node => !!node.actorId && !caseOnly && !this.quietHelper(node)), this.visualTime, this.glowLevel, this.preferences.motion !== 'static', node => this.prominence(node) * (this.archive?.taskParents && !this.inspectingTask(node) ? .22 : 1))
    const stages = [...graph.nodes.values()].filter(node => node.kind === 'stage' && !caseOnly && this.visibleNode(node)), working = stages.find(node => node.status === 'running')
    // The running stage reaches out to the last places its steps touched.
    const touched = working ? [...new Set(working.eventIds!.map(id => graph.nodeFor(id)).filter((node): node is MindNode => !!node && node !== graph.root))].slice(-12) : []
    if (stages.length) drawStages(ctx, this.projectOptics, stages, touched, this.visualTime, this.glowLevel, still ? Number.MAX_SAFE_INTEGER : Date.now())
    this.drawLoops()
    }
    const opticalColor = this.mood === 'failed' ? '255,90,100' : this.mood === 'waiting' ? '110,235,255' : tint('255,190,80')
    const stretch = 1 + liquid * .13 * Math.sin(this.visualTime * .3)
    const liquidProject: Project = point => this.projectOptics([point[0] / stretch, point[1] * stretch, point[2] / stretch])
    // The glass shell is wider than the swarm; in the lava lamp it would read as a big sphere.
    if (liquid < .99) drawCoreGlass(ctx, liquidProject, this.visualTime, this.glowLevel * (this.graph.architecture ? .25 : .65 - .35 * this.busy) * (this.mood === 'stopped' ? .45 : 1) * (1 - .6 * look) * (1 - liquid), opticalColor)

    this.proj(0, 0, 0)
    const liquidRadius = this.scale * this.zoom * this.PS * .33 * shrink
    ctx.save(); ctx.globalCompositeOperation = 'lighter'
    liquidContours(ctx, this.PX, this.PY, liquidRadius, this.visualTime, tint('rgb(255,177,60)'), liquid * .27 * this.glowLevel)
    ctx.restore()

    // A path still travelling counts as work even if the chat has gone quiet.
    const travelling = this.traces.some(tr => this.intensity(tr) > .5 && this.T - tr.start < HOP * tr.edges.length + .6)
    const breath = travelling && this.mood === 'idle' ? moods.working : mood, coreGlow = this.sprites.get(mood.glow)!
    for (const [index, c] of this.core.entries()) {
      c.ph += c.w * dt * motion * (travelling ? Math.max(mood.speed, moods.working.speed) : mood.speed)
      const co = Math.cos(c.ph) * c.r * inhale * shrink, si = Math.sin(c.ph) * c.r * inhale * shrink
      const x = c.u[0] * co + c.v[0] * si, y = c.u[1] * co + c.v[1] * si, z = c.u[2] * co + c.v[2] * si
      // During a quiet working spell, the existing swarm gathers into
      // slowly exchanging, translucent clouds. This is ambient motion, not
      // a visualization of the agent's reasoning. The breath fades out as they gather.
      this.proj(...coreFlow(x, y, z, index, this.visualTime, shrink, liquid))
      const a = this.depthA(this.PZ) * .7
      if (c.px !== null && !this.reduced && !still) { ctx.globalAlpha = a; ctx.beginPath(); ctx.moveTo(c.px, c.py!); ctx.lineTo(this.PX, this.PY); ctx.lineWidth = c.s * .5; ctx.strokeStyle = amberMood(mood.stroke, mood); ctx.stroke() }
      this.dot(coreGlow, this.PX, this.PY, c.s * 3, a * .5)
      c.px = this.PX; c.py = this.PY
    }
    this.proj(0, 0, 0)
    const wave = Math.sin(this.visualTime * breath.rate), heart = this.scale * this.zoom * this.PS * (breath.size + wave * breath.swell) * shrink
    if (Math.abs(hue) > .3) ctx.filter = `hue-rotate(${hue.toFixed(1)}deg)`
    // In the lava lamp the big glow fades to a faint halo so the amber bodies are the core.
    const heartA = 1 - .85 * liquid
    ctx.save(); ctx.translate(this.PX, this.PY); ctx.scale(1 / stretch, stretch); ctx.translate(-this.PX, -this.PY)
    if (fade < 1) this.dot(this.sprites.get(before.glow)!, this.PX, this.PY, heart, before.alpha * (1 - fade) * heartA)
    // The black hole alone shows the plan spent; dimming the glow as well would count it twice.
    this.dot(coreGlow, this.PX, this.PY, heart, (breath.alpha + (this.mood === 'idle' ? wave * .1 : 0)) * fade * heartA)
    ctx.restore()
    ctx.filter = 'none'
    this.drawRipples(liquid)
    this.drawHorizon(dt, shrink, stretch, liquid, liquidRadius)
    if (this.coreOnly) {
      // Fade the halo to actual alpha zero; no rectangular tint over other apps.
      ctx.globalCompositeOperation = 'destination-in'; ctx.globalAlpha = 1
      const radius = Math.min(this.w, this.h) * .49
      const mask = ctx.createRadialGradient(this.w / 2, this.h * .46, radius * .4, this.w / 2, this.h * .46, radius)
      mask.addColorStop(0, '#000'); mask.addColorStop(1, 'transparent')
      ctx.fillStyle = mask; ctx.fillRect(0, 0, this.w, this.h)
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1
      this.raf = requestAnimationFrame(this.frame)
      return
    }

    this.traces = this.traces.filter(tr => this.intensity(tr) > 0 && tr.chain.every(node => node === graph.root || graph.nodes.has(node.key)) && (!caseOnly || tr.chain[tr.chain.length - 1].kind === 'case'))
    // Not every line is equal: the newest trace burns brightest and older ones recede, each with
    // its own strength, and each path thins from its trunk at the core toward its tip.
    this.traces.forEach((tr, index) => {
      const rank = this.traces.length - 1 - index, w = tr.strength * (TRACE_FLOOR + (1 - TRACE_FLOOR) * TRACE_DECAY ** rank)
      const k = this.intensity(tr), life = this.T - tr.start, arrive = tr.edges.length * HOP, target = tr.chain[tr.chain.length - 1]
      // A step through an MCP app travels as a teal dashed line with packets running along it.
      const app = !!target.mcp, head = app ? this.sprites.get(cyan)! : this.glow
      tr.edges.forEach((e, i) => {
        const prog = clamp((life - i * HOP) / HOP, 0, 1)
        if (!prog) return
        const taper = 1 - .4 * i / tr.edges.length, kw = k * w
        this.strokeEdge(e, prog, (2 + 4 * w) * taper, app ? `rgba(0,230,205,${.1 * kw})` : tint(`rgba(255,100,0,${.1 * kw})`))
        this.strokeEdge(e, prog, (app ? 1.6 : .6 + 1.2 * w) * taper, app ? `rgba(120,255,240,${.85 * kw})` : tint(`rgba(255,214,110,${(.3 + .6 * w) * k})`), app ? [7, 5] : undefined)
        if (app && prog >= 1) for (let j = 0; j < 3; j++) {
          const p = this.bez(e, (this.visualTime * .7 + j / 3 + i * .17) % 1); this.proj(p[0], p[1], p[2]); this.dot(head, this.PX, this.PY, 12, k * .9)
        }
        if (prog < 1) { const p = this.bez(e, prog); this.proj(p[0], p[1], p[2]); this.dot(head, this.PX, this.PY, 18 + 16 * w, k) }
      })
      let i = 0
      for (const other of target.related) {
        const prog = clamp((life - arrive - .2 - i++ * .1) / .5, 0, 1)
        if (!prog) continue
        this.strokeEdge(this.edge(target, other), prog, 1.1, tint(`rgba(255,176,50,${.5 * k * w})`), [4, 4])
      }
      tr.chain.forEach((node, i) => {
        if (!i || life < i * HOP) return
        this.proj(...node.p)
        this.dot(this.glow, this.PX, this.PY, (node === target ? 40 : 20) * clamp(1.6 - (life - i * HOP) * 2, 1, 1.6) * this.PS, k * (.4 + .6 * w))
      })
      if (life > arrive && !tr.burst) {
        tr.burst = true
        for (let s = 0; s < Math.round((this.reduced ? 16 : 40) * w); s++) {
          const v = norm([rand(-1, 1), rand(-1, 1), rand(-1, 1)]), sp = rand(.05, .35)
          this.sparks.push({ p: [...target.p] as V3, v: [v[0] * sp, v[1] * sp, v[2] * sp], life: rand(.6, 1.4), age: 0 })
        }
      }
      if (life > arrive && tr.fadeAt === null && Math.random() < dt * (this.reduced ? 6 : 26) * w)
        this.signals.push({ tr, u: 0, sp: rand(2.4, 4.2), j: [rand(-1, 1), rand(-1, 1), rand(-1, 1)], ph: rand(TAU), px: null, py: null })
    })

    this.signals = this.signals.filter(s => s.u < s.tr.edges.length && this.traces.includes(s.tr))
    for (const s of this.signals) {
      s.u += s.sp * dt
      const i = Math.min(s.tr.edges.length - 1, Math.floor(s.u)), p = this.bez(s.tr.edges[i], s.u - i), wob = Math.sin(s.u * 3 + s.ph) * .025, k = this.intensity(s.tr)
      this.proj(p[0] + s.j[0] * wob, p[1] + s.j[1] * wob, p[2] + s.j[2] * wob)
      if (s.px !== null) { ctx.globalAlpha = k; ctx.beginPath(); ctx.moveTo(s.px, s.py!); ctx.lineTo(this.PX, this.PY); ctx.lineWidth = 1.4; ctx.strokeStyle = tint('rgba(255,220,120,.9)'); ctx.stroke() }
      this.dot(this.glow, this.PX, this.PY, 9, k * .9)
      s.px = this.PX; s.py = this.PY
    }
    this.sparks = this.sparks.filter(s => (s.age += dt) < s.life)
    for (const s of this.sparks) {
      for (let i = 0; i < 3; i++) s.p[i] += s.v[i] * dt
      this.proj(...s.p); this.dot(this.glow, this.PX, this.PY, 7, (1 - s.age / s.life) * .9)
    }
    this.drawSignal()

    // Labels go on the overlay, which is cleared each frame, so the motion trails never smear text.
    ctx.globalCompositeOperation = 'source-over'
    this.actx.setTransform(1, 0, 0, 1, 0, 0); this.actx.clearRect(0, 0, this.overlay.width, this.overlay.height); this.actx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    this.drawSatellites(dt)
    this.drawText(still)
    this.badges()
    this.satelliteLabels()
    this.agentLabels()
    this.stageLabels()
    this.systemLabels()
    this.detailLabels()
    this.roomLabels()
    this.thinkingLabel()
    this.loopLabels()
    this.flagMarks()
    const g = this.actx, labelled = this.traces.slice(-4), newestTrace = labelled[labelled.length - 1]
    for (const tr of labelled) {
      const k = this.intensity(tr), life = this.T - tr.start, target = tr.chain[tr.chain.length - 1], newest = tr === newestTrace
      tr.chain.forEach((node, i) => {
        // Older traces keep only a short end label so a burst of tool calls stays legible.
        // A case's hubs already carry their names.
        if (!i || life < i * HOP || (!newest && node !== target) || node.finding?.hub) return
        this.label(g, node, k * clamp((life - i * HOP) * 4, 0, 1) * (newest ? 1 : .55), newest && node === target ? 'big' : '', newest ? tr.notes.get(node) : undefined)
      })
    }
    if (this.hover && !this.traces.some(tr => tr.chain.includes(this.hover!) && this.intensity(tr) > .3)) this.label(g, this.hover, .95, 'hover')
    this.drawThoughts(g)
    if (this.hoverInfo) this.tag(g, this.hoverInfo)
    ctx.globalAlpha = 1; this.actx.globalAlpha = 1
    this.raf = requestAnimationFrame(this.frame)
  }


  // Each silent breath sends a thin wave out of the core to the inner ring, fading as it goes.
  // The lava lamp fades any ripple still travelling, so none expands around the bodies.
  private drawRipples(liquid: number) {
    this.ripples = this.ripples.filter(born => this.visualTime - born < RIPPLE_LIFE)
    if (!this.ripples.length || liquid > .99) return
    const ctx = this.ctx, unit = this.scale * this.zoom
    this.proj(0, 0, 0)
    for (const born of this.ripples) {
      const u = (this.visualTime - born) / RIPPLE_LIFE, r = unit * this.PS * (.22 + .5 * (1 - (1 - u) ** 2))
      ctx.globalAlpha = (1 - u) ** 1.5 * .55 * Math.max(.3, this.hush) * (1 - liquid)
      ctx.beginPath(); ctx.arc(this.PX, this.PY, r, 0, TAU)
      ctx.lineWidth = 1.2 + 2 * (1 - u); ctx.strokeStyle = tint('rgba(255,190,70,.9)'); ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  // A step that keeps failing gets a red arrow circling its node; once a try passes,
  // the arrow stops and turns amber. Red stays for failure only.
  private loopNodes() {
    return this.loops.map(loop => ({ loop, node: this.graph.nodeFor(loop.eventIds[loop.eventIds.length - 1]) })).filter((item): item is { loop: Loop; node: MindNode } => !!item.node && item.node.sx !== undefined)
  }
  private drawLoops() {
    const ctx = this.ctx
    for (const { loop, node } of this.loopNodes()) {
      const r = (16 + 3 * Math.min(loop.failures, 6)) * this.PS, spin = loop.recovered ? -1.2 : -this.visualTime * 2.2
      const a = this.depthA(node.sz!) * (loop.recovered ? .5 : .9), color = loop.recovered ? tint('255,170,40') : '255,50,70'
      ctx.globalAlpha = a; ctx.strokeStyle = `rgba(${color},.95)`; ctx.lineWidth = 1.8
      ctx.beginPath(); ctx.arc(node.sx!, node.sy!, r, spin, spin + TAU * .8); ctx.stroke()
      const end = spin + TAU * .8, tx = node.sx! + Math.cos(end) * r, ty = node.sy! + Math.sin(end) * r, d = end + Math.PI / 2
      ctx.beginPath(); ctx.moveTo(tx + Math.cos(d) * 6, ty + Math.sin(d) * 6)
      ctx.lineTo(tx + Math.cos(d + 2.5) * 6, ty + Math.sin(d + 2.5) * 6); ctx.lineTo(tx + Math.cos(d - 2.5) * 6, ty + Math.sin(d - 2.5) * 6)
      ctx.closePath(); ctx.fillStyle = `rgba(${color},.95)`; ctx.fill()
    }
    ctx.globalAlpha = 1
  }
  // Safeguard: a step out of the ordinary gets a yellow warning triangle on its node,
  // filled and pulsing when serious. The shape, not only the colour, sets it apart.
  private flagged() {
    const out = new Map<MindNode, { level: string; why: string }>()
    for (const event of this.graph.events.values()) {
      const flag = event.flags?.find(item => item.level === 'serious') || event.flags?.find(item => item.level === 'warning')
      const node = flag && this.graph.nodeFor(event.id)
      if (!node || node.sx === undefined || node === this.graph.root) continue
      if (!out.has(node) || flag.level === 'serious') out.set(node, flag)
    }
    return out
  }
  private flagMarks() {
    const g = this.actx
    g.textAlign = 'center'; g.textBaseline = 'middle'
    for (const [node, flag] of this.flagged()) {
      const serious = flag.level === 'serious', s = (serious ? 9 : 7) * (serious ? 1 + .15 * Math.sin(this.visualTime * 4) : 1), x = node.sx! + 13, y = node.sy! - 13
      g.globalAlpha = this.depthA(node.sz!)
      g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s * 1.1, y + s * .8); g.lineTo(x - s * 1.1, y + s * .8); g.closePath()
      g.fillStyle = serious ? 'rgb(255,240,40)' : 'rgba(20,14,4,.85)'; g.fill()
      g.lineWidth = 1.5; g.strokeStyle = 'rgb(255,240,40)'; g.stroke()
      g.font = `700 ${serious ? 10 : 8}px Inter, sans-serif`; g.fillStyle = serious ? '#1a1204' : 'rgb(255,240,40)'; g.fillText('!', x, y + s * .25)
      if (node === this.hover || serious) { g.font = `600 ${this.preferences.labels - 2}px Inter, sans-serif`; g.fillStyle = 'rgb(255,240,40)'; g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 5; g.fillText(flag.why.length > 60 ? `${flag.why.slice(0, 59)}…` : flag.why, x, y - s - 9); g.shadowBlur = 0 }
    }
    g.globalAlpha = 1
  }
  private loopLabels() {
    const g = this.actx
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${this.preferences.labels - 1}px Inter, sans-serif`
    g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 5
    for (const { loop, node } of this.loopNodes()) {
      g.globalAlpha = this.depthA(node.sz!) * (loop.recovered ? .7 : 1)
      g.fillStyle = loop.recovered ? tint('rgb(255,214,110)') : '#ff5c70'
      g.fillText(loop.recovered ? `passed after ${loop.failures + 1} tries` : `failed ${loop.failures}× in a row`, node.sx!, node.sy! + (22 + 3 * Math.min(loop.failures, 6)) * this.PS + 10)
    }
    g.shadowBlur = 0; g.globalAlpha = 1
  }

  // Under the core, how long the agent has been thinking without a new step.
  private thinkingLabel() {
    if (this.hush < .05 || this.quietSince === null) return
    const g = this.actx, s = Math.max(0, Math.round((Date.now() - this.quietSince) / 1000))
    this.proj(0, 0, 0)
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.globalAlpha = .85 * this.hush
    g.font = `600 ${this.preferences.labels}px Inter, sans-serif`; g.fillStyle = tint('rgb(255,214,110)')
    g.shadowColor = 'rgba(0,0,0,.8)'; g.shadowBlur = 6
    g.fillText(`${this.codex ? 'working' : 'thinking'} · ${s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}`, this.PX, this.PY + Math.max(34, this.scale * this.zoom * this.PS * .34))
    g.shadowBlur = 0; g.globalAlpha = 1
  }

  private drawBands() {
    const ctx = this.ctx, spin = this.visualTime * SPIN
    ctx.beginPath()
    for (const lat of BAND_LATS) {
      const cl = Math.cos(lat), y = Math.sin(lat) * 1.36
      for (let i = 0; i < 120; i++) {
        const lon = i / 120 * TAU + spin
        this.proj(cl * Math.sin(lon) * 1.36, y, cl * Math.cos(lon) * 1.36)
        if (this.PZ < .6) ctx.rect(this.PX, this.PY, 1, 1)
      }
    }
    ctx.globalAlpha = this.shell; ctx.fillStyle = tint('rgba(255,130,10,.16)'); ctx.fill()
  }

  // Live context: streaks on their kind's band, the newest brightest, each new
  // one flaring as it arrives. Compacted context: violet dots inside, by layer.
  private drawMemory(coreScale: number, liquid: number) {
    const ctx = this.ctx, motes = [...this.memory.motes.values()], total = motes.length || 1, spin = this.visualTime * SPIN
    const live: number[][] = [[], [], [], []], old: number[][] = [[], [], []]
    motes.forEach((m, rank) => {
      if (this.coreOnly && m.c < .5) return
      const lon = m.lon + spin, cl = Math.cos(m.lat), y = Math.sin(m.lat) * m.r
      // Compacted layers follow the core through the file-tree morph.
      const scale = 1 + (.36 * coreScale - 1) * m.c
      this.proj(...coreFlow(cl * Math.sin(lon) * m.r * scale, y * scale, cl * Math.cos(lon) * m.r * scale,
        rank, this.visualTime, coreScale, liquid * m.c))
      const depth = this.depthA(this.PZ)
      if (m.c > .5) {
        const size = 1.6 + Math.min(2.4, Math.sqrt(m.item.tokens) / 35)
        old[clamp((depth * 3) | 0, 0, 2)].push(this.PX - size / 2, this.PY - size / 2, size)
        m.sx = this.PX; m.sy = this.PY; m.sz = this.PZ
        return
      }
      const a = (.35 + .65 * Math.sqrt(rank / total)) * depth, bucket = live[clamp((a * 4) | 0, 0, 3)]
      // Long streaks bend with the sphere, so they are drawn in short pieces.
      const pieces = Math.max(1, Math.ceil(m.len / .12))
      let x0 = this.PX, y0 = this.PY
      for (let i = 1; i <= pieces; i++) {
        const l = lon + m.len * i / pieces
        this.proj(cl * Math.sin(l) * m.r, y, cl * Math.cos(l) * m.r)
        bucket.push(x0, y0, this.PX, this.PY); x0 = this.PX; y0 = this.PY
        if (i === Math.ceil(pieces / 2)) { m.sx = this.PX; m.sy = this.PY; m.sz = this.PZ }
      }
      const age = this.T - m.born
      if (this.preferences.motion !== 'static' && age < 2) this.dot(this.glow, this.PX, this.PY, 22 * this.PS, (1 - age / 2) * depth * this.shell)
    })
    ctx.globalAlpha = this.shell * (this.detailLevel === 'systems' ? .15 : 1) * (this.graph.architecture ? .08 : .45 - .3 * this.busy); ctx.lineWidth = 1.3
    live.forEach((b, i) => {
      ctx.beginPath()
      for (let j = 0; j < b.length; j += 4) { ctx.moveTo(b[j], b[j + 1]); ctx.lineTo(b[j + 2], b[j + 3]) }
      // Brighter streaks stay saturated instead of paling, and the newest carry a soft halo.
      ctx.strokeStyle = `rgba(255,${112 + i * 24},${i * 12},${.16 + i * .14})`; ctx.stroke()
      if (i > 1) { ctx.lineWidth = 4; ctx.strokeStyle = `rgba(255,${100 + i * 18},0,${.03 + (i - 2) * .03})`; ctx.stroke(); ctx.lineWidth = 1.3 }
    })
    // Activity without its own memory item (folders, helper steps and thoughts)
    // still leaves a point in the compacted sphere.
    const archived = this.graph.archivedNodes, radius = CORE_R * .85 * coreScale
    archived.forEach((node, index) => {
      const y = 1 - 2 * (index + .5) / archived.length, angle = index * 2.399963 + spin
      const x = Math.sqrt(1 - y * y) * Math.sin(angle)
      this.proj(...coreFlow(x * radius, y * radius, Math.sqrt(1 - y * y) * Math.cos(angle) * radius,
        index, this.visualTime, coreScale, liquid))
      old[1].push(this.PX, this.PY, node.edited ? 2 : 1.4)
    })
    // Added light would wash violet out to white over the amber glow, so these are painted normally.
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = this.shell * .9
    old.forEach((b, i) => {
      ctx.beginPath()
      for (let j = 0; j < b.length; j += 3) ctx.rect(b[j], b[j + 1], b[j + 2], b[j + 2])
      ctx.fillStyle = `rgba(${VIOLET},${.5 + i * .22})`; ctx.fill()
    })
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'lighter'
  }

  // The plan limit as a black hole: its visible dark area is the same share of the orange
  // core's area as the plan spent, from the first percent, and at the limit it swallows the
  // core, leaving only the rim and a tilted disc of light that mark its edge.
  private drawHorizon(dt: number, shrink: number, stretch: number, liquid: number, liquidRadius: number) {
    // Static overview shows the current size at once instead of easing toward it.
    this.fill += (this.fillGoal - this.fill) * (this.preferences.motion === 'static' ? 1 : Math.min(1, dt * .8))
    const h = clamp(this.fill, 0, 1)
    if (h <= 0) return
    // The edge is soft, so its perceived dark edge is where the gradient below falls to half
    // black (at 80% of the radius at the limit). That edge sits at CORE_R * sqrt(spent), so the
    // dark area is the spent share of the core's area; the last stretch swells it to swallow the halo.
    const mid = .7 + .3 * h, edge = .6 + .4 * (1 - .5 / mid), k = Math.sqrt(h)
    const ctx = this.ctx, x = this.PX, y = this.PY
    const fullR = this.scale * this.zoom * this.PS * CORE_R * k / edge * (1 + HORIZON_SWALLOW * h ** 12) * shrink
    // The central part rejoins at high usage, so the limit still covers the
    // core. Smaller dark droplets separate and exchange places around it.
    const r = fullR * (1 - .32 * liquid * (1 - h ** 6))
    // Deform the horizon with the liquid core without changing its area. Near
    // the limit, compensate for the narrower axis so it still swallows the core.
    const cover = 1 + h ** 8 * (Math.max(stretch, 1 / stretch) - 1)
    ctx.save(); ctx.translate(x, y); ctx.scale(cover / stretch, cover * stretch); ctx.translate(-x, -y)
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1
    const dark = ctx.createRadialGradient(x, y, 0, x, y, r)
    dark.addColorStop(0, 'rgba(0,0,0,1)'); dark.addColorStop(.6, `rgba(0,0,0,${mid})`); dark.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = dark; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill()
    ctx.restore()
    // The amber bodies turn black, scaled by the same sqrt(spent): same blobs, same time and
    // centre, unstretched like the amber, so the hole moves in phase with the lava lamp.
    // At high usage the central horizon takes over to preserve full coverage.
    ctx.save(); ctx.globalCompositeOperation = 'source-over'
    liquidContours(ctx, x, y, liquidRadius * k, this.visualTime, 'black', liquid * (1 - h ** 8))
    ctx.restore()
    ctx.save(); ctx.translate(x, y); ctx.scale(cover / stretch, cover * stretch); ctx.translate(-x, -y)
    ctx.globalCompositeOperation = 'lighter'
    ctx.strokeStyle = tint('rgba(255,190,70,.9)')
    ctx.globalAlpha = .3 + .45 * h; ctx.lineWidth = 1 + h
    ctx.beginPath(); ctx.arc(x, y, r * .58, 0, TAU); ctx.stroke()
    ctx.globalAlpha = (.15 + .35 * h) * (.8 + .2 * Math.sin(this.visualTime * 1.5)); ctx.lineWidth = 1.5 + 2 * h
    ctx.beginPath(); ctx.ellipse(x, y, r * 1.35, r * (.18 + .12 * Math.abs(Math.sin(this.pitch))), -.18, 0, TAU); ctx.stroke()
    ctx.restore()
  }

  // The rings' particles. In the archive each flies, after its own small delay, to a point of the
  // tree; particles hidden on the ring fade in on the way, and the far side of the tree dims so
  // its depth reads. Reduced motion crossfades instead.
  // Returns the room the agent is in, whose points burn brighter, or -2 for none.
  private drawRings(color: string) {
    const ctx = this.ctx, archive = this.shape ? this.archive : null, shown = this.roomDots, files = this.memory.files.length > 0
    const room = archive ? this.litRoom(archive) : -2
    const strands = archive && !archive.isCase ? archive.strands : undefined
    if (strands) this.drawTreeStrands(strands, room)
    const shapes = [[], [], [], [], []] as number[][]
    let n = 0
    for (const [index, g] of this.rings.entries()) {
      if (!index && files) this.drawFiles(g, 1 - this.shape)
      const ca = Math.cos(g.tilt[0]), sa = Math.sin(g.tilt[0]), cb = Math.cos(g.tilt[1]), sb = Math.sin(g.tilt[1])
      for (const p of g.pts) {
        const i = n++, hidden = !p.on || (!index && files)
        if (hidden && !archive) continue
        const t = p.t + this.ringTurn * g.speed, x = Math.cos(t) * g.r, z = Math.sin(t) * g.r, y2 = -z * sa
        let px = x * cb - y2 * sb, py = x * sb + y2 * cb, pz = z * ca
        if (archive && shown) {
          const k = this.reduced ? (this.shape < .5 ? 0 : 1) : smooth(clamp(this.shape * 1.6 - this.delays[i] * .6, 0, 1))
          px += (shown[i * 3] - px) * k; py += (shown[i * 3 + 1] - py) * k + (this.reduced ? 0 : Math.sin(k * Math.PI) * .22); pz += (shown[i * 3 + 2] - pz) * k
        }
        this.proj(px, py, pz)
        const lit = archive && archive.owner[i] === room && room > -2, far = archive?.kind === 'archive' && !lit && this.PZ > .2
        shapes[lit ? 2 : (hidden ? 1 : 0) + (far ? 3 : 0)].push(this.PX, this.PY)
      }
    }
    const fade = (this.detailLevel === 'systems' && !archive ? .18 : 1) * (this.reduced && archive ? Math.abs(1 - 2 * this.shape) : 1) * (strands ? 1 - .94 * smooth(this.shape) : 1)
    shapes.forEach((points, i) => {
      if (!points.length) return
      ctx.beginPath()
      const size = archive ? 1.3 + .3 * this.shape : 1.3
      for (let j = 0; j < points.length; j += 2) ctx.rect(points[j], points[j + 1], size, size)
      ctx.globalAlpha = (archive ? 1 : this.graph.architecture ? .12 : .55 - .38 * this.busy) * fade * (i === 1 || i === 4 ? this.shape : 1) * (i > 2 ? 1 - .6 * this.shape : 1); ctx.fillStyle = i === 2 ? tint('rgba(255,214,110,.9)') : color; ctx.fill()
    })
    ctx.globalAlpha = 1
    return room
  }

  // Particles use distance along the tree, so a light reaching a fork
  // continues down both children without jumping or restarting at the joint.
  private drawTreeStrands(strands: NonNullable<Archive['strands']>, room: number) {
    const g = this.ctx, light = this.glowLevel * smooth(this.shape)
    const amber = tint('#dfa455'), gold = tint('#ffdf9a')
    const x: number[] = [], y: number[] = [], nx: number[] = [], ny: number[] = []
    const spacing = .61, flow = this.visualTime * .15
    g.save()
    for (const strand of strands) {
      const { points, distances } = strand, end = points.length - 1
      for (let i = 0; i <= end; i++) {
        this.proj(...points[i]); x[i] = this.PX; y[i] = this.PY
      }
      const lit = room >= 0 && strand.room === room
      const strength = light * this.depthA(this.PZ) * (lit ? .95 : .6)
      const width = Math.min(3.2, (lit ? 2 : 1.55) * this.PS * Math.sqrt(this.zoom) / Math.sqrt(strand.depth))
      if (strand.app) {
        g.beginPath(); g.moveTo(x[0], y[0])
        for (let i = 1; i <= end; i++) g.lineTo(x[i], y[i])
        g.setLineDash([5, 4]); g.strokeStyle = '#42dcca'; g.lineWidth = width; g.globalAlpha = strength; g.stroke(); g.setLineDash([])
      } else {
        g.beginPath()
        for (let i = 0; i <= end; i++) {
          const a = Math.max(0, i - 1), b = Math.min(end, i + 1)
          const dx = x[b] - x[a], dy = y[b] - y[a]
          const half = width * (1 - .57 * i / end) / (Math.hypot(dx, dy) || 1)
          nx[i] = -dy * half; ny[i] = dx * half
          if (i === 0) g.moveTo(x[i] + nx[i], y[i] + ny[i])
          else g.lineTo(x[i] + nx[i], y[i] + ny[i])
        }
        for (let i = end; i >= 0; i--) g.lineTo(x[i] - nx[i], y[i] - ny[i])
        g.closePath(); g.globalAlpha = strength; g.fillStyle = lit ? gold : amber; g.fill()
      }
      const first = ((flow - strand.start) % spacing + spacing) % spacing
      let segment = 1
      for (let d = first; d < distances[end]; d += spacing) {
        while (segment < end && distances[segment] < d) segment++
        const prev = segment - 1, t = (d - distances[prev]) / (distances[segment] - distances[prev] || 1)
        const px = x[prev] + (x[segment] - x[prev]) * t, py = y[prev] + (y[segment] - y[prev]) * t
        if (!strand.app) this.dot(this.glow, px, py, lit ? 13 : 8, strength * .7)
        g.globalAlpha = strength; g.fillStyle = strand.app ? '#9cfff1' : gold
        g.beginPath(); g.arc(px, py, lit ? 1.7 : 1.12, 0, TAU); g.fill()
      }
    }
    g.restore()
  }

  // What the agent is on right now: the newest lit node.
  private liveTarget() {
    const tr = [...this.traces].reverse().find(item => this.intensity(item) > .3)
    return tr ? tr.chain[tr.chain.length - 1] : null
  }
  // The room the agent is in: the one holding its file, or the one its search sweeps across.
  private litRoom(archive: Archive) {
    const target = archive.taskParents && (this.hover || this.graph.inspectingTask) || this.liveTarget()
    if (!target) return -2
    if (archive.roomOf.has(target.key)) return archive.roomOf.get(target.key)!
    if (target.kind !== 'search' && target.kind !== 'shell') return -2
    return archive.rooms.length ? Math.floor(this.visualTime / SWEEP) % archive.rooms.length : -1
  }
  // Where a search's pulse is: it runs out from the core to the tip of each branch in turn, and back.
  private sweep(archive: Archive): V3 | null {
    if (!archive.rooms.length) return null
    const tip = archive.rooms[Math.floor(this.visualTime / SWEEP) % archive.rooms.length].tip, k = Math.sin((this.visualTime / SWEEP % 1) * Math.PI)
    return [tip[0] * k, tip[1] * k, tip[2] * k]
  }

  // File leaves are round points. Images retain their camera-facing frames.
  private drawArchiveMarkers(room: number) {
    const archive = this.archive
    if (!archive || this.shape < .05) return
    const ctx = this.ctx, h = archive.size
    // Images are frames that always face the camera, so they never turn edge-on as it circles.
    const cyw = Math.cos(this.yaw), syw = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch)
    const frameAt = (x: number, y: number, z: number) => {
      const w = h * 1.4, t = h * 1.1
      ;[[-w, -t], [w, -t], [w, t], [-w, t]].forEach(([cx, cy], j) => { this.proj(x + cx * cyw + cy * syw * sp, y + cy * cp, z + cx * syw - cy * cyw * sp); if (j) ctx.lineTo(this.PX, this.PY); else ctx.moveTo(this.PX, this.PY) })
      ctx.closePath()
    }
    const drawMarker = (x: number, y: number, z: number, frame: boolean, radius: number) => {
      ctx.beginPath()
      if (frame) { frameAt(x, y, z); ctx.stroke() }
      else {
        ctx.arc(this.PX, this.PY, clamp(radius * this.PS * this.zoom, 1.4, 5), 0, TAU)
        ctx.fill()
      }
    }
    ctx.lineWidth = .8
    for (const { node, frame } of archive.boxes) {
      if (!this.graph.nodes.has(node.key)) continue
      const [x, y, z] = node.p, near = archive.roomOf.get(node.key) === room
      this.proj(x, y, z)
      ctx.globalAlpha = this.shape * (node.edited ? .75 : .45) * (near ? 1.4 : 1) * this.depthA(this.PZ) * this.glowLevel
      ctx.fillStyle = ctx.strokeStyle = node.edited ? tint('rgba(255,214,110,.9)') : tint('rgba(255,150,20,.8)')
      drawMarker(x, y, z, frame, node.edited ? 3.5 : 3)
    }
    // The rest of each listed folder: faint points without a glow, brighter in the lit room.
    this.hoverSpots = []
    ctx.fillStyle = ctx.strokeStyle = tint('rgba(255,150,20,.8)')
    for (const ghost of archive.ghosts) {
      const [x, y, z] = ghost.p
      this.proj(x, y, z)
      ctx.globalAlpha = this.shape * (ghost.room === room ? .3 : .16) * this.depthA(this.PZ) * this.glowLevel
      drawMarker(x, y, z, ghost.frame, 2.5)
      this.proj(x, y, z); this.hoverSpots.push({ x: this.PX, y: this.PY, title: ghost.name, sub: 'in this folder · not opened by this chat' })
    }
    // The web's search results hang on their query's thread: opened ones glow, the rest stay faint.
    for (const link of archive.links) {
      this.proj(...link.p)
      const near = link.spoke === room, depth = this.depthA(this.PZ)
      if (link.opened) this.dot(this.glow, this.PX, this.PY, 16 * this.PS, this.shape * depth)
      else { ctx.globalAlpha = this.shape * (near ? .55 : .3) * this.glowLevel; ctx.beginPath(); ctx.arc(this.PX, this.PY, 3 * this.PS, 0, TAU); ctx.stroke() }
      let host = link.url
      try { host = new URL(link.url).host } catch { /* Keep the address. */ }
      this.hoverSpots.push({ x: this.PX, y: this.PY, title: link.title, sub: `${host} · ${link.opened ? 'opened by this chat' : 'search result · not opened'}` })
    }
    ctx.globalAlpha = 1
  }

  // The agent in the file tree: the path it travels is the trace itself; where it arrives a
  // signal blooms on the leaf, and during a search a pulse runs across the branches.
  private drawSignal() {
    const archive = this.archive
    if (!archive || !this.shape || archive.kind !== 'archive') return
    const ctx = this.ctx, target = this.liveTarget(), k = smooth(this.shape)
    const onLeaf = target && archive.spots.has(target.key) && target !== this.graph.root ? target.p : null
    const searching = !onLeaf && (target?.kind === 'search' || target?.kind === 'shell')
    const spot: V3 | null = onLeaf ? [...onLeaf] as V3 : searching ? this.sweep(archive) : null
    if (!spot) return
    this.proj(...spot)
    const beat = .5 + .5 * Math.sin(this.visualTime * 4)
    this.dot(this.glow, this.PX, this.PY, (onLeaf ? 46 : 30) * this.PS, (.45 + .25 * beat) * k)
    ctx.globalAlpha = (.35 + .3 * beat) * k * this.glowLevel; ctx.strokeStyle = tint('rgba(255,214,110,.9)'); ctx.lineWidth = 1
    ctx.beginPath(); ctx.arc(this.PX, this.PY, (10 + 8 * beat) * this.PS, 0, TAU); ctx.stroke()
    ctx.globalAlpha = 1
  }

  // Room names over their doorways, and a note that only touched files are shown.
  private roomLabels() {
    const archive = this.archive
    if (!archive || this.shape < .05) return
    const g = this.actx, k = smooth(this.shape)
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = 'rgba(5,3,2,.9)'; g.shadowBlur = 5
    g.font = `600 ${this.preferences.labels - 1}px Inter, sans-serif`; g.fillStyle = tint('rgb(255,214,110)')
    g.font = "500 9.5px 'JetBrains Mono', Consolas, monospace"; g.fillStyle = tint('rgba(255,180,70,.9)')
    for (const note of archive.notes) { this.proj(...note.p); g.globalAlpha = .7 * k * this.depthA(this.PZ); g.fillText(note.text, this.PX, this.PY) }
    g.fillStyle = tint('rgba(255,180,70,.9)')
    this.proj(...archive.entrance)
    g.globalAlpha = .6 * k
    g.font = "500 10px 'JetBrains Mono', Consolas, monospace"; g.fillStyle = tint('rgba(255,165,50,.85)')
    // The ball can reach the toolbar, so the tree's caption stands over the PATH bar instead.
    if (archive.kind === 'archive') g.fillText(archive.caption, this.w / 2, this.h - 134, this.w - 24)
    else g.fillText(archive.caption, this.PX, this.PY - 18)
    g.shadowBlur = 0; g.globalAlpha = 1
    if (archive.kind === 'archive' && !archive.taskParents) this.drawResolved(k)
  }

  // The file the agent is on (or last reached) in the tree: its path as a breadcrumb along the
  // bottom, and a card beside the leaf with its full path and what this chat did to it.
  private drawResolved(k: number) {
    const archive = this.archive!, live = this.liveTarget()
    // In a case, the finding under the pointer gets the card too: reading them is what a case is for.
    const shown = archive.isCase ? this.hover?.kind === 'case' ? this.hover : live?.kind === 'case' ? live : null : live?.kind === 'file' ? live : null
    const node = shown && archive.spots.has(shown.key) ? shown : null
    if (!node || node.sx === undefined) return
    const g = this.actx, names: string[] = []
    for (let at: MindNode | null = node; at && at !== this.graph.root; at = at.parent) names.unshift(at.name)
    const visits = this.graph.eventsFor(node.key).length
    g.save(); g.globalAlpha = k; g.shadowBlur = 0; g.textBaseline = 'middle'
    // Breadcrumb bar.
    g.font = "500 11px 'JetBrains Mono', Consolas, monospace"
    const crumb = names.join('  ›  '), cw = Math.min(this.w - 32, g.measureText(crumb).width + 110), bx = (this.w - cw) / 2, by = this.h - 120
    g.fillStyle = 'rgba(14,10,6,.78)'; g.strokeStyle = tint('rgba(255,150,20,.45)'); g.lineWidth = 1
    g.beginPath(); g.roundRect(bx, by, cw, 30, 6); g.fill(); g.stroke()
    g.textAlign = 'left'; g.fillStyle = tint('rgba(255,165,50,.75)'); g.fillText('PATH ›', bx + 12, by + 15)
    g.fillStyle = tint('rgb(255,214,110)'); g.fillText(crumb, bx + 70, by + 15, cw - 82)
    // Card on the leaf.
    g.font = "500 10px 'JetBrains Mono', Consolas, monospace"
    // A long path keeps its end, which is the part that tells where the file is.
    const finding = node.finding, widest = finding ? 460 : 320
    let where = node.detail || node.path || node.name
    while (where.length > 8 && g.measureText(where).width > widest - 24) where = `…${where.slice(Math.ceil(where.length * .08) + 1)}`
    const lines = finding
      ? (finding.hub ? [finding.why] : [where, `${finding.confidence} · ${finding.why}`, ...(finding.sub ? [finding.sub] : [])])
      : [where, node.edited ? `edited this chat · +${node.added} -${node.removed}` : 'read by this chat', `${visits} visit${visits === 1 ? '' : 's'}`]
    g.font = "500 10px 'JetBrains Mono', Consolas, monospace"
    const w = Math.min(widest, Math.max(...lines.map(line => g.measureText(line).width)) + 24), x = clamp(node.sx < this.cx ? node.sx - w - 22 : node.sx + 22, 12, this.w - w - 12), y = node.sy! + 70 > this.h - 130 ? node.sy! - 90 : node.sy! + 16
    g.fillStyle = 'rgba(14,10,6,.82)'; g.strokeStyle = tint('rgba(255,176,50,.75)')
    g.beginPath(); g.roundRect(x, y, w, 26 + lines.length * 15, 6); g.fill(); g.stroke()
    g.font = `600 ${this.preferences.labels}px Inter, sans-serif`; g.fillStyle = tint('rgb(255,224,130)'); g.fillText(node.name, x + 12, y + 14, w - 24)
    g.font = "500 10px 'JetBrains Mono', Consolas, monospace"; g.fillStyle = tint('rgba(255,180,70,.85)')
    lines.forEach((line, i) => g.fillText(line, x + 12, y + 32 + i * 15, w - 24))
    g.restore()
  }

  // Loaded instruction and memory files: arcs on the innermost ring, longer for larger files.
  private drawFiles(g: Ring, alpha: number) {
    const ctx = this.ctx, files = this.memory.files, ca = Math.cos(g.tilt[0]), sa = Math.sin(g.tilt[0]), cb = Math.cos(g.tilt[1]), sb = Math.sin(g.tilt[1])
    const total = files.reduce((sum, file) => sum + Math.sqrt(file.tokens), 0) || 1, room = TAU - files.length * .12
    this.fileSpots = []
    let t = this.ringTurn * g.speed
    ctx.beginPath()
    for (const file of files) {
      const span = room * Math.sqrt(file.tokens) / total, steps = Math.max(6, Math.ceil(span / .02))
      for (let i = 0; i <= steps; i++) {
        const u = t + span * i / steps, x = Math.cos(u) * g.r, z = Math.sin(u) * g.r, y2 = -z * sa
        this.proj(x * cb - y2 * sb, x * sb + y2 * cb, z * ca)
        ctx.rect(this.PX - .7, this.PY - .7, 1.4, 1.4)
        if (i === steps >> 1) this.fileSpots.push({ x: this.PX, y: this.PY, title: file.name, sub: `${file.type} memory · ${tokenText(file.tokens)} tokens · ${file.path}` })
      }
      t += span + .12
    }
    ctx.globalAlpha = alpha; ctx.fillStyle = tint('rgba(255,232,180,.45)'); ctx.fill(); ctx.globalAlpha = 1
  }

  // Each agent's latest thought as a few soft lines above the point it is working on (its
  // newest lit node, else its crystal, else the core), gliding after it as the work moves on,
  // with the agent's name in its colour over the lines so it is clear whose thought it is.
  private anchorOf(actor: string): MindNode {
    const tr = [...this.traces].reverse().find(item => item.actor === actor && this.intensity(item) > .3)
    if (tr) return tr.chain[tr.chain.length - 1]
    const crystal = actor ? this.graph.nodes.get(`collaborator:${actor}`) : undefined
    return crystal && crystal.sx !== undefined ? crystal : this.graph.root
  }
  private drawThoughts(g: CanvasRenderingContext2D) {
    if (this.caseOnly) return
    const placed: { x: number; top: number; bottom: number; w: number }[] = []
    for (const [actor, th] of [...this.thoughts].reverse()) {
      const age = this.T - th.at
      if (age > THOUGHT_HOLD) { this.thoughts.delete(actor); continue }
      const lit = this.anchorOf(actor)
      this.proj(...lit.p)
      // Above the node's own label, which sits about 26 px up.
      const goalX = this.PX, goalY = this.PY - (lit === this.graph.root ? 70 : 64)
      if (Number.isNaN(th.x)) { th.x = goalX; th.y = goalY }
      const k = this.preferences.motion === 'static' ? 1 : .08
      th.x += (goalX - th.x) * k; th.y += (goalY - th.y) * k
      const face = "Inter, 'Segoe UI', system-ui, sans-serif", size = this.preferences.labels + 1
      // Thoughts are italic; words the agent actually wrote to you stand upright.
      const style = th.voice === 'says' ? `500 ${size}px ${face}` : `italic 400 ${size}px ${face}`
      g.font = style
      const width = Math.min(300, this.w * .32), lines: string[] = []
      let line = ''
      for (const word of th.text.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word
        if (g.measureText(next).width > width && line) { lines.push(line); line = word; if (lines.length === 3) break } else line = next
      }
      if (lines.length < 3 && line) lines.push(line)
      else if (lines.length === 3) lines[2] = `${lines[2].replace(/\W*$/, '')}…`
      const a = clamp(age / .4, 0, 1) * clamp((THOUGHT_HOLD - age) / 1.5, 0, 1), lh = size + 5
      const x = clamp(th.x, width / 2 + 16, this.w - width / 2 - 16)
      let top = Math.max(40, th.y - lines.length * lh)
      // Two agents thinking near each other: the older thought steps out of the way.
      for (const other of placed) if (Math.abs(other.x - x) < (other.w + width) / 2 && top < other.bottom + 8 && top + lines.length * lh + 20 > other.top) top = other.top - lines.length * lh - 30
      top = Math.max(40, top)
      placed.push({ x, top: top - 22, bottom: top + lines.length * lh, w: width })
      g.globalAlpha = a * .55; g.fillStyle = 'rgba(14,8,3,.85)'
      const box = Math.max(70, ...lines.map(text => g.measureText(text).width))
      if (th.voice === 'says') g.fillRect(x - box / 2 - 12, top - 20, box + 24, lines.length * lh + 26)
      g.globalAlpha = a; g.textAlign = 'center'; g.textBaseline = 'middle'
      g.font = "600 9.5px 'JetBrains Mono', Consolas, monospace"
      g.fillStyle = actor ? `rgb(${agentColor(actor)})` : tint('rgba(255,165,50,.7)')
      const caption = [th.name && th.name.slice(0, 30), th.voice === 'says' ? 'says' : 'thinks'].filter(Boolean).join(' · ')
      g.fillText(caption.toUpperCase(), x, top - 9)
      g.font = style; g.fillStyle = '#ffe6c4'
      g.shadowColor = tint('rgba(255,120,0,.8)'); g.shadowBlur = 8 * this.glowLevel
      lines.forEach((text, i) => g.fillText(text, x, top + 6 + i * lh))
      g.shadowBlur = 0; g.globalAlpha = 1
    }
  }

  private tag(g: CanvasRenderingContext2D, info: { x: number; y: number; title: string; sub: string }) {
    const right = info.x >= this.cx, dx = right ? 1 : -1, lx = info.x + dx * 18, ly = info.y - 12
    g.globalAlpha = .95; g.strokeStyle = tint('rgba(255,150,20,.7)'); g.lineWidth = 1; g.setLineDash([])
    g.beginPath(); g.moveTo(info.x + dx * 4, info.y - 3); g.lineTo(lx, ly); g.lineTo(lx + dx * 8, ly); g.stroke()
    g.textAlign = right ? 'left' : 'right'; g.textBaseline = 'middle'
    g.font = "600 12px Inter, 'Segoe UI', system-ui, sans-serif"; g.fillStyle = '#ffdf94'
    g.fillText(info.title.length > 60 ? `${info.title.slice(0, 59)}…` : info.title, lx + dx * 12, ly)
    g.font = "400 10px 'JetBrains Mono', Consolas, monospace"; g.fillStyle = tint('rgba(255,165,50,.78)')
    g.fillText(info.sub.length > 72 ? `${info.sub.slice(0, 71)}…` : info.sub, lx + dx * 12, ly + 14)
    g.globalAlpha = 1
  }

  // Waiting messages follow each other on a tilted orbit, each a knot of three
  // interweaving wave loops. When the agent takes one, its loops close into a
  // sphere, which then falls into the core.
  // They are drawn on the overlay so the motion trails do not smear them.
  private drawSatellites(dt: number) {
    const ctx = this.actx, spin = this.visualTime * (this.reduced ? .12 : .35)
    let line = 0
    this.satellites = this.satellites.filter(s => {
      if (s.land === null || this.T - s.land < LAND) return true
      this.pulse()
      return false
    })
    if (this.caseOnly) return
    ctx.globalCompositeOperation = 'lighter'
    for (const s of this.satellites) {
      if (s.land === null) {
        s.slot += (line++ - s.slot) * Math.min(1, dt * 2.5)
        const a = spin - s.slot * GAP
        s.p = [Math.cos(a) * ORBIT, .3 + Math.sin(a) * ORBIT * .16, Math.sin(a) * ORBIT]
        this.proj(...s.p)
        // Queued messages stay easy to spot, even behind the sphere: a soft halo and a floor on fading.
        const seen = Math.max(QUEUE_FLOOR, this.depthA(this.PZ))
        this.dot(this.glow, this.PX, this.PY, 48 * this.PS, .32 * seen, ctx)
        this.waveKnot(this.PX, this.PY, 19 * this.PS, 0, seen, s.slot)
      } else {
        // First the loops close into a sphere where it waited, then the sphere falls into the core.
        const t = clamp((this.T - s.land) / LAND, 0, 1), form = clamp(t / .45, 0, 1), fall = clamp((t - .45) / .55, 0, 1)
        const k = 1 - (1 - fall) ** 3, from = s.p
        this.proj(from[0] * (1 - k), from[1] * (1 - k), from[2] * (1 - k))
        this.waveKnot(this.PX, this.PY, 19 * this.PS * (1 - fall * .55), form, 1 - fall * .3, s.slot)
        this.dot(this.glow, this.PX, this.PY, 18 * this.PS * form * (1 - fall * .5), form * .9, ctx)
      }
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1
  }

  // Three tilted loops whose rims ripple and weave through each other. As `sphere`
  // goes to 1 the ripples settle and the loops spread into a sphere's meridians.
  private waveKnot(x: number, y: number, r: number, sphere: number, alpha: number, seed: number) {
    const ctx = this.actx, T = this.visualTime, calm = 1 - sphere
    ctx.lineWidth = 1.1
    for (let k = 0; k < 3; k++) {
      // Waiting, each loop turns at its own pace; forming, they lock to even meridians.
      const turn = (T * (.9 + k * .35) + k * 2.1 + seed) * calm + (T * .8 + k * Math.PI / 3) * sphere
      const squash = calm * (.3 + .25 * Math.sin(T * 1.3 + k * 1.7)) + sphere * Math.abs(Math.cos(k * Math.PI / 3 + T * .8)) * .95
      const ct = Math.cos(turn), st = Math.sin(turn)
      ctx.globalAlpha = alpha * (.45 + .25 * k / 2 + .3 * sphere)
      ctx.strokeStyle = k === 1 ? tint('rgba(255,214,120,.95)') : tint('rgba(255,236,205,.9)')
      ctx.beginPath()
      for (let i = 0; i <= 56; i++) {
        const u = i / 56 * TAU, wave = 1 + calm * .22 * Math.sin(u * 3 + T * 2.4 + k * 1.9)
        const lx = Math.cos(u) * r * wave, ly = Math.sin(u) * r * wave * Math.max(.06, squash)
        const px = x + lx * ct - ly * st, py = y + lx * st + ly * ct
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py)
      }
      ctx.stroke()
    }
  }

  private satelliteLabels() {
    if (this.caseOnly) return
    const g = this.actx
    g.font = `600 ${this.preferences.labels + 1}px Inter, 'Segoe UI', system-ui, sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle'
    g.shadowColor = 'rgba(5,3,2,.95)'; g.shadowBlur = 6
    let order = 0
    for (const s of this.satellites) {
      if (s.land !== null) continue
      this.proj(...s.p)
      const text = s.text.length > 34 ? `${s.text.slice(0, 33)}…` : s.text
      g.globalAlpha = .95 * Math.max(QUEUE_FLOOR, this.depthA(this.PZ))
      g.fillStyle = '#fff0d8'; g.fillText(`${++order} › ${text}`, this.PX + 28 * this.PS, this.PY)
      if (s.seen) { g.font = "400 10px 'JetBrains Mono', Consolas, monospace"; g.fillStyle = tint('rgba(255,196,90,.85)'); g.fillText('seen · not started yet', this.PX + 28 * this.PS, this.PY + 15); g.font = `600 ${this.preferences.labels + 1}px Inter, 'Segoe UI', system-ui, sans-serif` }
    }
    g.shadowBlur = 0; g.globalAlpha = 1
  }

  // Every system is a real folder or recorded activity group. Its local orbit
  // makes independent parts legible while the existing tree joins the assembly.
  private drawSystems() {
    if (this.shape > .1 || this.caseOnly) return
    const g = this.ctx
    g.save()
    for (const node of this.graph.nodes.values()) {
      if (!node.system || node.actorId || !this.visibleNode(node)) continue
      this.proj(...node.p)
      const a = this.prominence(node) * this.depthA(this.PZ)
      const r = Math.max(7, this.scale * this.zoom * this.PS * .07)
      g.globalAlpha = a * (this.detailLevel === 'systems' ? .08 : .65); g.strokeStyle = tint('#e5b976'); g.lineWidth = 1
      g.beginPath(); g.ellipse(this.PX, this.PY, r * 2.4, r, -.3, 0, TAU); g.stroke()
      this.dot(this.glow, this.PX, this.PY, r * 3, a * .6)
      g.globalAlpha = a; g.fillStyle = '#ffe6ba'; g.beginPath(); g.arc(this.PX, this.PY, 2.3, 0, TAU); g.fill()
    }
    g.restore()
  }

  private drawDependencies() {
    if (!this.graph.architecture || this.shape > .1 || this.caseOnly) return
    const grouped = new Map<string, { a: MindNode; b: MindNode; count: number }>()
    const overview = this.detailLevel === 'systems'
    for (const edge of this.graph.dependencies) {
      const a = overview ? this.graph.systemFor(edge.a) : edge.a, b = overview ? this.graph.systemFor(edge.b) : edge.b
      if (a === b) continue
      const key = `${a.key}>${b.key}`, known = grouped.get(key)
      if (known) known.count++; else grouped.set(key, { a, b, count: 1 })
    }
    const edges = [...grouped.values()].sort((a, b) => b.count - a.count).slice(0, overview ? 60 : 2000)
    const g = this.ctx; g.save()
    for (const edge of edges) {
      const selected = this.focused || this.hover
      const near = !!selected && [edge.a, edge.b].some(node => node === selected || this.graph.systemFor(node) === selected)
      const alpha = near ? .85 : selected ? .07 : overview ? .32 : .1
      const link = { ...edge, lift: .08, jitter: [0, 0, 0] as V3 }
      this.strokeEdge(link, 1, overview ? Math.min(2.5, .6 + Math.log2(edge.count + 1) * .35) : .65, `rgba(150,185,255,${alpha})`, [3, 5])
      const before = this.bez(link, .66), after = this.bez(link, .69)
      this.proj(...before); const x = this.PX, y = this.PY
      this.proj(...after); const angle = Math.atan2(this.PY - y, this.PX - x)
      g.globalAlpha = alpha; g.fillStyle = '#b7ccff'; g.beginPath()
      g.moveTo(this.PX, this.PY); g.lineTo(this.PX - Math.cos(angle - .55) * 6, this.PY - Math.sin(angle - .55) * 6); g.lineTo(this.PX - Math.cos(angle + .55) * 6, this.PY - Math.sin(angle + .55) * 6); g.closePath(); g.fill()
    }
    g.restore()
  }

  private systemLabels() {
    if (this.shape > .1 || this.caseOnly) return
    const g = this.actx, boxes: { x: number; y: number; w: number }[] = []
    g.save(); g.textAlign = 'center'; g.font = `500 ${this.preferences.labels}px Inter, sans-serif`
    const nodes = [...this.graph.nodes.values()].filter(node => node.system && !node.actorId && node.sx !== undefined)
      .sort((a, b) => b.touched - a.touched)
    for (const node of nodes) {
      if (this.detailLevel === 'systems' && node !== this.hover && node !== this.focused && !this.inspectingTask(node)) continue
      const x = node.sx!, y = node.sy! + 23, w = g.measureText(node.name).width + 18
      if (this.labelBlocked(x - w / 2, y - 11, w, this.detailLevel === 'systems' ? 39 : 21)) continue
      if (boxes.some(box => Math.abs(box.x - x) < (box.w + w) / 2 && Math.abs(box.y - y) < 30)) continue
      boxes.push({ x, y, w }); g.globalAlpha = Math.max(.35, this.prominence(node))
      g.shadowColor = '#100d09'; g.shadowBlur = 3
      g.fillStyle = '#d9bc91'; g.fillText(node.name, x, y + 3)
      if (this.detailLevel === 'systems') {
        const files = [...this.graph.nodes.values()].filter(file => file.kind === 'file' && this.graph.systemFor(file) === node)
        const changed = files.filter(file => file.edited).length
        if (files.length) { g.font = `400 ${this.preferences.labels - 2}px Inter, sans-serif`; g.fillStyle = '#bba486'; g.fillText(`${files.length} files${changed ? ` · ${changed} changed` : ''}`, x, y + 17); g.font = `500 ${this.preferences.labels}px Inter, sans-serif` }
      }
    }
    g.restore()
  }

  private detailLabels() {
    this.thoughtLabels.length = 0
    if (this.caseOnly) return
    const taskTree = !!this.archive?.taskParents
    const inShape = this.shape > .1
    const g = this.actx, boxes: { x: number; y: number; w: number }[] = []
    for (const node of this.graph.nodes.values()) if (node.sx !== undefined && (node.system && !node.actorId && !taskTree || node.actorId && !this.quietHelper(node) || node.kind === 'stage')) boxes.push({ x: node.sx, y: node.sy! + (node.actorId ? Math.max(30, this.scale * this.zoom * .18) + 10 : 25), w: node.actorId ? 210 : 150 })
    const nodes = [...this.graph.nodes.values()].filter(node => node.sx !== undefined && (!node.system || taskTree && node.kind === 'ask') && !node.actorId && !['core', 'stage', 'case', 'folder'].includes(node.kind))
      .sort((a, b) => Number(b === this.hover || b === this.focused) - Number(a === this.hover || a === this.focused) || Number(this.inspectingTask(b)) - Number(this.inspectingTask(a)) || Number(b.kind === 'thought') - Number(a.kind === 'thought') || Number(b.status === 'running' || b.status === 'failed') - Number(a.status === 'running' || a.status === 'failed') || Number(b.edited) - Number(a.edited) || b.touched - a.touched)
    g.save(); g.textAlign = 'left'; g.font = `${this.preferences.labels - 1}px Inter, sans-serif`
    let shown = 0
    for (const node of nodes) {
      if (shown >= (this.detailLevel === 'systems' ? 6 : 24)) break
      const near = this.inspectingTask(node)
      const thinking = node.kind === 'thought'
      const direct = node === this.hover || node === this.focused
      if (thinking && !direct && !near && !this.graph.recentThought(node)) continue
      if (thinking && node.thoughtEvent && [...this.thoughts.values()].some(th => th.eventId === node.thoughtEvent!.id)) continue
      if (inShape && !taskTree && !thinking) continue
      if (!thinking && this.detailLevel === 'systems' && !direct && !near) continue
      if (!thinking && !(taskTree && node.kind === 'ask') && this.detailLevel === 'systems' && !near && !node.taskAnchor && !(node.compacted && (node.edited || node.kind === 'ask'))) continue
      if (!thinking && (node === this.hover || this.traces.some(trace => trace.chain.includes(node) && this.intensity(trace) > .3))) continue
      g.font = thinking ? `${this.preferences.labels - 1}px Consolas, monospace` : `${this.preferences.labels - 1}px Inter, sans-serif`
      const name = thinking ? (near ? node.detail.slice(0, 180) : node.name).replace(/\s+/g, ' ') : node.name.length > 30 ? `${node.name.slice(0, 29)}…` : node.name
      const lines = ['']
      for (const word of name.split(/\s+/)) {
        const last = lines.length - 1, line = lines[last] ? `${lines[last]} ${word}` : word
        if (thinking && lines[last] && g.measureText(line).width > 220) lines.push(word)
        else lines[last] = line
      }
      const w = Math.min(this.w - 24, Math.max(...lines.map(line => g.measureText(line).width)) + 12)
      const h = lines.length * 15 + (!thinking && this.detailLevel === 'steps' ? 17 : 5)
      const offsets = thinking ? [[10, -8], [-w - 10, -8], [10, -h], [10, h], [-w - 10, h], [-w - 10, -h]] : [[10, -8]]
      let x = 0, y = 0, placed = false
      for (const [dx, dy] of offsets) {
        x = clamp(node.sx! + dx, 12, this.w - w - 12); y = node.sy! + dy
        if (y < 70 || y + h > this.h - 85 || this.labelBlocked(x - 4, y - 14, w + 4, h)) continue
        if (boxes.some(box => Math.abs(box.x - (x + w / 2)) < (box.w + w) / 2 && Math.abs(box.y - y) < h)) continue
        placed = true; break
      }
      if (!placed) continue
      if (thinking) {
        this.thoughtLabels.push({ node, x: x - 4, y: y - 14, w: w + 4, h })
        g.globalAlpha = near ? .6 : .28; g.strokeStyle = '#d9bc91'; g.lineWidth = .7
        g.beginPath(); g.moveTo(node.sx!, node.sy!); g.lineTo(clamp(node.sx!, x, x + w), y - 4); g.stroke()
      }
      boxes.push({ x: x + w / 2, y, w }); shown++
      g.globalAlpha = thinking ? (near || direct ? 1 : .78 - .065 * (this.graph.thoughtRanks.get(node) || 0)) : this.prominence(node)
      g.shadowColor = '#100d09'; g.shadowBlur = 3
      g.fillStyle = node.status === 'failed' ? '#ff7280' : node.edited ? '#ffe4b6' : '#cbb89c'
      lines.forEach((line, index) => g.fillText(line, x, y + index * 15, w - 8))
      if (!thinking && this.detailLevel === 'steps') {
        g.font = `${this.preferences.labels - 3}px Inter, sans-serif`; g.fillStyle = '#a99880'
        g.fillText(node.analyzed && !node.visits ? 'source · not visited' : `${node.edited ? 'edited' : node.kind} · ${node.status || 'recorded'}`, x, y + 13)
        g.font = `${this.preferences.labels - 1}px Inter, sans-serif`
      }
    }
    g.restore()
  }

  private labelAreasAt = -1
  private labelAreas: { x: number; y: number; w: number; h: number }[] = []
  private labelBlocked(x: number, y: number, w: number, h: number) {
    if (this.labelAreasAt !== this.T) {
      this.labelAreasAt = this.T
      const base = this.canvas.getBoundingClientRect()
      this.labelAreas = [...(this.canvas.parentElement?.querySelectorAll<HTMLElement>('.omind-bar,.omind-inspector,.omind-display,.omind-strip,.omind-dials') || [])]
        .map(element => element.getBoundingClientRect()).filter(rect => rect.width && rect.height)
        .map(rect => ({ x: rect.left - base.left - 5, y: rect.top - base.top - 5, w: rect.width + 10, h: rect.height + 10 }))
    }
    return this.labelAreas.some(rect => x < rect.x + rect.w && x + w > rect.x && y < rect.y + rect.h && y + h > rect.y)
  }

  private agentLabels() {
    const g = this.actx
    for (const node of this.graph.nodes.values()) {
      if (!node.actorId || node.sx === undefined || this.quietHelper(node)) continue
      const color = node.status === 'failed' ? '#ff5c70' : node.status === 'waiting' ? '#6ee6ff' : `rgb(${agentColor(node.actorId)})`
      const offset = Math.max(30, this.scale * this.zoom * .18)
      g.globalAlpha = this.prominence(node) * .9
      g.font = `600 ${this.preferences.labels}px Inter, sans-serif`; g.textAlign = 'center'; g.fillStyle = color
      g.fillText(node.name.slice(0, 28), node.sx, node.sy! + offset)
      // Under the name: its state and model; while it works, the step it is on; for a while after
      // it finishes, a mark (a shape, not only a colour) and the start of what it reported back.
      const just = !!node.finishedAt && Date.now() - node.finishedAt < FINISH_SHOW * 1000
      const named = node.status === 'running' ? 'working' : node.status === 'waiting' ? 'needs input' : node.status
      const mark = just ? node.status === 'completed' ? '✓ finished' : node.status === 'failed' ? '✕ failed' : `■ ${named}` : named || 'unknown'
      const model = (node.vendor ? ` · ${node.vendor}` : '') + (node.model ? ` · ${node.model.replace(/^claude-/, '')}` : '') + (node.usage ? ` · ${tokens(node.usage.fresh + node.usage.output)} tok` : '')
      g.font = `${just ? '700 ' : ''}${this.preferences.labels - 1}px Inter, sans-serif`; g.fillText(mark + model, node.sx, node.sy! + offset + 17)
      // Hovered or selected, a helper that is neither working nor just finished shows what it was asked.
      const asked = (node === this.hover || node === this.focused) && node.brief ? `asked: ${node.brief.replace(/\s+/g, ' ')}` : undefined
      const line = node.status === 'running' || node.status === 'waiting' ? node.step : just ? node.report : asked
      let below = offset + 33
      if (line) { g.globalAlpha = .7; g.font = `${this.preferences.labels - 2}px Inter, sans-serif`; g.fillText(line.length > 64 ? `${line.slice(0, 63)}…` : line, node.sx, node.sy! + below); g.globalAlpha = .9; below += 15 }
      // The agent's limits: plan windows and context fill. Unknown stays "unknown", never a guess.
      if (node.limits && !node.parentAgent) {
        g.font = `500 ${this.preferences.labels - 2}px 'JetBrains Mono', Consolas, monospace`; g.globalAlpha = this.prominence(node) * .85
        g.fillStyle = '#e8d8c0'; g.fillText(node.limits.text, node.sx, node.sy! + below)
      }
      this.drawLimitMarks(g, node)
    }
    g.globalAlpha = 1
  }


  // Around a crystal: the context fill as an arc (full circle = window full), and a dark disc
  // whose area is the share of the 5-hour plan spent, like the core's black hole. Nothing is
  // drawn for an unknown figure.
  private drawLimitMarks(g: CanvasRenderingContext2D, node: MindNode) {
    const limits = node.limits
    if (!limits || node.sx === undefined || node.parentAgent) return
    const r = Math.max(10, this.scale * this.zoom * (node.sz !== undefined ? FOV / (FOV + node.sz) : 1) * .16) * (1 - .4 * (node.rest || 0))
    const a = this.prominence(node)
    if (limits.plan !== null && limits.plan > 0) {
      g.save(); g.globalCompositeOperation = 'source-over'; g.globalAlpha = .55 * a
      const hole = g.createRadialGradient(node.sx, node.sy!, 0, node.sx, node.sy!, r * .55 * Math.sqrt(limits.plan))
      hole.addColorStop(0, 'rgba(0,0,0,1)'); hole.addColorStop(.7, 'rgba(0,0,0,.8)'); hole.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = hole; g.beginPath(); g.arc(node.sx, node.sy!, r * .55 * Math.sqrt(limits.plan), 0, TAU); g.fill(); g.restore()
    }
    if (limits.context !== null) {
      const fill = clamp(limits.context, 0, 1), start = -Math.PI / 2
      g.save(); g.globalAlpha = .25 * a; g.strokeStyle = '#ffffff'; g.lineWidth = 1
      g.beginPath(); g.arc(node.sx, node.sy!, r, 0, TAU); g.stroke()
      g.globalAlpha = .9 * a; g.lineWidth = 2.2; g.strokeStyle = fill > .85 ? '#ffb347' : `rgb(${agentColor(node.actorId!)})`
      g.beginPath(); g.arc(node.sx, node.sy!, r, start, start + TAU * fill); g.stroke(); g.restore()
    }
  }

  private stageLabels() {
    const g = this.actx
    g.textAlign = 'center'; g.textBaseline = 'middle'
    for (const node of this.graph.nodes.values()) {
      if (node.kind !== 'stage' || node.sx === undefined) continue
      const running = node.status === 'running', offset = Math.max(22, this.scale * this.zoom * .12)
      g.globalAlpha = (running ? .95 : .6) * this.depthA(node.sz!)
      g.fillStyle = node.status === 'failed' ? '#ff5c70' : `rgb(${phases[node.phase!].rgb})`
      g.font = `600 ${this.preferences.labels - 1}px Inter, sans-serif`
      g.fillText(node.name.toUpperCase().split('').join('\u200a'), node.sx, node.sy! + offset)
      const steps = node.eventIds?.length || 0
      g.font = `${this.preferences.labels - 2}px Inter, sans-serif`
      g.fillText(running ? this.task ? `▸ ${this.task}` : 'working' : node.status === 'failed' ? 'failed' : `${steps} step${steps === 1 ? '' : 's'}`, node.sx, node.sy! + offset + 15)
    }
    g.globalAlpha = 1
  }

  // Changed files carry their running +added −removed count under the node.
  private badges() {
    const g = this.actx
    g.font = "500 9.5px 'JetBrains Mono', Consolas, monospace"; g.textAlign = 'left'; g.textBaseline = 'middle'
    for (const node of this.graph.nodes.values()) {
      if (!node.edited || (!node.added && !node.removed) || node.sx === undefined || this.detailLevel === 'systems' && node !== this.hover && node !== this.focused) continue
      g.globalAlpha = this.depthA(node.sz!) * .9 * this.prominence(node)
      const plus = `+${node.added}`, x = node.sx + 7, y = node.sy! + 9
      g.fillStyle = '#6dff9c'; g.fillText(plus, x, y)
      // Red is kept for failures, so removed lines use a muted tone.
      g.fillStyle = '#c9a98a'; g.fillText(` −${node.removed}`, x + g.measureText(plus).width, y)
    }
    g.globalAlpha = 1
  }

  private label(g: CanvasRenderingContext2D, node: MindNode, a: number, kind: '' | 'big' | 'hover', note?: string) {
    this.proj(...node.p)
    const { PX, PY } = this, big = kind === 'big', right = PX >= this.cx, dx = right ? 1 : -1
    const lx = PX + dx * (big ? 34 : 18), ly = PY - (big ? 26 : 12)
    g.globalAlpha = a
    g.strokeStyle = tint('rgba(255,150,20,.7)'); g.lineWidth = 1; g.setLineDash([])
    g.beginPath(); g.moveTo(PX + dx * 4, PY - 3); g.lineTo(lx, ly); g.lineTo(lx + dx * 8, ly); g.stroke(); g.setLineDash([])
    g.textAlign = right ? 'left' : 'right'; g.textBaseline = 'middle'
    const face = "Inter, 'Segoe UI', system-ui, sans-serif"
    g.font = big ? `700 ${this.preferences.labels + 3}px ${face}` : `600 ${this.preferences.labels}px ${face}`
    g.fillStyle = big ? '#fff1d6' : kind === 'hover' ? '#ffdf94' : '#ffb84d'
    g.shadowColor = tint('rgba(255,120,0,.9)'); g.shadowBlur = (big ? 14 : 8) * this.glowLevel
    g.fillText(node.name, lx + dx * 12, ly)
    g.shadowBlur = 0
    let sub = note && node.detail ? `${note} · ${node.detail}` : note || (big || kind === 'hover' ? node.detail : '')
    if (sub && node.visits > 1 && (big || kind === 'hover')) sub += ` · ${node.visits}×`
    if (sub) {
      if (sub.length > 64) sub = `…${sub.slice(-63)}`
      g.font = "400 10px 'JetBrains Mono', Consolas, monospace"; g.fillStyle = tint('rgba(255,165,50,.78)')
      g.fillText(sub, lx + dx * 12, ly + (big ? 17 : 14))
    }
  }
}
