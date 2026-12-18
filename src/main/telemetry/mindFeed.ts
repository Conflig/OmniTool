// Builds the Mind view's data for the active project: every agent (Claude, Codex, Antigravity
// chat) whose session cwd is inside the project folder or work folder, its helpers, and all
// their recorded steps. Strictly read-only: transcripts are opened for reading only, a line still
// being written (no trailing newline) is left for the next poll, and nothing is ever written to
// the agents' folders. Transcripts are read incrementally (only the bytes added since the last
// poll), and only while the Mind view asks, so an unopened Mind costs nothing.
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActiveWorkerDetail,
  MindAgent,
  MindPlanWindow,
  MindSnapshot,
  MindTrailEvent,
  QuotaWindow,
  SessionSummary,
  TelemetrySnapshot,
  VendorId
} from '../../shared/types';
import { isForegroundChatSession } from '../projectPaths';
import { claudeUsage, mindContext, mindTrail, slimClaudeRecord, textParts, unwrapPastes } from './mindTrail';

type Rec = Record<string, any>;

// Full mind shows the session period: agents active within this many hours.
export const FULL_PERIOD_HOURS = 8;
// Active-only keeps an agent that stopped working as a small resting crystal for this long,
// then drops it. Ten minutes covers a short pause between prompts without crowding the map.
const REST_KEEP_MS = 10 * 60_000;
// More than this many agents stops being readable; the most recently active are kept.
const MAX_AGENTS = 8;
const MAX_HELPERS_PER_AGENT = 6;
// A helper whose meta file never says finished, under a chat that is idle, and whose transcript
// has not been written for this long, is shown as stopped (its CLI most likely went away).
const HELPER_QUIET_MS = 30 * 60_000;
// Steps kept per agent: the original 240-step window for the full history; active-only needs far fewer.
const FULL_LIMIT = 240;
const ACTIVE_LIMIT = 60;
// A transcript is first read from its last few MB; long sessions keep a bounded record window.
const FIRST_READ_BYTES = 4 * 1024 * 1024;
const MAX_RECORDS = 9000;

interface Cached { size: number; offset: number; records: Rec[]; version: number; usedAt: number }
const cache = new Map<string, Cached>();

/** Complete records of a JSONL file, reading only what was appended since the last call. */
function readRecords(file: string, slim: ((r: Rec) => Rec | null) | null): Cached | null {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(file);
    let entry = cache.get(file);
    if (entry && stat.size < entry.offset) entry = undefined; // rewritten or truncated: start over
    if (entry && stat.size === entry.offset) {
      entry.usedAt = Date.now();
      return entry;
    }
    const start = entry ? entry.offset : Math.max(0, stat.size - FIRST_READ_BYTES);
    const length = stat.size - start;
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, start);
    const raw = buf.toString('utf8');
    // Ignore an incomplete trailing line: the agent may still be writing it.
    const lastNewline = raw.lastIndexOf('\n');
    if (lastNewline === -1) {
      if (!entry) cache.set(file, (entry = { size: stat.size, offset: start, records: [], version: 0, usedAt: Date.now() }));
      return entry;
    }
    const consumed = Buffer.byteLength(raw.slice(0, lastNewline + 1), 'utf8');
    const lines = raw.slice(0, lastNewline).split('\n');
    // Started mid-file: the first line is probably cut.
    if (!entry && start > 0) lines.shift();
    const records = entry ? entry.records : [];
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      try {
        const parsed = JSON.parse(t);
        const kept = slim ? slim(parsed) : parsed;
        if (kept) records.push(kept);
      } catch {
        // A malformed line is skipped.
      }
    }
    if (records.length > MAX_RECORDS) records.splice(0, records.length - MAX_RECORDS);
    const next: Cached = { size: stat.size, offset: start + consumed, records, version: (entry?.version || 0) + 1, usedAt: Date.now() };
    cache.set(file, next);
    return next;
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch {}
  }
}

// Files not asked for in a while leave the cache.
function sweepCache(): void {
  const old = Date.now() - 15 * 60_000;
  for (const [file, entry] of cache) if (entry.usedAt < old) cache.delete(file);
}

const trailCache = new Map<string, { version: number; limit: number; trail: MindTrailEvent[] }>();
function trailOf(file: string, entry: Cached, vendor: VendorId, limit: number, sidechain = false): MindTrailEvent[] {
  const known = trailCache.get(file);
  if (known && known.version === entry.version && known.limit === limit) return known.trail;
  const trail = mindTrail(entry.records, vendor, limit, sidechain);
  trailCache.set(file, { version: entry.version, limit, trail });
  return trail;
}

function planWindow(win: QuotaWindow | undefined, label: string): MindPlanWindow {
  if (!win || !win.available) return { label, usedPercent: null, resetsAt: null };
  const reset = win.resetsAtIso ? Date.parse(win.resetsAtIso) : NaN;
  // A window whose reset has passed counts as empty.
  const used = Number.isFinite(reset) && reset < Date.now() ? 0 : Math.max(0, Math.min(100, Number(win.usedPercent) || 0));
  return { label, usedPercent: used, resetsAt: win.resetsAtIso };
}

function planFor(vendor: VendorId, model: string, quotas: TelemetrySnapshot['quotas']): MindAgent['plan'] {
  if (vendor === 'claude') return { fiveHour: planWindow(quotas.claude.fiveHour, '5-hour'), weekly: planWindow(quotas.claude.sevenDay, 'weekly') };
  if (vendor === 'codex') return { fiveHour: planWindow(quotas.codex.fiveHour, '5-hour'), weekly: planWindow(quotas.codex.weekly, 'weekly') };
  // Antigravity has two pools: Gemini models, and Claude/GPT models. Pick by the chat's model.
  const gemini = !/claude|gpt|opus|sonnet|haiku|o\d/i.test(model);
  return gemini
    ? { fiveHour: planWindow(quotas.antigravity.geminiFiveHour, '5-hour'), weekly: planWindow(quotas.antigravity.geminiWeekly, 'weekly'), group: 'Gemini models' }
    : { fiveHour: planWindow(quotas.antigravity.externalFiveHour, '5-hour'), weekly: planWindow(quotas.antigravity.externalWeekly, 'weekly'), group: 'Claude and GPT models' };
}

const short = (v: unknown, max = 160) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const stepOf = (trail: MindTrailEvent[]) => {
  const step = [...trail].reverse().find((e) => e.kind === 'tool');
  return step ? short([step.tool, step.target].filter(Boolean).join(' · ')) : undefined;
};
const reportOf = (trail: MindTrailEvent[]) => {
  const reply = [...trail].reverse().find((e) => e.kind === 'reply' && e.text);
  return reply ? short(reply.text, 600) : undefined;
};
const lastAt = (trail: MindTrailEvent[]) => trail.reduce((max, e) => Math.max(max, Date.parse(e.at) || 0), 0);

/** Makes ids unique across agents and tags each step with its agent. */
function own(trail: MindTrailEvent[], key: string, name: string): MindTrailEvent[] {
  return trail.map((e) => ({ ...e, id: `${key}|${e.id}`, ...(e.turn ? { turn: `${key}|${e.turn}` } : {}), actorId: key, actorName: name }));
}

function claudeHelpers(parent: MindAgent, transcriptPath: string, parentTrail: MindTrailEvent[], fullMind: boolean, limit: number, now: number) {
  const dir = path.join(path.dirname(transcriptPath), parent.sessionId, 'subagents');
  const helpers: { agent: MindAgent; trail: MindTrailEvent[] }[] = [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /^agent-.+\.jsonl$/.test(f));
  } catch {
    return helpers;
  }
  const since = now - (fullMind ? FULL_PERIOD_HOURS * 3600_000 : REST_KEEP_MS);
  const candidates = files
    .map((f) => {
      const full = path.join(dir, f);
      try {
        return { f, full, mtime: fs.statSync(full).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((x): x is { f: string; full: string; mtime: number } => !!x)
    .sort((a, b) => b.mtime - a.mtime);
  for (const c of candidates) {
    let meta: Rec = {};
    try {
      meta = JSON.parse(fs.readFileSync(c.full.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
    } catch {}
    // The launching step, by its recorded tool-use id only.
    const launch = meta.toolUseId ? parentTrail.find((e) => e.id === meta.toolUseId) : undefined;
    // A background helper's launch step returns at once, so only `finished` in its meta file says
    // it is done. One left unfinished by a CLI that went away stops counting after HELPER_QUIET_MS.
    const launchDone = !!launch && launch.status !== 'running';
    const background = meta.requestShape === 'background';
    const open = meta.finished !== true && (background || !launchDone);
    const running = open && (parent.status !== 'idle' || now - c.mtime < HELPER_QUIET_MS);
    if (!running && c.mtime < since) continue;
    const entry = readRecords(c.full, slimClaudeRecord);
    if (!entry) continue;
    const id = c.f.replace(/^agent-/, '').replace(/\.jsonl$/, '');
    const key = `${parent.key}/${id}`;
    const name = short(meta.description || meta.name || (meta.agentType ? `${meta.agentType} helper` : 'Helper'), 60);
    const raw = trailOf(c.full, entry, 'claude', limit, true);
    const firstAsk = entry.records.find((r) => r.type === 'user' && typeof r.message?.content !== 'undefined' && textParts(r.message.content).trim());
    const model = [...entry.records].reverse().find((r) => r.type === 'assistant' && typeof r.message?.model === 'string' && !r.message.model.startsWith('<'))?.message.model || meta.model || '';
    const status: MindAgent['status'] = running ? 'running' : launch?.status === 'failed' ? 'failed' : meta.finished === true || (!background && launchDone) ? 'completed' : 'stopped';
    const agent: MindAgent = {
      key, vendor: 'claude', sessionId: parent.sessionId, parentKey: parent.key, parentEventId: launch ? `${parent.key}|${launch.id}` : undefined,
      role: 'subagent', name, model, status, updatedAt: c.mtime, lastEventAt: lastAt(raw),
      step: status === 'running' ? stepOf(raw) : undefined, report: status === 'completed' ? reportOf(raw) : undefined,
      brief: firstAsk ? short(unwrapPastes(textParts(firstAsk.message.content)), 4000) : undefined,
      usage: claudeUsage(entry.records), context: null, plan: parent.plan
    };
    helpers.push({ agent, trail: own(raw, key, name) });
    if (helpers.length >= MAX_HELPERS_PER_AGENT) break;
  }
  return helpers;
}

export function buildMindSnapshot(
  projectId: string | null,
  telemetry: TelemetrySnapshot | null,
  fullMind: boolean
): MindSnapshot {
  const now = Date.now();
  const empty: MindSnapshot = { projectId, at: now, fullMind, periodHours: FULL_PERIOD_HOURS, agents: [], trail: [], isDemoData: !!telemetry?.isDemoData };
  if (!telemetry) return empty;
  sweepCache();
  const limit = fullMind ? FULL_LIMIT : ACTIVE_LIMIT;
  const since = now - (fullMind ? FULL_PERIOD_HOURS * 3600_000 : REST_KEEP_MS);
  const workerById = new Map<string, ActiveWorkerDetail>(telemetry.workers.map((w) => [`${w.vendor}:${w.id}`, w]));
  const live = (s: SessionSummary) => s.status === 'working' || s.status === 'waiting';
  const chosen = telemetry.sessions
    .filter((s) => s.transcriptPath && (live(s) || s.updatedAt >= since))
    .sort((a, b) => Number(live(b)) - Number(live(a)) || b.updatedAt - a.updatedAt);
  // Keep spawned subagents/guardians out of top-level foreground agents; if an active child's parent
  // chat is older than `since`, pull that parent in from `telemetry.sessions` so the helper stays linked.
  const fgMap = new Map<string, SessionSummary>();
  for (const s of chosen) {
    if (isForegroundChatSession(s)) fgMap.set(`${s.vendor}:${s.id}`, s);
  }
  for (const s of chosen) {
    if (!isForegroundChatSession(s) && s.parentId) {
      const pKey = `${s.vendor}:${s.parentId}`;
      if (!fgMap.has(pKey)) {
        const parent = telemetry.sessions.find((p) => p.vendor === s.vendor && p.id === s.parentId && p.transcriptPath);
        if (parent) fgMap.set(pKey, parent);
      }
    }
  }
  const foreground = Array.from(fgMap.values())
    .sort((a, b) => Number(live(b)) - Number(live(a)) || b.updatedAt - a.updatedAt)
    .slice(0, MAX_AGENTS);
  const agents: MindAgent[] = [];
  const trail: MindTrailEvent[] = [];

  const read = (s: SessionSummary, key: string, name: string) => {
    const entry = readRecords(s.transcriptPath!, s.vendor === 'claude' ? slimClaudeRecord : null);
    if (!entry) return null;
    const raw = trailOf(s.transcriptPath!, entry, s.vendor, limit);
    return { entry, raw, owned: own(raw, key, name) };
  };

  for (const s of foreground) {
    const key = `${s.vendor}:${s.id}`;
    const worker = workerById.get(key);
    const got = read(s, key, s.title);
    if (!got) continue;
    let context = s.vendor === 'antigravity'
      ? worker?.contextUsed && worker.contextMax ? { used: worker.contextUsed, window: worker.contextMax, estimated: false } : null
      : mindContext(got.entry.records, s.vendor);
    if (!context && s.vendor === 'antigravity') context = mindContext(got.entry.records, s.vendor);
    const agent: MindAgent = {
      key, vendor: s.vendor, sessionId: s.id, role: s.workerRole || 'foreground', name: s.title, rawTitle: s.rawTitle,
      model: s.model, status: s.status, waitingFor: s.status === 'waiting' && /^Needs input:/.test(s.lastActivity) ? s.lastActivity.replace(/^Needs input:\s*/, '') : undefined,
      updatedAt: s.updatedAt, lastEventAt: lastAt(got.raw), step: s.status !== 'idle' ? stepOf(got.raw) : undefined,
      report: s.status === 'idle' ? reportOf(got.raw) : undefined, context, plan: planFor(s.vendor, worker?.modelId || s.model, telemetry.quotas),
      truncated: got.raw.length >= limit
    };
    agents.push(agent);
    trail.push(...got.owned);
    if (s.vendor === 'claude') {
      for (const h of claudeHelpers(agent, s.transcriptPath!, got.raw, fullMind, limit, now)) {
        agents.push(h.agent);
        trail.push(...h.trail);
      }
    }
    // Codex (thread_spawn_edges) and Antigravity (parent_conversation_id / raw_summary) child sessions, with their own transcripts.
    if (s.vendor === 'codex' || s.vendor === 'antigravity') {
      for (const child of chosen.filter((c) => c.vendor === s.vendor && c.parentId === s.id).slice(0, MAX_HELPERS_PER_AGENT)) {
        const ckey = `${key}/${child.id}`;
        const cgot = read(child, ckey, child.title);
        if (!cgot) continue;
        const cworker = workerById.get(`${child.vendor}:${child.id}`);
        let ccontext =
          child.vendor === 'antigravity'
            ? cworker?.contextUsed && cworker.contextMax
              ? { used: cworker.contextUsed, window: cworker.contextMax, estimated: false }
              : null
            : mindContext(cgot.entry.records, child.vendor);
        if (!ccontext && child.vendor === 'antigravity') ccontext = mindContext(cgot.entry.records, 'antigravity');
        const status: MindAgent['status'] = child.status === 'working' || child.status === 'waiting' ? 'running' : 'completed';
        agents.push({
          key: ckey, vendor: child.vendor, sessionId: child.id, parentKey: key, role: child.workerRole === 'guardian' ? 'guardian' : 'subagent',
          name: child.title, rawTitle: child.rawTitle, model: child.model, status, updatedAt: child.updatedAt, lastEventAt: lastAt(cgot.raw),
          step: status === 'running' ? stepOf(cgot.raw) : undefined, report: status === 'completed' ? reportOf(cgot.raw) : undefined,
          brief: cgot.raw.find((e) => e.kind === 'ask')?.text, context: ccontext, plan: agent.plan
        });
        trail.push(...cgot.owned);
      }
    }
  }
  trail.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  return { ...empty, agents, trail };
}

// Demo telemetry (no real agents yet): a small scripted project so the Mind can be seen working.
// Each demo agent walks its script one step every DEMO_STEP_MS, so the map stays alive.
const DEMO_STEP_MS = 4000;
const DEMO_SCRIPTS: Record<string, Array<Partial<MindTrailEvent>>> = {
  claude: [
    { kind: 'thought', text: 'The orchestrator queue needs an atomic state transition before the schema patch goes out; check the worker locks first.' },
    { kind: 'tool', tool: 'Read', group: 'file', path: 'src/core/orchestrator.ts', change: 'read' },
    { kind: 'tool', tool: 'Grep', group: 'search', target: 'acquireLock' },
    { kind: 'tool', tool: 'Edit', group: 'file', path: 'src/core/orchestrator.ts', change: 'edit', added: 14, removed: 3 },
    { kind: 'tool', tool: 'Bash', group: 'shell', target: 'Run the unit tests', detail: 'npm test' },
    { kind: 'thought', text: 'Tests pass. The retry path still re-enters the queue twice; tighten the guard.' },
    { kind: 'tool', tool: 'Edit', group: 'file', path: 'src/core/queue.ts', change: 'edit', added: 6, removed: 2 }
  ],
  codex: [
    { kind: 'tool', tool: 'exec_command', group: 'shell', target: 'rg "CREATE INDEX" src/db' },
    { kind: 'tool', tool: 'apply_patch', group: 'file', path: 'src/db/migrations/004_index.sql', change: 'edit', added: 9, removed: 0 },
    { kind: 'tool', tool: 'exec_command', group: 'shell', target: 'npm run typecheck' },
    { kind: 'tool', tool: 'apply_patch', group: 'file', path: 'src/db/rollout.ts', change: 'edit', added: 21, removed: 7 }
  ],
  antigravity: [
    { kind: 'thought', text: 'Cross-check the TTFT field against the streaming duration before trusting tok/s.' },
    { kind: 'tool', tool: 'view_file', group: 'file', path: 'src/telemetry/protobufLite.ts', change: 'read' },
    { kind: 'tool', tool: 'search_web', group: 'web', target: 'protobuf Duration nanos encoding' },
    { kind: 'tool', tool: 'edit_file', group: 'file', path: 'src/telemetry/protobufLite.ts', change: 'edit', added: 4, removed: 1 }
  ]
};

export function buildDemoMindSnapshot(projectId: string | null, telemetry: TelemetrySnapshot, fullMind: boolean): MindSnapshot {
  const now = Date.now();
  const root = telemetry.activeProjectPath || 'demo-workspace';
  const agents: MindAgent[] = [];
  const trail: MindTrailEvent[] = [];
  const foreground = telemetry.workers.filter((w) => w.role === 'foreground');
  for (const [index, w] of foreground.entries()) {
    const key = `${w.vendor}:${w.id}`;
    const script = DEMO_SCRIPTS[w.vendor];
    const tick = Math.floor(now / DEMO_STEP_MS) + index;
    const count = fullMind ? Math.min(24, 8 + (tick % 16)) : 4;
    const ask: MindTrailEvent = { id: `${key}|ask`, kind: 'ask', at: new Date(now - (count + 1) * DEMO_STEP_MS).toISOString(), text: w.name, actorId: key, actorName: w.name };
    trail.push(ask);
    for (let k = count; k >= 1; k--) {
      const n = tick - k + 1;
      const step = script[((n % script.length) + script.length) % script.length];
      const last = k === 1;
      const file = step.path ? `${root.replace(/\\/g, '/')}/${step.path}` : undefined;
      trail.push({
        ...step, id: `${key}|${n}`, at: new Date(now - (k - 1) * DEMO_STEP_MS - 500).toISOString(), path: file,
        target: step.target || (file ? path.basename(file) : undefined), fullText: step.text,
        status: step.kind === 'tool' ? (last ? 'running' : 'completed') : undefined, turn: ask.id, actorId: key, actorName: w.name
      } as MindTrailEvent);
    }
    agents.push({
      key, vendor: w.vendor, sessionId: w.id, role: 'foreground', name: w.name, model: w.modelLabel, status: w.status,
      updatedAt: now, lastEventAt: now, step: w.currentToolOrFile,
      context: w.contextUsed && w.contextMax ? { used: w.contextUsed, window: w.contextMax, estimated: true } : null,
      plan: planFor(w.vendor, w.modelId, telemetry.quotas)
    });
  }
  // The demo Claude agent's helpers.
  const lead = agents.find((a) => a.vendor === 'claude');
  for (const w of lead ? telemetry.workers.filter((x) => x.role === 'subagent' && x.vendor === 'claude') : []) {
    const key = `${lead!.key}/${w.id}`;
    agents.push({
      key, vendor: 'claude', sessionId: lead!.sessionId, parentKey: lead!.key, role: 'subagent', name: w.name.replace(/^Subagent:\s*/, ''),
      model: w.modelLabel, status: 'running', updatedAt: now, lastEventAt: now, step: w.currentToolOrFile, brief: w.thinkingText, context: null, plan: lead!.plan
    });
    const file = `${root.replace(/\\/g, '/')}/${w.currentToolOrFile.replace(/^\S+\s+/, '')}`;
    trail.push({ id: `${key}|t`, kind: 'thought', at: new Date(now - 6000).toISOString(), text: w.thinkingText, fullText: w.thinkingText, actorId: key, actorName: w.name });
    trail.push({ id: `${key}|s`, kind: 'tool', tool: w.currentToolOrFile.split(' ')[0], group: /Bash/.test(w.currentToolOrFile) ? 'shell' : 'file', path: /Bash/.test(w.currentToolOrFile) ? undefined : file, target: /Bash/.test(w.currentToolOrFile) ? w.currentToolOrFile.slice(5) : path.basename(file), change: /^Write|^Edit/.test(w.currentToolOrFile) ? 'edit' : 'read', status: 'running', at: new Date(now - 2000).toISOString(), actorId: key, actorName: w.name });
  }
  trail.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  return { projectId, at: now, fullMind, periodHours: FULL_PERIOD_HOURS, agents, trail, isDemoData: true };
}
