// The Mind view's shell: what the chat holds in mind. Every prompt, tool result
// and reply still in context is a streak on the outer shell, on a band for its
// kind, as long as the share of the context window it takes. Compaction pulls
// the older streaks into a small violet sphere around the core, one layer per
// compaction, and the summary that replaced them sits on the shell's top band.

// chat: the earlier chat an item comes from, when this chat continues one after a handoff.
export interface MemoryItem { id: string; kind: string; label: string; tokens: number; epoch: number; chat?: string }
export interface MemoryFile { path: string; name: string; type: string; tokens: number }
export interface PlanBucket { id?: string; label: string; window?: string; minutes?: number | null; used: number; resetsAt?: number | null }
export interface PlanGroup { name: string; models?: string[]; active?: boolean; buckets: PlanBucket[] }
export interface PlanUsage { used: number; resetsAt: number | null; minutes: number; week?: number; group?: string; groups?: PlanGroup[] }
export interface MemorySnapshot {
  epoch: number; items: MemoryItem[]; memory: MemoryFile[]; truncated?: boolean
  compactions: { at: string; trigger: string; preTokens: number; postTokens: number }[]
  context: { tokens: number; window: number; estimated: boolean } | null
  // The plan's usage window (Claude's 5-hour limit, Codex's primary window, or Antigravity's active model group), when known.
  plan?: PlanUsage | null
}
interface Place { lat: number; lon: number; r: number; len: number; c: number }
export interface Mote extends Place { item: MemoryItem; goal: Place; born: number; sx?: number; sy?: number; sz?: number }

const TAU = Math.PI * 2
// Band latitudes, top to bottom.
const bands: Record<string, number> = { summary: 1.18, ask: .88, reply: .52, file: .14, search: -.2, web: -.4, shell: -.66, agent: -.92, tool: -1.12 }
export const BAND_LATS = Object.values(bands)
const ROWS = 3, ROW = .05, GAP = .008, MIN = .012
// A window's worth of tokens would fill every row of every band.
const CAPACITY = Object.keys(bands).length * ROWS * TAU * .85

export const tokenText = (tokens: number) => tokens >= 1e6 ? `${+(tokens / 1e6).toFixed(1)}M` : tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens)

export class MindMemory {
  motes = new Map<string, Mote>()
  files: MemoryFile[] = []
  snapshot: MemorySnapshot | null = null

  // Places every item; items already shown glide to their new place, new ones grow in.
  update(snapshot: MemorySnapshot, now: number) {
    const first = !this.snapshot
    this.snapshot = snapshot
    this.files = snapshot.memory
    const window = snapshot.context?.window || 200000, perToken = CAPACITY / window
    const ids = new Set(snapshot.items.map(item => item.id))
    for (const id of this.motes.keys()) if (!ids.has(id)) this.motes.delete(id)
    const cursor = new Map<string, number>()
    const layers = new Map<number, MemoryItem[]>()
    for (const item of snapshot.items) {
      let goal: Place
      if (item.epoch < snapshot.epoch) {
        const layer = layers.get(item.epoch) || []
        layer.push(item); layers.set(item.epoch, layer)
        goal = { lat: 0, lon: 0, r: 0, len: 0, c: 1 }
      } else {
        const band = item.kind in bands ? item.kind : 'tool', at = cursor.get(band) || 0, len = Math.max(MIN, item.tokens * perToken)
        cursor.set(band, at + len + GAP)
        const row = Math.floor(at / TAU) % ROWS
        goal = { lat: bands[band] + (row - (ROWS - 1) / 2) * ROW, lon: at % TAU, r: 1.34 + row * .025, len, c: 0 }
      }
      const mote = this.motes.get(item.id)
      if (mote) { mote.item = item; mote.goal = goal }
      else this.motes.set(item.id, { item, goal, ...goal, len: first ? goal.len : 0, born: first ? -99 : now })
    }
    // Each compaction is a layer of the inner sphere, oldest deepest, its items spread evenly over it.
    for (const [epoch, items] of layers) items.forEach((item, i) => {
      const goal = this.motes.get(item.id)!.goal
      goal.lat = Math.asin(1 - 2 * (i + .5) / items.length); goal.lon = (i * 2.39996) % TAU
      goal.r = Math.min(.56, .4 + .05 * epoch)
    })
    if (first) for (const mote of this.motes.values()) Object.assign(mote, mote.goal)
  }

  step(dt: number) {
    const k = Math.min(1, dt * 1.6)
    for (const m of this.motes.values()) {
      const g = m.goal
      let dl = g.lon - m.lon
      dl = Math.atan2(Math.sin(dl), Math.cos(dl))
      m.lon += dl * k; m.lat += (g.lat - m.lat) * k; m.r += (g.r - m.r) * k; m.len += (g.len - m.len) * k; m.c += (g.c - m.c) * k
    }
  }
}
