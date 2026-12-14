// The archive: an alternative shape the map takes while the agent looks through
// files. The files this chat touched grow out of the core as a neural tree that
// fills a ball around it: the core is the root, drives and top-level folders branch
// from it in every direction, folders split into subfolders and every file is a leaf
// at the end of a glowing filament. The ring particles fly over to draw the filaments
// and the file nodes move onto their leaves. Only touched paths are shown,
// with what else sits in those folders as faint side branches, never a listing of the disk.
import type { MindGraph, MindNode, TrailEvent, V3 } from './graph'
import { phaseOf } from './stages'

const image = /\.(?:png|jpe?g|gif|webp|bmp|svg|tiff?|avif|exr|hdr|tga|psd)$/i

// What else is in a folder the chat touched. Not used in OmniTool yet (no folder listing is asked for).
export interface Listing { files: string[]; more: number; folders: number }
// Folders are matched by path, ignoring slash direction and case.
export const folderKey = (dir: string) => dir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
export const folderOf = (file: string) => { const slash = file.replace(/\\/g, '/'); return slash.slice(0, Math.max(0, slash.lastIndexOf('/'))) }
// Untouched files from a listing add at most this many faint leaves to a folder.
const GHOSTS = 12

// A branch of the tree (one per top-level folder or drive) and its farthest point from the core.
export interface Room { name: string; tip: V3 }
// A shape the map can take (the archive, or the web in web.ts). Both are drawn by the same
// renderer code: the ring particles fly to `dots`, and nodes move to `spots`.
export interface Archive {
  kind: 'archive' | 'web'
  sig: string
  // The branches of the file tree (named rooms from when the archive was drawn as rooms).
  rooms: Room[]
  // Where each file-tree node stands in the room, and which room it belongs to.
  spots: Map<string, V3>; roomOf: Map<string, number>
  // The file leaves, framed when they are images.
  boxes: { node: MindNode; frame: boolean }[]
  // The folders behind the leaves, which can be listed; the files listed there that the chat
  // never touched, drawn faint; and notes for what did not fit ("+12 more").
  dirs: string[]
  ghosts: { name: string; dir: string; p: V3; room: number; frame: boolean }[]
  notes: { text: string; p: V3 }[]
  // The points that draw the shape, one per ring particle, with the branch each belongs to (-1: none).
  dots: V3[]; owner: Int16Array
  // The radius the shape fills, the leaf size and where its caption stands.
  reach: number; size: number; entrance: V3
  // What the entrance says the shape shows, and how the camera looks at it.
  caption: string; view: { pitch: number; lift: number }
  // The web's search results: the points along each query's thread, lit once opened.
  links: { title: string; url: string; p: V3; opened: boolean; spoke: number }[]
  // Drawn as a file tree, but holding what a program check found (case.ts).
  isCase?: boolean
  taskParents?: Map<string, MindNode>
  strands?: TreeStrand[]
}
export interface TreeStrand {
  points: V3[]; distances: number[]; start: number; depth: number; room: number; app: boolean
}
export type Segment = { a: V3; b: V3; room: number }

// One point per ring particle, spread evenly along every line, with the room (or thread) each belongs to.
export function sampleDots(segs: Segment[], count: number, fit: (p: V3) => V3 = p => p) {
  const total = segs.reduce((sum, seg) => sum + Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]), 0)
  const dots: V3[] = [], owner = new Int16Array(count)
  let at = 0, index = 0
  for (const seg of segs) {
    const len = Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2])
    while (index < count && (index + .5) / count * total <= at + len) {
      const t = len ? ((index + .5) / count * total - at) / len : 0
      dots.push(fit([seg.a[0] + (seg.b[0] - seg.a[0]) * t, seg.a[1] + (seg.b[1] - seg.a[1]) * t, seg.a[2] + (seg.b[2] - seg.a[2]) * t]))
      owner[index++] = seg.room
    }
    at += len
  }
  while (dots.length < count) { dots.push(fit(segs[segs.length - 1].b)); owner[dots.length - 1] = -1 }
  return { dots, owner }
}

// A step that looks through files: a read, a file search or a look-around command.
export const explores = (event: TrailEvent) => event.kind === 'tool' && event.change !== 'edit' && phaseOf(event) === 'research' && (event.group === 'file' || event.group === 'search' || event.group === 'shell')

// Which nodes the archive is built from; it is rebuilt when this changes.
export function archiveSignature(graph: MindGraph) {
  let sig = ''
  for (const node of graph.nodes.values()) if (node.key.startsWith('f:')) sig += `${node.key}\n`
  return sig
}

// A filament from a parent to a child: it leaves the parent heading away from the core and
// arrives heading away from it too, like a nerve.
export function filament(a: V3, b: V3, t: number, out: V3 = [0, 0, 0]): V3 {
  const n = 1 - t, w0 = n * n * n, w1 = 3 * n * n * t, w2 = 3 * n * t * t, w3 = t * t * t
  const pull = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * .4, ka = pull / (Math.hypot(a[0], a[1], a[2]) || 1), kb = pull / (Math.hypot(b[0], b[1], b[2]) || 1)
  for (let i = 0; i < 3; i++) out[i] = w0 * a[i] + w1 * a[i] * (1 + ka) + w2 * b[i] * (1 - kb) + w3 * b[i]
  return out
}

// The ball: hubs sit close around the core and every level reaches further out, up to this radius.
const HUB = .16, REACH = 1.2
// The golden angle between neighbours, and how much of its share of the sphere a branch spreads over.
const GOLDEN = Math.PI * (3 - Math.sqrt(5)), PACK = .8

// Directions for items sharing a cap of the sphere around `axis`, heaviest first: each gets an
// area of the cap in proportion to its weight, the first on the axis and the rest spiralling out.
function fan(axis: V3, half: number, weights: number[]) {
  const side = Math.abs(axis[1]) < .9 ? [0, 1, 0] : [1, 0, 0]
  const ux = axis[1] * side[2] - axis[2] * side[1], uy = axis[2] * side[0] - axis[0] * side[2], uz = axis[0] * side[1] - axis[1] * side[0], ul = Math.hypot(ux, uy, uz)
  const u: V3 = [ux / ul, uy / ul, uz / ul], v: V3 = [axis[1] * u[2] - axis[2] * u[1], axis[2] * u[0] - axis[0] * u[2], axis[0] * u[1] - axis[1] * u[0]]
  const total = weights.reduce((sum, weight) => sum + weight, 0), room = 1 - Math.cos(half)
  let used = 0
  return weights.map((weight, i) => {
    const share = weight / total, cos = 1 - room * (i ? used + share / 2 : 0), sin = Math.sqrt(Math.max(0, 1 - cos * cos)), a = Math.cos(i * GOLDEN), b = Math.sin(i * GOLDEN)
    used += share
    return {
      dir: [0, 1, 2].map(k => axis[k] * cos + (u[k] * a + v[k] * b) * sin) as V3,
      half: weights.length === 1 ? half : Math.acos(1 - room * share * PACK),
    }
  })
}



export type Leaf = { node?: MindNode; ghost?: string }
export type Branch = { node: MindNode; kids: Branch[]; leaves: Leaf[]; dir: string; more: number }

// Use the same three-dimensional fan and dotted filaments as the file tree.
// Only a recorded launch connects a helper to a parent task.
export function buildTaskTree(graph: MindGraph, count: number): Archive | null {
  const branches = new Map<MindNode, Branch>(), parents = new Map<string, MindNode>()
  const roots: Branch[] = []
  for (const node of graph.nodes.values()) {
    if (node.actorId || node.kind === 'ask' && node.key.startsWith('ask:'))
      branches.set(node, { node, kids: [], leaves: [], dir: '', more: 0 })
  }
  for (const [node, branch] of branches) {
    const launch = node.launchEvent ? graph.events.get(node.launchEvent) : undefined
    const owner = launch?.actorId && launch.actorId !== 'main' ? graph.nodes.get(`collaborator:${launch.actorId}`) : graph.nodeFor(launch?.turn || launch?.messageId || '')
    const parent = owner && branches.get(owner)
    let ancestor = owner
    while (ancestor && ancestor !== node) ancestor = parents.get(ancestor.key)
    if (parent && ancestor !== node) {
      parent.kids.push(branch); parents.set(node.key, parent.node)
    } else roots.push(branch)
  }
  const targets = new Map<MindNode, MindNode>()
  for (const event of graph.events.values()) {
    if (event.kind !== 'tool') continue
    const node = graph.nodeFor(event.id)
    const owner = event.actorId && event.actorId !== 'main' ? graph.nodes.get(`collaborator:${event.actorId}`) : graph.nodeFor(event.turn || event.messageId || '')
    if (node && owner && node !== owner) targets.set(node, owner)
  }
  for (const node of graph.nodes.values()) {
    if (branches.has(node) || node.kind === 'core' || node.kind === 'case' || node.kind === 'stage') continue
    if (node.kind === 'thought' && !graph.recentThought(node) && !(graph.inspectingTask && node.taskOrbits?.has(graph.inspectingTask))) continue
    if (node.compacted && !node.edited && node.kind !== 'thought') continue
    const inspected = graph.inspectingTask
    const owner = inspected && node.taskOrbits?.has(inspected) ? inspected : node.taskCore || targets.get(node)
    const parent = owner && branches.get(owner)
    if (parent) {
      parent.leaves.push({ node }); parents.set(node.key, parent.node)
    } else if (node.kind === 'thought' || node.kind === 'file') {
      roots.push({ node, kids: [], leaves: [], dir: '', more: 0 })
    }
  }
  if (!roots.length) return null
  return { kind: 'archive', sig: 'tasks', ...plantTree(roots, count, .42, true), taskParents: parents,
    dirs: [], entrance: [0, 0, 0], caption: '', view: { pitch: .16, lift: 0 }, links: [] }
}
const held = (branch: Branch): number => branch.kids.reduce((sum, kid) => sum + held(kid), branch.leaves.length + (branch.more ? 1 : 0))
const levels = (branch: Branch): number => Math.max(branch.leaves.length || branch.more ? 2 : 1, ...branch.kids.map(kid => 1 + levels(kid)))
const heft = (count: number) => Math.pow(Math.max(1, count), .8)

export function buildArchive(graph: MindGraph, count: number, listings = new Map<string, Listing>()): Archive | null {
  // The project and each drive are hubs off the core, like the file system in an OS map.
  const tops = graph.root.children.filter(node => node.kind === 'cluster' && node.key.startsWith('f:'))
  const dirs: string[] = []
  const grow = (node: MindNode): Branch | null => {
    const files = node.children.filter(child => child.kind === 'file')
    const kids = node.children.filter(child => child.kind !== 'file').map(grow).filter((branch): branch is Branch => !!branch)
    const leaves: Leaf[] = files.map(file => ({ node: file }))
    let more = 0, dir = ''
    if (files.length) {
      dir = folderOf(files.find(file => file.path)?.path || '')
      const listed = dir ? listings.get(folderKey(dir)) : undefined
      if (dir) dirs.push(dir)
      const known = new Set(files.map(file => file.name.toLowerCase())), ghosts = (listed?.files || []).filter(name => !known.has(name.toLowerCase()))
      leaves.push(...ghosts.slice(0, GHOSTS).map(ghost => ({ ghost })))
      more = Math.max(0, ghosts.length - GHOSTS) + (listed?.more || 0)
    }
    return kids.length || leaves.length ? { node, kids, leaves, dir, more } : null
  }
  const hubs = tops.map(grow).filter((branch): branch is Branch => !!branch).sort((a, b) => held(b) - held(a))
  if (!hubs.length) return null
  const tree = plantTree(hubs, count)
  const caption = tree.ghosts.length ? 'FILE TREE · bright: opened by this chat · faint: also in those folders' : 'FILE TREE · only files this chat touched'
  return { kind: 'archive', sig: archiveSignature(graph), ...tree, dirs, entrance: [0, tree.reach + .34, 0], caption, view: { pitch: .16, lift: 0 }, links: [] }
}

// Lays hubs and their branches out in the ball, and samples the points that draw them.
// `hubAt` is how far from the core the hubs stand; `even` fills the whole ball and gives every hub
// the same share of it, for hubs that must all stay readable however little they hold.
export function plantTree(hubs: Branch[], count: number, hubAt = HUB, even = false) {
  // A small tree stays small; a level is the same step out from the core wherever it is.
  const total = hubs.reduce((sum, hub) => sum + held(hub), 0), deep = Math.max(...hubs.map(levels))
  const reach = even ? REACH : Math.min(REACH, .55 + .14 * Math.sqrt(total)), step = (reach - hubAt) / Math.max(1, deep - 1), shell = (depth: number) => hubAt + (depth - 1) * step
  const spots = new Map<string, V3>(), roomOf = new Map<string, number>(), rooms: Room[] = []
  const ghosts: Archive['ghosts'] = [], notes: { text: string; p: V3 }[] = [], segs: Segment[] = [], boxes: Archive['boxes'] = []
  const strands: TreeStrand[] = []
  const curve = (a: V3, b: V3, room: number, depth: number, start: number, app = false) => {
    const points = [a], distances = [0]
    // A small bend normal to the branch also gives radial limbs a silhouette.
    // Zero slope at each end keeps the original directions at the junctions.
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    for (let i = 1; i <= 12; i++) {
      const t = i / 12, q = filament(a, b, t), bend = .11 * Math.sin(Math.PI * t) ** 2
      q[0] += (dy * .6 - dz * .8) * bend
      q[1] -= dx * .6 * bend; q[2] += dx * .8 * bend
      const prev = points[i - 1]
      distances.push(distances[i - 1] + Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]))
      points.push(q); segs.push({ a: prev, b: q, room })
    }
    strands.push({ points, distances, start, depth, room, app })
    return start + distances[distances.length - 1]
  }
  const away = (dir: V3, radius: number): V3 => [dir[0] * radius, dir[1] * radius, dir[2] * radius]
  const reached = (room: number, p: V3) => { if (room >= 0 && Math.hypot(...p) > Math.hypot(...rooms[room].tip)) rooms[room].tip = p }
  // Each room (a lit branch) is a folder straight under a hub, or a hub's own files.
  const place = (branch: Branch, depth: number, room: number, from: V3, hub: boolean, axis: V3, half: number, start: number) => {
    const radius = shell(depth), spot = away(axis, radius), own = hub && branch.leaves.length ? rooms.push({ name: branch.node.name, tip: spot }) - 1 : room
    spots.set(branch.node.key, spot); roomOf.set(branch.node.key, hub ? -1 : room)
    const distance = curve(from, spot, own, depth, start)
    reached(room, spot)
    const items = [
      ...branch.kids.map(kid => ({ kid, weight: heft(held(kid)) })),
      ...branch.leaves.map(leaf => ({ leaf, weight: 1 })),
      ...(branch.more ? [{ more: branch.more, weight: 1 }] : []),
    ] as { kid?: Branch; leaf?: Leaf; more?: number; weight: number }[]
    items.sort((a, b) => b.weight - a.weight)
    fan(axis, half, items.map(item => item.weight)).forEach(({ dir, half: share }, i) => {
      const { kid, leaf, more } = items[i]
      if (kid) place(kid, depth + 1, hub ? rooms.push({ name: kid.node.name, tip: spot }) - 1 : room, spot, false, dir, share, distance)
      else if (more) notes.push({ text: `+${more} more`, p: away(dir, radius + step) })
      else if (leaf) {
        // Leaves stagger along their direction, so a folder is a small cloud and not a skin.
        const p = away(dir, radius + step * (.45 + .55 * ((i * .618) % 1)))
        reached(own, p); curve(spot, p, own, depth + 1, distance, leaf.node?.kind === 'mcp')
        if (leaf.node) { spots.set(leaf.node.key, p); roomOf.set(leaf.node.key, own); boxes.push({ node: leaf.node, frame: image.test(leaf.node.name) }) }
        else ghosts.push({ name: leaf.ghost!, dir: branch.dir, p, room: own, frame: image.test(leaf.ghost!) })
      }
    })
  }
  const lean = Math.hypot(.4, .55, .73)
  fan([.4 / lean, .55 / lean, .73 / lean], Math.PI, hubs.map(hub => even ? 1 : heft(held(hub)))).forEach(({ dir, half }, i) => place(hubs[i], 1, -1, [0, 0, 0], true, dir, half, 0))

  const { dots, owner } = sampleDots(segs, count)
  return { rooms, spots, roomOf, boxes, ghosts, notes, dots, owner, strands, reach, size: .018 }
}
