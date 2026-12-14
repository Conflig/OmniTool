// The web: the shape the map takes while the agent looks things up online. The
// ring particles spin a spiderweb around the core, which sits at its hub. Each
// search gets its own thread, labelled by its query, with the results it returned
// hung along it in order, nearest first. A page the agent opened lands on its
// result's point when it was one; other pages get a thread of their own. Only
// recorded searches, results and fetches are drawn. (The globe of the original is not part of this port.)
import type { MindGraph, MindNode, TrailEvent, V3 } from './graph'
import type { Archive, Segment } from './archive'
import { sampleDots } from './archive'

const RINGS = 8, SPOKES = 9, RESULTS = 10
export const GLOBE = .62
const at = (angle: number, r: number): V3 => [Math.sin(angle) * r, 0, Math.cos(angle) * r]
// A place on the globe turned by `spin`; longitude -spin faces the camera.
export function onGlobe(lat: number, lon: number, spin: number, r = GLOBE): V3 {
  const a = lat * Math.PI / 180, b = lon * Math.PI / 180 + spin
  return [Math.cos(a) * Math.sin(b) * r, Math.sin(a) * r, -Math.cos(a) * Math.cos(b) * r]
}
export const hostOf = (url: string) => { try { return new URL(url).hostname } catch { return '' } }
const sameUrl = (a: string, b: string) => a.replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase() === b.replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase()

// A step that looks something up online.
export const browses = (event: TrailEvent) => event.kind === 'tool' && event.group === 'web'

export function webSignature(graph: MindGraph) {
  let sig = ''
  for (const event of graph.events.values()) if (event.group === 'web') sig += `${event.id}:${event.status}:${event.links?.length || 0}\n`
  return sig
}

export function buildWeb(graph: MindGraph, count: number, globe = false): Archive | null {
  // Around a globe the web starts past its surface and reaches a little further.
  const HUB = globe ? GLOBE + .16 : .2, R = globe ? 1.55 : 1.35
  const ring = (k: number) => HUB + .04 + k * (R - HUB - .04) / (RINGS - 1)
  const nodes = [...graph.nodes.values()].filter(node => node.kind === 'web')
  if (!nodes.length) return null
  const events = (node: MindNode) => graph.eventsFor(node.key).filter(event => event.group === 'web')
  const first = (node: MindNode) => events(node)[0]?.at || ''
  nodes.sort((a, b) => first(a).localeCompare(first(b)))
  // Searches each spin a thread; a fetched page takes its result's point when it was one.
  const searches = nodes.filter(node => events(node).some(event => !event.url))
  const results = searches.flatMap(node => events(node).flatMap(event => event.links || []).slice(0, RESULTS).map((link, i) => ({ node, link, i })))
  const fetched = nodes.filter(node => !searches.includes(node))
  const landed = new Map<MindNode, typeof results[number]>()
  for (const node of fetched) {
    const hit = results.find(result => events(node).some(event => event.url && sameUrl(event.url, result.link.url)))
    if (hit) landed.set(node, hit)
  }
  const threads = [...searches, ...fetched.filter(node => !landed.has(node))]
  const spokes = Math.max(SPOKES, threads.length), angle = (i: number) => i / spokes * Math.PI * 2 + .3

  const spots = new Map<string, V3>(), roomOf = new Map<string, number>(), segs: Segment[] = [], links: Archive['links'] = []
  const opened = new Set(fetched.flatMap(node => events(node).map(event => event.url || '')).filter(Boolean))
  threads.forEach((node, i) => { spots.set(node.key, at(angle(i), searches.includes(node) ? HUB + .06 : ring(3))); roomOf.set(node.key, i) })
  for (const { node, link, i } of results) {
    const spoke = threads.indexOf(node), p = at(angle(spoke), ring(1) + i * (ring(RINGS - 1) - ring(1)) / (RESULTS - 1))
    links.push({ title: link.title, url: link.url, p, opened: [...opened].some(url => sameUrl(url, link.url)), spoke })
  }
  for (const [node, hit] of landed) {
    const link = links.find(item => item.url === hit.link.url && item.spoke === threads.indexOf(hit.node))!
    spots.set(node.key, link.p); roomOf.set(node.key, link.spoke)
  }
  // The web's clusters and agents' nodes gather at the hub.
  for (const node of graph.nodes.values()) if (node.kind === 'cluster' && node.key.endsWith('c:web')) { spots.set(node.key, [0, .06, 0]); roomOf.set(node.key, -1) }

  // Threads from the hub to the rim, and rings sagging a little toward the hub between them.
  for (let i = 0; i < spokes; i++) segs.push({ a: at(angle(i), HUB * .6), b: at(angle(i), R + .08), room: i < threads.length ? i : -1 })
  for (let k = 0; k < RINGS; k++) for (let i = 0; i < spokes; i++) {
    const a = angle(i), b = angle(i + 1), r = ring(k), mid = at((a + b) / 2, r * (.9 + .02 * k / RINGS))
    segs.push({ a: at(a, r), b: mid, room: -1 }, { a: mid, b: at(b, r), room: -1 })
  }
  const { dots, owner } = sampleDots(segs, count)
  return {
    kind: 'web', sig: webSignature(graph), rooms: [], spots, roomOf, boxes: [], dirs: [], ghosts: [], notes: [], dots, owner,
    reach: R, size: .02, entrance: at(Math.PI, R + .2), links, view: { pitch: globe ? -.42 : -1.05, lift: 0 },
    caption: `WEB · ${links.length ? 'bright: pages opened · faint: results not opened' : 'pages this chat opened'}${globe ? ' · on the globe: ≈ where each server answered from, by IP (IP geolocation by DB-IP)' : ''}`,
  }
}
