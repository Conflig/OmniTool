// Turns the main process's MindSnapshot (every agent of the project and their steps) into what
// the map draws, and decides what the default "active only" view keeps.
import type { MindAgent, MindPlanWindow, MindSnapshot, MindTrailEvent } from '@shared/types';
import type { AgentLimits, Collaborator, MindNode, TrailEvent } from './graph';
import { AGENT_PALETTE, setAgentColor } from './constellation';

// Active only: a place (file, search, command, thought) stays on the map for LIVE_WINDOW_MS
// after its last step and fades out over the last LIVE_FADE_MS of that time. One minute is
// long enough to see what an agent did between two polls and while it thinks, and short enough
// that with 3-5 agents the map shows the work of now rather than of the last hour.
export const LIVE_WINDOW_MS = 60_000;
export const LIVE_FADE_MS = 15_000;
// An agent that stopped working rests (shrinks) over this time; the main process drops it after
// ten minutes of rest (mindFeed.ts REST_KEEP_MS).
export const REST_AFTER_MS = 90_000;
// A failed step makes the core red for this long, unless something newer happened.
const FAILED_SHOWS_MS = 20_000;

const atMs = (event: { at: string }) => Date.parse(event.at) || 0;
const pct = (w: MindPlanWindow) => (w.usedPercent === null ? 'unknown' : `${Math.round(w.usedPercent)}%`);

export function limitsText(agent: MindAgent): string {
  const ctx = agent.context && agent.context.window ? `${Math.round((agent.context.used / agent.context.window) * 100)}%${agent.context.estimated ? '~' : ''}` : 'unknown';
  return `5h ${pct(agent.plan.fiveHour)} · wk ${pct(agent.plan.weekly)} · ctx ${ctx}`;
}

export function agentLimits(agent: MindAgent): AgentLimits {
  return {
    plan: agent.plan.fiveHour.usedPercent === null ? null : agent.plan.fiveHour.usedPercent / 100,
    context: agent.context && agent.context.window ? agent.context.used / agent.context.window : null,
    text: limitsText(agent)
  };
}

const liveStatus = (agent: MindAgent) => agent.status === 'working' || agent.status === 'waiting' || agent.status === 'running';

export interface MindModel {
  trail: TrailEvent[];
  collaborators: Collaborator[];
  // Event ids that stay at full strength in active-only (each live agent's current step and thought).
  pinned: Set<string>;
  // The agent whose stages and task the core shows: the most recently active working one.
  focus: MindAgent | null;
  mood: 'working' | 'idle' | 'waiting' | 'failed' | 'stopped';
  quietSince: number | null;
  // The highest 5-hour plan share spent among working agents; null when none is known.
  plan: number | null;
}

const slots = new Map<string, number>();
/** Gives each agent a palette slot that it keeps while shown; freed slots are reused. */
function colourAgents(agents: MindAgent[]) {
  const keys = new Set(agents.map((a) => a.key));
  for (const key of slots.keys()) if (!keys.has(key)) slots.delete(key);
  for (const agent of agents) {
    if (!slots.has(agent.key)) {
      const used = new Set(slots.values());
      let slot = 0;
      while (used.has(slot) && slot < AGENT_PALETTE.length) slot++;
      slots.set(agent.key, slot % AGENT_PALETTE.length);
    }
    setAgentColor(agent.key, AGENT_PALETTE[slots.get(agent.key)!]);
  }
}
export const agentRgb = (key: string) => AGENT_PALETTE[slots.get(key) ?? 0];

export function buildModel(snapshot: MindSnapshot, fullMind: boolean, now = Date.now()): MindModel {
  const agents = snapshot.agents;
  colourAgents(agents);
  const byKey = new Map(agents.map((a) => [a.key, a]));
  const pinned = new Set<string>();
  const perAgent = new Map<string, MindTrailEvent[]>();
  for (const event of snapshot.trail) {
    const list = perAgent.get(event.actorId || '') || [];
    list.push(event);
    perAgent.set(event.actorId || '', list);
  }
  for (const [key, events] of perAgent) {
    const agent = byKey.get(key);
    if (!agent || !liveStatus(agent)) continue;
    // A live agent always shows its current step(s), the files of its newest step and its latest thought.
    const lastTool = [...events].reverse().find((e) => e.kind === 'tool');
    const lastThought = [...events].reverse().find((e) => e.kind === 'thought' || e.kind === 'reply');
    for (const e of events) if (e.kind === 'tool' && e.status === 'running') pinned.add(e.id);
    if (lastTool) for (const e of events) if (e.kind === 'tool' && Math.abs(atMs(e) - atMs(lastTool)) < 1500) pinned.add(e.id);
    if (lastThought) pinned.add(lastThought.id);
  }
  // A running step of an agent that is no longer working is not pinned: it expires like the rest.
  const trail = (fullMind ? snapshot.trail : snapshot.trail.filter((e) => pinned.has(e.id) || now - atMs(e) < LIVE_WINDOW_MS))
    .map((e) => ({ ...e, status: e.status === 'running' && !liveStatus(byKey.get(e.actorId || '') || ({ status: 'idle' } as MindAgent)) ? 'unknown' as const : e.status })) as TrailEvent[];

  const collaborators: Collaborator[] = agents.map((agent) => {
    const quietFor = now - Math.max(agent.lastEventAt || 0, agent.updatedAt || 0);
    const rest = liveStatus(agent) ? 0 : Math.max(0, Math.min(1, quietFor / REST_AFTER_MS));
    return {
      id: agent.key,
      name: agent.name,
      status: agent.status === 'working' ? 'running' : agent.status === 'idle' ? 'idle' : agent.status,
      detail: 'available',
      truncated: agent.truncated,
      parentEventId: agent.parentEventId,
      parentId: agent.parentKey,
      vendor: agent.vendor,
      model: agent.model,
      step: agent.waitingFor ? `needs input: ${agent.waitingFor}` : agent.step,
      report: agent.report,
      brief: agent.brief,
      usage: agent.usage || null,
      rest,
      limits: agentLimits(agent)
    };
  });

  const foreground = agents.filter((a) => !a.parentKey);
  const working = foreground.filter((a) => a.status === 'working');
  const focus = [...working].sort((a, b) => b.lastEventAt - a.lastEventAt)[0] || null;
  const lastFailed = snapshot.trail.filter((e) => e.kind === 'tool' && byKey.get(e.actorId || '') && liveStatus(byKey.get(e.actorId || '')!)).pop();
  const mood: MindModel['mood'] = foreground.some((a) => a.status === 'waiting')
    ? 'waiting'
    : lastFailed?.status === 'failed' && now - atMs(lastFailed) < FAILED_SHOWS_MS
      ? 'failed'
      : working.length
        ? 'working'
        : agents.length
          ? 'idle'
          : 'stopped';
  const newest = working.reduce((max, a) => Math.max(max, a.lastEventAt || 0), 0);
  const plans = working.map((a) => a.plan.fiveHour.usedPercent).filter((v): v is number => v !== null);
  return { trail, collaborators, pinned, focus, mood, quietSince: working.length ? newest || now : null, plan: plans.length ? Math.max(...plans) / 100 : null };
}

/** How strongly a place still shows in active-only: 1 until the last LIVE_FADE_MS, then down to 0. */
export function makeLiveFade(fullMind: boolean, pinnedNodes: () => Set<string>) {
  return (node: MindNode) => {
    if (fullMind || node.actorId || node.kind === 'core' || node.kind === 'stage') return 1;
    if (pinnedNodes().has(node.key)) return 1;
    if (!node.lastAt) return 1;
    const left = LIVE_WINDOW_MS - (Date.now() - node.lastAt);
    return Math.max(0, Math.min(1, left / LIVE_FADE_MS));
  };
}
