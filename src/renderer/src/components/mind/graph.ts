// Ported from the MIT-licensed constellation plugin (see THIRD_PARTY_NOTICES.md). Changes:
// every agent of the project is a collaborator (helpers hang off their parent agent), and the
// map holds only what the current trail holds (sweep), so places leave when their steps do.
//
// The Mind view's map: a live tree of what an agent touched in this chat, laid
// out on a sphere around a core. Files sit under their folders; prompts,
// searches, commands and sites sit in their own clusters. A prompt is linked to
// everything touched while answering it.

import type { Phase, Stage } from './stages'

export type V3 = [number, number, number]
export type TrailGroup = 'file' | 'search' | 'shell' | 'web' | 'agent' | 'tool' | 'image' | 'mcp'
export interface TrailEvent {
  id: string; kind: 'ask' | 'reply' | 'tool' | 'thought'; at: string; text?: string
  tool?: string; group?: TrailGroup; target?: string; path?: string
  status?: 'running' | 'completed' | 'failed' | 'unknown'; turn?: string
  actorId?: string; actorName?: string; messageId?: string
  startedAt?: string; endedAt?: string
  change?: 'read' | 'edit'; added?: number; removed?: number
  fullText?: string
  // What a step ran, when its target is a description of it.
  detail?: string
  // Codex orchestration source is available on demand, never as a canvas label.
  technical?: string
  // The agent's own task list: the whole list, or one task added or changed.
  plan?: PlanItem[]
  task?: { op: 'create' | 'update' | 'delete'; id?: string; text?: string; status?: PlanItem['status']; active?: string }
  // A web step: the address it opened, a search's result links, how a fetched page answered.
  // The MCP server (an app) the step went through.
  mcp?: string
  url?: string; links?: { title: string; url: string }[]; http?: { code: number; bytes: number }
  // Safeguard: what about this step is out of the ordinary, from the service.
  flags?: { kind: string; level: 'notice' | 'warning' | 'serious'; why: string }[]
}
export interface PlanItem { text: string; status: 'pending' | 'in_progress' | 'completed'; active?: string }
// `agent` and `model` say who the helper is, `step` what it is on while it works, `report` the last thing it wrote once done.
export interface Collaborator { id: string; name: string; status: string; detail: 'available' | 'unavailable'; truncated?: boolean; parentEventId?: string; parentInferred?: boolean; messageId?: string; agent?: string; model?: string; step?: string; report?: string; brief?: string; usage?: TokenUsage | null
  // A helper of a Claude Code Workflow run: its run, its phase in the
  // workflow, and when its transcript began and was last written (ISO times).
  type?: 'workflow'; run?: string; phase?: string; startedAt?: string; updatedAt?: string
  // Added for several agents at once: the agent this helper belongs to, its vendor, how far it has
  // gone to rest (0 working, 1 resting), and its limits (shares 0..1, null when unknown).
  parentId?: string; vendor?: string; rest?: number; limits?: AgentLimits }
export interface AgentLimits { plan: number | null; context: number | null; text: string }
// Tokens a helper spent, from its own transcript: `fresh` input that was not a cache read, `cached` re-reads, `output` written.
export interface TokenUsage { fresh: number; cached: number; output: number; calls?: number }
// 1234 -> "1.2k", 3456789 -> "3.5M".
export const tokens = (value: number) => value >= 1e6 ? `${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}k` : String(value)
export type NodeKind = 'core' | 'cluster' | 'folder' | 'file' | 'ask' | 'thought' | 'stage' | 'case' | TrailGroup
// What a program check recorded about one thing it found (case.ts).
export interface Finding { program: string; confidence: 'certain' | 'likely' | 'unsure'; why: string; kind: string; more: number; sub?: string; flag?: string; hub?: boolean; total?: number }
export interface MindNode {
  key: string; name: string; detail: string; kind: NodeKind; path?: string
  parent: MindNode | null; children: MindNode[]; depth: number; leaves: number
  p: V3; goal: V3; lat: number; jitter: V3; twinkle: number; touched: number
  related: Set<MindNode>; sx?: number; sy?: number; sz?: number
  edited: boolean; added: number; removed: number
  // How many steps in the current window ended here; nodes the agent keeps returning to grow.
  visits: number
  lastAt?: number; compacted?: boolean; taskCore?: MindNode; taskGoal?: V3; taskAnchor?: boolean; taskOrbits?: Map<MindNode, V3>
  launchEvent?: string
  thoughtEvent?: TrailEvent
  system?: boolean
  analyzed?: boolean
  actorId?: string; status?: string
  // A helper agent: its model, the step it is on, its report back, and when (Date.now()) this view saw it stop working.
  model?: string; step?: string; report?: string; finishedAt?: number; brief?: string; usage?: TokenUsage | null
  parentAgent?: MindNode; vendor?: string; rest?: number; limits?: AgentLimits
  // The MCP app the latest step here went through.
  mcp?: string
  // A stage of work: what it was, the steps it holds, and when it appeared (ms, 0 when it was already there).
  phase?: Phase; eventIds?: string[]; born?: number
  finding?: Finding
}
export interface MindEdge { a: MindNode; b: MindNode; lift: number; jitter: V3 }
export interface Fresh { event: TrailEvent; chain: MindNode[]; note: string }
export interface ArchitectureSnapshot {
  root: string; files: string[]; edges: { from: string; to: string; line: number; kind: string }[]
  external: { name: string; count: number; kind?: string }[]; limited: boolean; limits: string[]; analyzedAt?: string; unavailable?: boolean
}
export interface Dependency extends MindEdge { line: number; kind: string }

const TAU = Math.PI * 2
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const short = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text
const clusters: Record<Exclude<NodeKind, 'core' | 'cluster' | 'folder' | 'file' | 'thought' | 'stage' | 'case'>, string> = { ask: 'you', search: 'searches', shell: 'commands', web: 'web', agent: 'agents', tool: 'tools', image: 'images', mcp: 'apps' }
// Oldest leaves of a kind fade out past these counts so a long chat stays readable.
const caps: Partial<Record<NodeKind, number>> = { file: 140, ask: 24, search: 18, shell: 18, web: 14, agent: 10, tool: 14, image: 24, mcp: 14 }
// ` +12 −3` for an edit step that changed lines, otherwise nothing.
export const diffText = (event: { change?: string; status?: string; added?: number; removed?: number }) =>
  event.change === 'edit' && event.status !== 'failed' && (event.added || event.removed) ? ` +${event.added || 0} −${event.removed || 0}` : ''
const slash = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '')
// Each stage of work lights up in its own part of the sky, like areas of a brain.
const regions: Record<Phase, V3> = { research: [-1.08, .38, .42], plan: [-.22, 1.02, .18], build: [1.08, .32, .36], test: [.58, -.78, .52], ship: [-.62, -.74, -.46] }

interface Part { key: string; name: string; detail: string; kind: NodeKind; path?: string }

export class MindGraph {
  root: MindNode
  nodes = new Map<string, MindNode>()
  assoc = new Map<string, MindEdge>()
  dependencies: Dependency[] = []
  architecture = false
  maxDepth = 2
  private seen = new Set<string>()
  // What each file step did to its file. Steps change after they first appear
  // (a result arrives, an edit fails), so these are re-read on every update.
  private fileKeys = new Map<string, string>()
  private changes = new Map<string, { key: string; edit: boolean; added: number; removed: number }>()
  private counted = true
  private clock = 0
  compactAt = 0
  archivedNodes: MindNode[] = []
  thoughtRanks = new Map<MindNode, number>()
  inspectingTask: MindNode | null = null
  private systemSlots = new Map<string, number>()
  private dirty = true
  events = new Map<string, TrailEvent>()
  // Files with a finished edit, kept here so the renderer does not scan every event each frame.
  completedFiles = new Set<string>()
  private eventNodes = new Map<string, string>()

  nodeFor(eventId: string) { return this.nodes.get(this.eventNodes.get(eventId) || '') || null }
  fileFor(path: string) { const key = slash(path).toLowerCase(); return [...this.nodes.values()].find(node => node.kind === 'file' && node.path && slash(node.path).toLowerCase() === key) }
  systemFor(node: MindNode): MindNode {
    for (let at: MindNode | null = node; at; at = at.parent) if (at.system) return at
    return this.root
  }
  setArchitecture(snapshot: ArchitectureSnapshot | null, cwd: string) {
    this.architecture = !!snapshot; this.dependencies = []
    const recorded = new Set(this.eventNodes.values()), wanted = new Set((snapshot?.files || []).map(file => slash(file).toLowerCase()))
    for (const node of [...this.nodes.values()]) if (node.analyzed && node.kind === 'file') {
      node.analyzed = false
      if ((!snapshot || !node.path || !wanted.has(slash(node.path).toLowerCase())) && !recorded.has(node.key)) this.remove(node)
    }
    for (const file of snapshot?.files || []) {
      const parts = this.baseParts({ id: '', at: '', kind: 'tool', group: 'file', path: file }, cwd) || []
      let parent = this.root
      for (const part of parts) parent = this.nodes.get(part.key) || this.make(part, parent)
      parent.analyzed = true
    }
    if (this.dirty) this.layout()
    for (const edge of snapshot?.edges || []) {
      const a = this.fileFor(edge.from), b = this.fileFor(edge.to)
      if (a && b) this.dependencies.push({ a, b, line: edge.line, kind: edge.kind, lift: .08, jitter: [0, 0, 0] })
    }
  }
  eventsFor(key: string) {
    const node = this.nodes.get(key)
    if (node?.kind === 'ask' && node.taskAnchor) return [...this.events.values()].filter(event => event.id === key.slice(4) || event.turn === key.slice(4))
    if (node?.system && !node.actorId) {
      const inside = (target: MindNode | undefined): boolean => !!target && (target === node || inside(target.parent || undefined))
      return [...this.events.values()].filter(event => inside(this.nodes.get(this.eventNodes.get(event.id) || '')))
    }
    if (node?.eventIds) { const ids = new Set(node.eventIds); return [...this.events.values()].filter(event => ids.has(event.id)) }
    return [...this.events.values()].filter(event => node?.actorId ? event.actorId === node.actorId : this.eventNodes.get(event.id) === key)
  }

  // Stage nodes hang off the core without taking a patch of its sky.
  setStages(stages: Stage[], fresh: boolean) {
    const keys = new Set(stages.map(stage => stage.key))
    for (const node of this.nodes.values()) if (node.kind === 'stage' && !keys.has(node.key)) this.remove(node)
    const seen = new Map<Phase, number>()
    for (const stage of stages) {
      let node = this.nodes.get(stage.key)
      if (!node) {
        node = this.make({ key: stage.key, name: stage.phase, detail: '', kind: 'stage' }, this.root, false)
        node.born = fresh ? Date.now() : 0
      }
      const steps = stage.eventIds.length, touched = new Set(stage.eventIds.map(id => this.eventNodes.get(id)).filter(Boolean)).size
      node.phase = stage.phase; node.status = stage.status; node.eventIds = stage.eventIds
      node.detail = `${stage.status} · ${steps} step${steps === 1 ? '' : 's'}${touched ? ` · ${touched} place${touched === 1 ? '' : 's'}` : ''}`
      // A stage that comes back in the same request opens beside the earlier one.
      const again = seen.get(stage.phase) || 0, region = regions[stage.phase], turn = again * 1.9
      seen.set(stage.phase, again + 1)
      node.goal = [region[0] + Math.cos(turn) * .2 * Math.min(1, again), region[1] + Math.sin(turn) * .16 * Math.min(1, again), region[2] - again * .08]
      if (node.born !== undefined && !node.p.some(Boolean)) node.p = [region[0] * .3, region[1] * .3, region[2] * .3]
    }
  }

  // What a program check found replaces any earlier case. Like stages, its hubs hang off
  // the core without taking a patch of its sky; none is drawn until the case's shape stands.
  setCase(parts: { key: string; name: string; detail: string; path?: string; finding: Finding; parts: unknown[] }[]) {
    for (const node of [...this.nodes.values()]) if (node.finding?.hub) this.remove(node)
    const add = (part: (typeof parts)[number], parent: MindNode, attach: boolean) => {
      const node = this.make({ key: part.key, name: part.name, detail: part.detail, kind: 'case', ...(part.path ? { path: part.path } : {}) }, parent, attach)
      node.finding = part.finding
      for (const child of part.parts as (typeof parts)) add(child, node, true)
    }
    for (const part of parts) add(part, this.root, false)
  }

  setCollaborators(agents: Collaborator[]) {
    const ids = new Set(agents.map(agent => agent.id)), finished: MindNode[] = []
    for (const node of this.nodes.values()) if (node.actorId && !ids.has(node.actorId)) this.remove(node)
    for (const agent of agents) {
      const key = `collaborator:${agent.id}`
      const node = this.nodes.get(key) || this.make({ key, name: agent.name, detail: agent.name, kind: 'agent' }, this.root)
      // Seen working and now not: the helper finished, failed or was stopped while this view was open.
      const ended = node.status === 'running' && agent.status !== 'running'
      if (ended) { node.finishedAt = Date.now(); finished.push(node) } else if (agent.status === 'running') node.finishedAt = undefined
      node.actorId = agent.id; node.name = agent.name; node.status = agent.status
      node.launchEvent = agent.parentInferred ? undefined : agent.parentEventId
      node.model = agent.model; node.step = agent.step; node.report = agent.report; node.brief = agent.brief; node.usage = agent.usage
      node.vendor = agent.vendor; node.rest = agent.rest; node.limits = agent.limits
      node.detail = `${agent.parentInferred ? 'parent inferred from exact task text · ' : ''}${agent.status} · ${agent.detail === 'available' ? 'recorded activity' : 'details unavailable'}`
    }
    for (const agent of agents) {
      const node = this.nodes.get(`collaborator:${agent.id}`)!
      node.parentAgent = agent.parentId ? this.nodes.get(`collaborator:${agent.parentId}`) : undefined
    }
    return finished
  }

  // Removes every place no step in the current trail leads to (with its empty clusters), so
  // the map is exactly the trail it was given. Agents and stages are managed on their own.
  private sweep() {
    const live = new Set<MindNode>([this.root])
    for (const key of this.eventNodes.values()) for (let at = this.nodes.get(key) || null; at && !live.has(at); at = at.parent) live.add(at)
    for (const node of [...this.nodes.values()])
      if (!live.has(node) && !node.actorId && node.kind !== 'stage' && node.kind !== 'case' && this.nodes.has(node.key) && !node.children.some(child => live.has(child))) this.remove(node)
  }

  constructor() { this.root = this.make({ key: 'core', name: 'core', detail: '', kind: 'core' }, null) }

  private make(part: Part, parent: MindNode | null, attach = true): MindNode {
    const node: MindNode = {
      ...part, parent, children: [], depth: parent ? parent.depth + 1 : 0, leaves: 1,
      p: parent ? [...parent.p] as V3 : [0, 0, 0], goal: [0, 0, 0], lat: 0,
      jitter: [rand(-1, 1), rand(-1, 1), rand(-1, 1)], twinkle: rand(0, TAU), touched: 0, visits: 0, related: new Set(),
      edited: false, added: 0, removed: 0,
    }
    this.nodes.set(part.key, node)
    if (attach) parent?.children.push(node)
    this.dirty = true
    if (part.kind === 'file') this.counted = false
    return node
  }

  private parts(event: TrailEvent, cwd: string): Part[] | null {
    const parts = this.baseParts(event, cwd)
    const actor = event.actorId && event.actorId !== 'main' ? this.nodes.get(`collaborator:${event.actorId}`) : null
    if (!actor || !parts || event.group === 'file') return parts
    return [{ key: actor.key, name: actor.name, detail: actor.detail, kind: 'agent' }, ...parts.map(part => ({ ...part, key: `${actor.key}/${part.key}` }))]
  }

  private baseParts(event: TrailEvent, cwd: string): Part[] | null {
    if (event.kind === 'thought' && event.text?.trim()) return [
      { key: `thought:${event.id}`, name: short(event.text.trim(), 72), detail: event.fullText || event.text, kind: 'thought' },
    ]
    if (event.kind === 'ask') return [
      { key: 'c:ask', name: clusters.ask, detail: 'Your messages', kind: 'cluster' },
      { key: `ask:${event.id}`, name: short(event.text || 'message', 38), detail: event.text || '', kind: 'ask' },
    ]
    if (event.kind !== 'tool' || !event.group) return null
    if (event.group === 'file' && event.path) {
      const file = slash(event.path), root = slash(cwd)
      const inside = file.toLowerCase().startsWith(`${root.toLowerCase()}/`)
      let names = inside ? [root.split('/').pop() || root, ...file.slice(root.length + 1).split('/')] : file.split('/').filter(Boolean)
      // Long paths outside the project keep the drive, the last folders and the file.
      if (!inside && names.length > 5) names = [names[0], '…', ...names.slice(-3)]
      const parts: Part[] = []
      let key = inside ? 'f:project' : 'f:'
      let real = inside ? root : ''
      names.forEach((name, index) => {
        key = index || !inside ? `${key}/${name.toLowerCase()}` : key
        real = index || !inside ? (real ? `${real}/${name}` : name) : real
        const last = index === names.length - 1
        parts.push({ key, name, detail: name === '…' ? '' : real, kind: last ? 'file' : index ? 'folder' : 'cluster', ...(last ? { path: event.path } : {}) })
      })
      return parts
    }
    const kind = event.group === 'file' ? 'tool' : event.group
    // One node per app reached over MCP; the tool and its target are its detail.
    if (kind === 'mcp') return [
      { key: 'c:mcp', name: clusters.mcp, detail: 'Apps reached over MCP', kind: 'cluster' },
      { key: `mcp:${(event.mcp || 'app').toLowerCase()}`, name: short(event.mcp || 'app', 36), detail: `MCP · ${event.mcp} · ${event.tool}${event.target && event.target !== event.tool ? ` · ${event.target}` : ''}`, kind },
    ]
    const target = event.target || event.tool || kind
    return [
      { key: `c:${kind}`, name: clusters[kind], detail: '', kind: 'cluster' },
      // Every image is its own node, and keeps its link so it can be shown again.
      { key: kind === 'image' ? event.id : `${kind}:${target.toLowerCase()}`, name: short(target, 36), detail: event.detail || (event.tool ? `${event.tool} · ${target}` : target), kind, ...(kind === 'image' ? { path: event.path } : {}) },
    ]
  }

  private chain(parts: Part[]): MindNode[] {
    const chain = [this.root]
    for (const part of parts) {
      const parent = chain[chain.length - 1]
      const node = this.nodes.get(part.key) ?? this.make(part, parent)
      node.touched = this.clock
      chain.push(node)
    }
    return chain
  }

  link(a: MindNode, b: MindNode) {
    if (a === b || b.parent === a || a.parent === b) return
    const key = [a.key, b.key].sort().join('|')
    if (this.assoc.has(key)) return
    this.assoc.set(key, { a, b, lift: .22, jitter: [rand(-1, 1), rand(-1, 1), rand(-1, 1)] })
    a.related.add(b); b.related.add(a)
  }

  // Adds the trail's new events and returns them with the path from the core to what each touched.
  update(trail: TrailEvent[], cwd: string): Fresh[] {
    const fresh: Fresh[] = []
    this.events = new Map(trail.map(event => [event.id, event]))
    for (const event of trail) {
      if (!this.seen.has(event.id)) {
        this.seen.add(event.id)
        this.clock++
        const parts = this.parts(event, cwd)
        const chain = parts ? this.chain(parts) : [this.root]
        const end = chain[chain.length - 1]
        this.eventNodes.set(event.id, end.key)
        // The latest step decides whether the path to this node was through an app.
        if (end !== this.root) end.mcp = event.mcp
        if (event.actorId && event.actorId !== 'main') {
          const actor = this.nodes.get(`collaborator:${event.actorId}`)
          if (actor && end !== this.root) this.link(actor, end)
        }
        if (event.turn) { const ask = this.nodes.get(`ask:${event.turn}`) || this.nodes.get(`collaborator:${event.actorId}/ask:${event.turn}`); if (ask && end !== this.root) this.link(ask, end) }
        if (end.kind === 'file') this.fileKeys.set(event.id, end.key)
        const note = event.kind === 'ask' ? 'your message' : event.kind === 'reply' ? 'reply' : event.kind === 'thought' ? 'thinking' : `${event.tool}${diffText(event)}${event.status === 'failed' ? ' · failed' : ''}`
        fresh.push({ event, chain, note })
      }
      const end = this.nodeFor(event.id)
      if (end && end !== this.root) {
        const at = Date.parse(event.at)
        for (let node: MindNode | null = end; node && node !== this.root; node = node.parent)
          if (Number.isFinite(at)) node.lastAt = Math.max(node.lastAt || 0, at)
        if (!end.actorId) end.status = event.status
        if (event.kind === 'thought') {
          end.thoughtEvent = event
          end.name = short(event.text || '', 72)
          end.detail = event.fullText || event.text || ''
        }
        const helper = event.actorId && event.actorId !== 'main' ? this.nodes.get(`collaborator:${event.actorId}`) : undefined
        if (helper && Number.isFinite(at)) helper.lastAt = Math.max(helper.lastAt || 0, at)
        if (end.kind === 'file' || event.kind === 'thought') {
          const owner = helper || this.nodes.get(`ask:${event.turn}`)
          end.taskCore = owner
          if (owner) {
            if (!owner.taskAnchor) this.dirty = true
            owner.taskAnchor = true
            this.link(owner, end)
          }
        }
      }
      const key = this.fileKeys.get(event.id)
      if (key) this.tally(event, key)
    }
    // Bound bookkeeping to the payload window, then drop the places only older steps led to.
    for (const id of this.seen) if (!this.events.has(id)) { this.seen.delete(id); this.eventNodes.delete(id); this.fileKeys.delete(id); this.changes.delete(id); this.counted = false }
    this.sweep()
    if (!this.counted) this.recount()
    if (fresh.length) this.prune()
    if (this.dirty) this.layout()
    this.completedFiles = new Set([...this.events.values()].filter(event => event.change === 'edit' && event.status === 'completed').map(event => this.eventNodes.get(event.id)).filter((key): key is string => !!key))
    const thoughts = [...this.nodes.values()].filter(node => node.kind === 'thought')
      .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0) || b.touched - a.touched)
    this.thoughtRanks = new Map(thoughts.map((node, rank) => [node, rank]))
    const orbitCounts = new Map<MindNode, number>()
    for (const node of this.nodes.values()) {
      node.compacted = !!(this.compactAt && node.lastAt && node.lastAt < this.compactAt)
      const owner = node.taskCore
      node.taskGoal = undefined
      if (!owner) continue
      node.taskOrbits = new Map()
      for (const task of new Set([owner, ...node.related])) {
        if (!task.taskAnchor || !this.nodes.has(task.key)) continue
        const slot = orbitCounts.get(task) || 0
        orbitCounts.set(task, slot + 1)
        const angle = slot * 2.399963, radius = .22 + .042 * Math.sqrt(slot)
        const goal: V3 = [task.goal[0] + Math.cos(angle) * radius, task.goal[1] + Math.sin(angle) * radius * .78, task.goal[2] + .09 * Math.sin(angle * 1.7)]
        node.taskOrbits.set(task, goal)
        if (task === owner) node.taskGoal = goal
      }
    }
    this.archivedNodes = [...this.nodes.values()].filter(node => node.compacted)
    if (fresh.length) this.revisit()
    return fresh
  }

  recentThought(node: MindNode) {
    return (this.thoughtRanks.get(node) ?? Infinity) < 5
  }

  // Age by subsequent recorded steps, not elapsed time: quiet work never vanishes.
  prominence(node: MindNode) {
    if (node === this.root || node.kind === 'stage' || node.kind === 'case' || node.status === 'running' || node.status === 'failed') return 1
    if (this.architecture && (node.analyzed || node.system)) return node.visits ? .85 : .45
    const age = Math.max(0, this.clock - node.touched)
    return Math.max(node.edited ? .3 : node.system ? .38 : .12, Math.exp(-age / 28))
  }

  // Visits count the steps in the current window that ended on each node.
  private revisit() {
    for (const node of this.nodes.values()) node.visits = 0
    for (const key of this.eventNodes.values()) { const node = this.nodes.get(key); if (node && node !== this.root) node.visits++ }
  }

  private tally(event: TrailEvent, key: string) {
    // A service older than the read/edit split sends no `change`; the tool's name still tells.
    const change = event.change ?? (/^(Edit|MultiEdit|Write|NotebookEdit|apply_patch)$/.test(event.tool || '') ? 'edit' : 'read')
    const edit = change === 'edit' && event.status !== 'failed'
    const next = { key, edit, added: edit ? event.added || 0 : 0, removed: edit ? event.removed || 0 : 0 }
    const last = this.changes.get(event.id)
    if (last && last.edit === next.edit && last.added === next.added && last.removed === next.removed) return
    this.changes.set(event.id, next)
    this.counted = false
  }

  private recount() {
    this.counted = true
    for (const node of this.nodes.values()) if (node.kind === 'file') { node.edited = false; node.added = 0; node.removed = 0 }
    for (const change of this.changes.values()) {
      const node = this.nodes.get(change.key)
      if (!node || !change.edit) continue
      node.edited = true; node.added += change.added; node.removed += change.removed
    }
  }

  private remove(node: MindNode) {
    if (!node.parent) return
    for (const child of [...node.children]) this.remove(child)
    node.parent.children = node.parent.children.filter(child => child !== node)
    this.nodes.delete(node.key)
    for (const other of node.related) other.related.delete(node)
    for (const [key, edge] of this.assoc) if (edge.a === node || edge.b === node) this.assoc.delete(key)
    const parent = node.parent
    if (!parent.children.length && (parent.kind === 'folder' || parent.kind === 'cluster')) this.remove(parent)
    this.dirty = true
  }

  private prune() {
    for (const [kind, cap] of Object.entries(caps) as [NodeKind, number][]) {
      const leaves = [...this.nodes.values()].filter(node => node.kind === kind && !node.children.length && !node.actorId && !node.analyzed && !node.taskAnchor)
      if (leaves.length <= cap) continue
      // Files that were only read go before changed ones.
      leaves.sort((a, b) => Number(a.edited) - Number(b.edited) || a.touched - b.touched).slice(0, leaves.length - cap).forEach(node => this.remove(node))
    }
  }

  radius(depth: number) { return depth === 0 ? 0 : .26 + .9 * (depth - 1) / Math.max(1, this.maxDepth - 1) }

  // Each node owns a patch of sky; its children split it, alternating longitude and latitude.
  private layout() {
    this.dirty = false
    let deepest = 2
    const count = (node: MindNode): number => { deepest = Math.max(deepest, node.depth); return (node.leaves = node.children.length ? node.children.reduce((sum, child) => sum + count(child), 0) : 1) }
    count(this.root)
    this.maxDepth = deepest
    const place = (node: MindNode, lon0: number, lon1: number, lat0: number, lat1: number, splitLon: boolean) => {
      const lon = (lon0 + lon1) / 2 + (node.depth ? node.jitter[0] * .04 : 0)
      const lat = (lat0 + lat1) / 2 + (node.depth ? node.jitter[1] * .03 : 0)
      const r = this.radius(node.depth) * (node.kind === 'file' ? 1 + node.jitter[2] * .03 : 1)
      node.lat = lat
      node.goal = [Math.cos(lat) * Math.sin(lon) * r, Math.sin(lat) * r, Math.cos(lat) * Math.cos(lon) * r]
      let acc = 0
      for (const child of node.children) {
        const f0 = acc / node.leaves, f1 = (acc + child.leaves) / node.leaves
        acc += child.leaves
        if (splitLon) place(child, lon0 + (lon1 - lon0) * f0, lon0 + (lon1 - lon0) * f1, lat0, lat1, false)
        else place(child, lon0, lon1, lat0 + (lat1 - lat0) * f0, lat0 + (lat1 - lat0) * f1, true)
      }
    }
    place(this.root, 0, TAU, -1.12, 1.12, true)
    // Stable work systems: folder membership is recorded, never a guessed dependency.
    // Allocate a slot once, so adding another component does not reshuffle the galaxy.
    const systems = [...this.root.children.filter(node => node.kind !== 'thought'), ...[...this.nodes.values()].filter(node => node.kind === 'folder' && node.children.some(child => child.kind === 'file'))].slice(0, 32)
    for (const node of this.nodes.values()) node.system = false
    for (const key of this.systemSlots.keys()) if (!systems.some(node => node.key === key)) this.systemSlots.delete(key)
    const placeSystem = (hub: MindNode) => {
      let slot = this.systemSlots.get(hub.key)
      if (slot === undefined) { slot = 0; const used = new Set(this.systemSlots.values()); while (used.has(slot)) slot++; this.systemSlots.set(hub.key, slot) }
      const angle = slot * 2.399963, reach = .65 + .24 * Math.sqrt(slot)
      hub.goal = [Math.cos(angle) * reach, Math.sin(angle) * reach * .68, Math.sin(angle * 2) * .3]
      hub.system = true
      const placeChildren = (parent: MindNode, depth: number) => {
        const children = parent.children.filter(child => !systems.includes(child))
        children.forEach((child, index) => {
          const angle = index * 2.399963 + depth * .8
          const reach = .13 + .055 * Math.sqrt(index + 1)
          child.goal = [parent.goal[0] + Math.cos(angle) * reach, parent.goal[1] + Math.sin(angle) * reach * .7, parent.goal[2] + Math.sin(angle * 1.7) * .12]
          placeChildren(child, depth + 1)
        })
      }
      placeChildren(hub, 0)
    }
    systems.forEach(placeSystem)
  }

  // Another shape for the map (the archive): where it puts a node instead of its place on the sphere.
  shape: ((node: MindNode) => V3) | null = null

  // New and moved nodes drift to their place instead of jumping.
  step(dt: number) {
    const k = Math.min(1, dt * 1.8)
    for (const node of this.nodes.values()) {
      const orbit = this.inspectingTask && node.taskOrbits?.get(this.inspectingTask)
      const goal = this.shape?.(node) ?? ((!this.architecture && (orbit || (node.kind === 'thought' && node.taskGoal))) || node.goal)
      // A file currently being worked on eases out of its component, then settles
      // back as later steps arrive. This is recorded recency, not claimed completion.
      const lift = !this.shape && node.kind === 'file' ? Math.max(0, 1 - (this.clock - node.touched) / 8) * .1 : 0
      for (let i = 0; i < 3; i++) node.p[i] += (goal[i] + (i === 1 ? lift : 0) - node.p[i]) * k
    }
  }

  find(query: string, among: (node: MindNode) => boolean = () => true): MindNode | null {
    const q = query.trim().toLowerCase()
    if (!q) return null
    let best: MindNode | null = null, score = 0
    for (const node of this.nodes.values()) {
      if (node === this.root || !among(node)) continue
      const name = node.name.toLowerCase(), detail = node.detail.toLowerCase()
      const value = name === q ? 100 : name.startsWith(q) ? 70 : name.includes(q) ? 55 : detail.includes(q) ? 30 : 0
      if (value + (value ? node.touched / 1e6 : 0) > score) { score = value + node.touched / 1e6; best = node }
    }
    return best
  }

  pathTo(node: MindNode) { const chain: MindNode[] = []; for (let at: MindNode | null = node; at; at = at.parent) chain.unshift(at); return chain }
}
