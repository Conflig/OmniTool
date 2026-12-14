// The Mind tab: one living map of every agent working in the active project. The core in the
// middle is the project; each Claude, Codex and Antigravity chat is a crystal in its own colour
// with braided strands to the core (helpers to their parent), the files it touches with their
// +/- line counts, its steps and its readable thinking floating over what it works on.
// By default only what is active now shows; "Show full mind" shows the session period.
// The canvas renderer and graph are ported from the MIT-licensed constellation plugin
// (components/mind/, THIRD_PARTY_NOTICES.md).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MindAgent, MindSettings, MindSnapshot, MindTrailEvent, MindVitalsReading, ThemeId, VendorId } from '@shared/types';
import { MindGraph, type MindNode, type TrailEvent } from './mind/graph';
import { MindRenderer } from './mind/renderer';
import { defaultMindPreferences } from './mind/preferences';
import { loopsOf, planOf, stagesOf } from './mind/stages';
import { explores } from './mind/archive';
import { browses } from './mind/web';
import { agentRgb, buildModel, limitsText, LIVE_WINDOW_MS, makeLiveFade } from './mind/mindLive';
import { renderMarkdownToHtml } from '../utils/markdown';

export const DEFAULT_MIND_SETTINGS: MindSettings = { fullMind: false, motion: 'full', glow: 65, labels: 12, shapes: 'auto', vitals: true };

interface Props {
  projectName: string;
  projectRoot: string;
  theme: ThemeId | string;
  settings?: MindSettings;
  onSettings: (next: MindSettings) => void;
  onOpenChat: (vendor: VendorId, sessionId: string, title: string) => void;
  onSwitchToCards: () => void;
}

const POLL_MS = 2000;
const VENDOR_NAME: Record<VendorId, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
const ago = (ms: number) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
};
const pctText = (v: number | null) => (v === null ? 'unknown' : `${Math.round(v)}%`);
const statusText = (a: MindAgent) => (a.status === 'working' || a.status === 'running' ? 'working' : a.status === 'waiting' ? 'needs input' : a.status);
const eventLine = (e: MindTrailEvent) =>
  e.kind === 'ask' ? `asked: ${e.text || ''}` : e.kind === 'thought' ? e.text || '' : e.kind === 'reply' ? `said: ${e.text || ''}` :
    `${e.tool || ''}${e.target ? ` · ${e.target}` : ''}${e.change === 'edit' && (e.added || e.removed) ? ` +${e.added || 0} −${e.removed || 0}` : ''}${e.status === 'failed' ? ' · failed' : ''}`;

function Dial({ label, value, sub }: { label: string; value: number | null; sub: string }) {
  const r = 20, c = 2 * Math.PI * r, fill = value === null ? 0 : Math.max(0, Math.min(100, value)) / 100;
  return (
    <div className="omind-dial" title={`${label}: ${value === null ? 'unknown' : `${Math.round(value)}%`} · ${sub}`}>
      <svg width="52" height="52" viewBox="0 0 52 52">
        <circle cx="26" cy="26" r={r} className="omind-dial-track" />
        <circle cx="26" cy="26" r={r} className="omind-dial-fill" strokeDasharray={`${c * fill} ${c}`} transform="rotate(-90 26 26)" />
        <text x="26" y="29" textAnchor="middle">{value === null ? '—' : Math.round(value)}</text>
      </svg>
      <div className="omind-dial-label">{label}</div>
      <div className="omind-dial-sub">{sub}</div>
    </div>
  );
}

export default function ProjectMindView({ projectName, projectRoot, theme, settings, onSettings, onOpenChat, onSwitchToCards }: Props) {
  const mind = { ...DEFAULT_MIND_SETTINGS, ...(settings || {}) };
  const fullMind = mind.fullMind;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const graph = useRef(new MindGraph());
  const engine = useRef<MindRenderer | null>(null);
  const loaded = useRef(false);
  const pinnedNodes = useRef(new Set<string>());
  const [snapshot, setSnapshot] = useState<MindSnapshot | null>(null);
  const [error, setError] = useState('');
  const [vitals, setVitals] = useState<MindVitalsReading | null>(null);
  const [inspector, setInspector] = useState<'activity' | 'agents' | 'files' | null>(null);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);

  const preferences = useMemo(
    () => ({ ...defaultMindPreferences, glow: mind.glow, labels: mind.labels, motion: mind.motion, shapes: mind.shapes, vitals: mind.vitals }),
    [mind.glow, mind.labels, mind.motion, mind.shapes, mind.vitals]
  );
  const vista = theme === 'vista';

  // Pointer input goes to whichever renderer is current (a new one starts per project / mode).
  useEffect(() => {
    const box = boxRef.current!;
    const renderer = new Proxy({} as MindRenderer, { get: (_t, key) => { const r = engine.current as unknown as Record<string | symbol, unknown>; const v = r?.[key]; return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(r) : v; } });
    const at = (event: MouseEvent): [number, number] => {
      const r = box.getBoundingClientRect();
      return [event.clientX - r.left, event.clientY - r.top];
    };
    let dragged = false;
    const down = (event: PointerEvent) => {
      if ((event.target as HTMLElement).closest('.omind-ui')) return;
      dragged = false;
      renderer.dragStart(...at(event), event.button > 0);
      box.setPointerCapture(event.pointerId);
    };
    const up = () => { dragged = renderer.dragEnd(); };
    const move = (event: PointerEvent) => {
      if (renderer.dragMove(...at(event))) { box.style.cursor = 'grabbing'; return; }
      if ((event.target as HTMLElement).closest('.omind-ui')) return;
      renderer.pointer(...at(event));
      box.style.cursor = renderer.hover ? 'pointer' : 'grab';
    };
    const leave = () => { renderer.leave(); box.style.cursor = 'grab'; };
    const wheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest('.omind-ui')) return;
      event.preventDefault();
      renderer.zoomBy(event.deltaY);
    };
    const click = (event: MouseEvent) => {
      if (dragged || (event.target as HTMLElement).closest('.omind-ui')) return;
      const node = renderer.nodeAt(...at(event));
      if (!node) { renderer.focus(null); setSelectedAgent(null); setSelectedEvent(null); return; }
      renderer.focus(node);
      renderer.trace(graph.current.pathTo(node), '');
      if (node.actorId) { setSelectedAgent(node.actorId); setInspector('agents'); return; }
      const events = node.thoughtEvent ? [node.thoughtEvent] : graph.current.eventsFor(node.key);
      const last = events[events.length - 1];
      if (last) { setSelectedEvent(last.id); setSelectedAgent(last.actorId || null); setInspector('activity'); }
    };
    box.addEventListener('pointerdown', down);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerleave', leave);
    box.addEventListener('wheel', wheel, { passive: false });
    box.addEventListener('click', click);
    return () => {
      box.removeEventListener('pointerdown', down);
      box.removeEventListener('pointerup', up);
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerleave', leave);
      box.removeEventListener('wheel', wheel);
      box.removeEventListener('click', click);
    };
  }, []);

  useEffect(() => { engine.current?.setPreferences(preferences); }, [preferences]);
  useEffect(() => {
    engine.current?.setTone(vista);
    engine.current?.setBackdrop(vista ? 'clear' : 'dark');
  }, [vista]);
  useEffect(() => () => { engine.current?.stop(); engine.current = null; }, []);

  // A new project or a switch between active-only and full mind starts a fresh map.
  useEffect(() => {
    graph.current = new MindGraph();
    loaded.current = false;
    setSnapshot(null);
    const canvas = canvasRef.current!, overlay = overlayRef.current!;
    engine.current?.stop();
    const renderer = new MindRenderer(canvas, overlay, graph.current, false);
    renderer.setPreferences(preferences);
    renderer.setTone(vista);
    renderer.setBackdrop(vista ? 'clear' : 'dark');
    renderer.liveFade = makeLiveFade(fullMind, () => pinnedNodes.current);
    engine.current = renderer;
    renderer.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectRoot, fullMind]);

  // Poll the agents' transcripts (read-only, in the main process) while this tab is shown.
  useEffect(() => {
    let stopped = false, busy = false;
    const load = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const snap = await window.omniTool.mindSnapshot(fullMind);
        if (!stopped) { setSnapshot(snap); setError(''); }
      } catch {
        if (!stopped) setError('The agents could not be read just now. The map shows what was read before.');
      } finally { busy = false; }
    };
    void load();
    const timer = window.setInterval(load, POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [fullMind, projectRoot]);

  useEffect(() => {
    if (!mind.vitals) { setVitals(null); return; }
    let stopped = false;
    const load = () => { if (!document.hidden) window.omniTool.mindVitals().then((v) => { if (!stopped) setVitals(v); }, () => {}); };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [mind.vitals]);

  // Feed each snapshot to the map; new steps light up in order (on first load only the latest).
  useEffect(() => {
    const renderer = engine.current;
    if (!renderer || !snapshot) return;
    const model = buildModel(snapshot, fullMind);
    if (graph.current.setCollaborators(model.collaborators).length && loaded.current) renderer.agentFinished();
    const fresh = graph.current.update(model.trail, projectRoot);
    // The pinned steps' places (and their folders) stay at full strength in active-only.
    const pins = new Set<string>();
    for (const id of model.pinned) for (let node: MindNode | null = graph.current.nodeFor(id); node; node = node.parent) pins.add(node.key);
    pinnedNodes.current = pins;
    const focusTrail = model.focus ? model.trail.filter((e) => e.actorId === model.focus!.key) : [];
    graph.current.setStages(stagesOf(focusTrail, !!model.focus), loaded.current);
    renderer.setLoops(loopsOf(model.trail));
    const tasks = planOf(focusTrail), doing = tasks?.find((item) => item.status === 'in_progress');
    renderer.setTask(doing ? doing.active || doing.text : '');
    renderer.setMood(model.mood);
    renderer.setThinking(model.quietSince);
    renderer.setMemory({ epoch: 0, items: [], memory: [], compactions: [], context: null, plan: model.plan === null ? null : { used: model.plan * 100, resetsAt: null, minutes: 300 } });
    const names = new Map(snapshot.agents.map((a) => [a.key, a.name]));
    const live = loaded.current;
    let play = fresh;
    if (!live) {
      // First load: each agent's latest step lights up, and its latest thought floats if recent.
      const latest = new Map<string, (typeof fresh)[number]>();
      for (const item of fresh) if (item.chain.length > 1 && item.event.kind === 'tool') latest.set(item.event.actorId || '', item);
      play = [...latest.values()];
      for (const agent of snapshot.agents) {
        const thought = [...snapshot.trail].reverse().find((e) => e.actorId === agent.key && (e.kind === 'thought' || e.kind === 'reply'));
        if (thought && Date.now() - Date.parse(thought.at) < LIVE_WINDOW_MS * 2) renderer.think(thought.text || '', thought.kind === 'reply' ? 'says' : 'thinking', thought.id, agent.key, agent.name);
      }
    }
    loaded.current = true;
    for (const item of play) {
      const actor = item.event.actorId || '';
      if (live && explores(item.event)) renderer.explore();
      else if (live && browses(item.event)) renderer.explore('web');
      else if (live && item.event.kind === 'tool') renderer.settle();
      if (item.event.kind === 'thought') renderer.think(item.event.text || '', 'thinking', item.event.id, actor, names.get(actor) || '');
      else if (item.event.kind === 'reply') renderer.think(item.event.text || '', 'says', item.event.id, actor, names.get(actor) || '');
      else renderer.enqueue(item.chain, item.note, actor);
    }
  }, [snapshot, fullMind, projectRoot]);

  const update = (patch: Partial<MindSettings>) => onSettings({ ...mind, ...patch });
  const agents = snapshot?.agents || [];
  const foreground = agents.filter((a) => !a.parentKey);
  const working = agents.filter((a) => a.status === 'working' || a.status === 'running').length;
  const waiting = agents.filter((a) => a.status === 'waiting').length;
  const selected = agents.find((a) => a.key === selectedAgent) || null;
  const focusAgent = useCallback((key: string) => {
    const node = graph.current.nodes.get(`collaborator:${key}`);
    setSelectedAgent(key);
    setInspector('agents');
    if (node && engine.current) { engine.current.focus(node); engine.current.trace(graph.current.pathTo(node), ''); }
  }, []);
  const activity = useMemo(() => {
    const list = (snapshot?.trail || []).filter((e) => !selectedAgent || e.actorId === selectedAgent || e.actorId?.startsWith(`${selectedAgent}/`));
    return list.slice(-160).reverse();
  }, [snapshot, selectedAgent]);
  const files = useMemo(() => {
    const out = new Map<string, { path: string; added: number; removed: number; agents: Set<string>; at: number }>();
    for (const e of snapshot?.trail || []) {
      if (e.change !== 'edit' || !e.path || e.status === 'failed') continue;
      const item = out.get(e.path.toLowerCase()) || { path: e.path, added: 0, removed: 0, agents: new Set<string>(), at: 0 };
      item.added += e.added || 0; item.removed += e.removed || 0; item.agents.add(e.actorName || ''); item.at = Math.max(item.at, Date.parse(e.at) || 0);
      out.set(e.path.toLowerCase(), item);
    }
    return [...out.values()].sort((a, b) => b.at - a.at);
  }, [snapshot]);
  const selectedEventData = selectedEvent ? snapshot?.trail.find((e) => e.id === selectedEvent) : undefined;
  const selectEvent = (e: MindTrailEvent) => {
    setSelectedEvent(e.id);
    const node = graph.current.nodeFor(e.id);
    if (node && engine.current) engine.current.trace(graph.current.pathTo(node as MindNode), 'selected', 7, e.actorId);
  };
  const agentChip = (a: MindAgent) => (
    <button key={a.key} className={`omind-chip ${a.status} ${selectedAgent === a.key ? 'active' : ''}`} onClick={() => focusAgent(a.key)}
      title={`${a.name}\n${VENDOR_NAME[a.vendor]} · ${a.model}\n${statusText(a)}${a.plan.group ? `\nPlan pool: ${a.plan.group}` : ''}`}>
      <span className="omind-swatch" style={{ background: `rgb(${agentRgb(a.key)})` }} />
      <span className="omind-chip-name">{a.name.slice(0, 28)}</span>
      <span className="omind-chip-vendor">{VENDOR_NAME[a.vendor]}</span>
      <span className={`omind-chip-state ${a.status}`}>{statusText(a)}</span>
      <span className="omind-chip-limits">
        <span title="5-hour plan window used">5h <b className={a.plan.fiveHour.usedPercent === null ? 'unknown' : ''}>{pctText(a.plan.fiveHour.usedPercent)}</b></span>
        <span title="Weekly plan window used">wk <b className={a.plan.weekly.usedPercent === null ? 'unknown' : ''}>{pctText(a.plan.weekly.usedPercent)}</b></span>
        <span title={a.context ? `${a.context.used.toLocaleString()} of ${a.context.window.toLocaleString()} tokens${a.context.estimated ? ' (window estimated)' : ''}` : 'Context fill not recorded'}>
          ctx <b className={a.context ? '' : 'unknown'}>{a.context ? `${Math.round((a.context.used / a.context.window) * 100)}%` : 'unknown'}</b>
        </span>
      </span>
    </button>
  );

  return (
    <div className={`omind-shell ${vista ? 'omind-vista' : ''}`}>
      <div ref={boxRef} className="omind-stage">
        {vista && <div className="omind-aurora" />}
        <canvas ref={canvasRef} className="omind-canvas" />
        <canvas ref={overlayRef} className="omind-canvas omind-overlay" />

        <div className="omind-bar omind-ui">
          <div className="omind-bar-left">
            <span className={`omind-mood ${waiting ? 'waiting' : working ? 'working' : 'idle'}`} />
            <strong>{projectName}</strong>
            <span className="omind-meta">
              {foreground.length} agent{foreground.length === 1 ? '' : 's'}
              {agents.length > foreground.length ? ` + ${agents.length - foreground.length} helper${agents.length - foreground.length === 1 ? '' : 's'}` : ''} · {working} working{waiting ? ` · ${waiting} need${waiting === 1 ? 's' : ''} input` : ''}
            </span>
            {snapshot?.isDemoData && <span className="demo-badge" title="Demo: ON shows made-up agents">DEMO DATA</span>}
          </div>
          <div className="omind-bar-right">
            <label className={`omind-toggle ${fullMind ? 'on' : ''}`} title={fullMind ? `Showing everything from the last ${snapshot?.periodHours ?? 8} hours` : 'Showing only what is active now; older places fade out after a minute'}>
              <input type="checkbox" checked={fullMind} onChange={(e) => update({ fullMind: e.target.checked })} />
              <span className="omind-toggle-track"><span className="omind-toggle-knob" /></span>
              Show full mind
            </label>
            <button className={`mini-btn ${inspector ? 'active' : ''}`} onClick={() => setInspector(inspector ? null : 'activity')}>Inspector</button>
            <button className={`mini-btn ${displayOpen ? 'active' : ''}`} onClick={() => setDisplayOpen(!displayOpen)}>Display</button>
            <button className="mini-btn" onClick={onSwitchToCards}>Cards</button>
          </div>
        </div>

        {displayOpen && (
          <div className="omind-display omind-ui">
            <div className="omind-display-row">
              <span>Motion</span>
              {(['full', 'calm', 'static'] as const).map((m) => (
                <button key={m} className={`mini-btn ${mind.motion === m ? 'active' : ''}`} onClick={() => update({ motion: m })}>{m === 'static' ? 'still' : m}</button>
              ))}
            </div>
            <div className="omind-display-row">
              <span>Shapes</span>
              {(['auto', 'tree', 'constellation'] as const).map((m) => (
                <button key={m} className={`mini-btn ${mind.shapes === m ? 'active' : ''}`} onClick={() => update({ shapes: m })}>{m === 'auto' ? 'follow work' : m === 'tree' ? 'task tree' : 'constellation'}</button>
              ))}
            </div>
            <div className="omind-display-row">
              <span>Glow</span>
              <input type="range" min={10} max={100} value={mind.glow} onChange={(e) => update({ glow: Number(e.target.value) })} />
            </div>
            <div className="omind-display-row">
              <span>Labels</span>
              {[12, 14, 16].map((size) => (
                <button key={size} className={`mini-btn ${mind.labels === size ? 'active' : ''}`} onClick={() => update({ labels: size })}>{size}px</button>
              ))}
            </div>
            <label className="omind-display-row"><span>CPU / GPU / RAM</span><input type="checkbox" checked={mind.vitals} onChange={(e) => update({ vitals: e.target.checked })} /></label>
            <div className="omind-display-note">
              {fullMind ? `Full mind: every stage, file, thought and helper of the last ${snapshot?.periodHours ?? 8} hours.` : 'Active only: places fade out a minute after their last step; idle agents rest, then leave.'}
            </div>
          </div>
        )}

        {mind.vitals && vitals && (
          <div className="omind-dials omind-ui">
            <Dial label="CPU" value={vitals.cpu.load} sub={`${vitals.cpu.threads} threads`} />
            <Dial label="GPU" value={vitals.gpu ? vitals.gpu.load : null} sub={vitals.gpu ? vitals.gpu.name.replace(/^NVIDIA\s+/i, '').slice(0, 18) : 'unknown'} />
            <Dial label="RAM" value={vitals.ram.total ? (vitals.ram.used / vitals.ram.total) * 100 : null} sub={`${(vitals.ram.used / 2 ** 30).toFixed(1)} / ${(vitals.ram.total / 2 ** 30).toFixed(0)} GB`} />
          </div>
        )}

        {!agents.length && snapshot && (
          <div className="omind-empty omind-ui">
            {fullMind ? 'No agent worked in this project in the last hours.' : 'No agent is working in this project right now. Turn on "Show full mind" to see the session so far.'}
          </div>
        )}
        {error && <div className="omind-error omind-ui">{error}</div>}

        {inspector && (
          <div className="omind-inspector omind-ui">
            <div className="omind-tabs">
              {(['activity', 'agents', 'files'] as const).map((t) => (
                <button key={t} className={`mini-btn ${inspector === t ? 'active' : ''}`} onClick={() => setInspector(t)}>{t === 'files' ? 'Deliverables' : t[0].toUpperCase() + t.slice(1)}</button>
              ))}
              {selectedAgent && <button className="mini-btn" title="Show every agent" onClick={() => setSelectedAgent(null)}>All agents</button>}
              <button className="mini-btn" onClick={() => setInspector(null)}>✕</button>
            </div>
            {inspector === 'agents' && (
              <div className="omind-list">
                {(selected ? [selected] : agents).map((a) => (
                  <div key={a.key} className={`omind-agent ${a.status}`}>
                    <div className="omind-agent-head">
                      <span className="omind-swatch" style={{ background: `rgb(${agentRgb(a.key)})` }} />
                      <b>{a.name}</b>
                    </div>
                    <div className="omind-agent-meta">{VENDOR_NAME[a.vendor]} · {a.model || 'model unknown'} · {a.parentKey ? 'helper · ' : ''}{statusText(a)} · {ago(Math.max(a.updatedAt, a.lastEventAt))}</div>
                    {a.waitingFor && <div className="omind-agent-wait">Needs input: {a.waitingFor}</div>}
                    {a.step && <div className="omind-agent-step">Now: {a.step}</div>}
                    {a.report && <div className="omind-agent-report">{a.report}</div>}
                    {a.brief && a.parentKey && <div className="omind-agent-report">Asked: {a.brief.slice(0, 400)}</div>}
                    <div className="omind-agent-limits">{limitsText(a)}{a.plan.group ? ` · ${a.plan.group}` : ''}</div>
                    {!a.parentKey && (
                      <button className="mini-btn" onClick={() => onOpenChat(a.vendor, a.sessionId, a.rawTitle || a.name)}>Open &amp; Dock</button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {inspector === 'activity' && (
              <div className="omind-list">
                {selectedEventData && (selectedEventData.fullText || selectedEventData.detail || selectedEventData.technical) && (
                  <div className="omind-detail">
                    <div className="omind-detail-head">{selectedEventData.actorName} · {selectedEventData.kind}</div>
                    {selectedEventData.fullText
                      ? <div className="omind-md" dangerouslySetInnerHTML={{ __html: renderMarkdownToHtml(selectedEventData.fullText) }} />
                      : <pre>{selectedEventData.detail || selectedEventData.technical}</pre>}
                  </div>
                )}
                {activity.map((e) => (
                  <button key={e.id} className={`omind-event ${e.kind} ${e.status || ''} ${selectedEvent === e.id ? 'active' : ''}`} onClick={() => selectEvent(e)}>
                    <span className="omind-swatch" style={{ background: `rgb(${agentRgb(e.actorId || '')})` }} title={e.actorName} />
                    <span className="omind-event-text">{eventLine(e)}</span>
                    <span className="omind-event-time">{ago(Date.parse(e.at) || 0)}</span>
                  </button>
                ))}
                {!activity.length && <div className="omind-dim">Nothing recorded {fullMind ? 'in this period' : 'in the last minute'}.</div>}
              </div>
            )}
            {inspector === 'files' && (
              <div className="omind-list">
                {files.map((f) => (
                  <div key={f.path} className="omind-file" title={f.path}>
                    <span className="omind-file-name">{f.path.split(/[\\/]/).pop()}</span>
                    <span className="omind-plus">+{f.added}</span> <span className="omind-minus">−{f.removed}</span>
                    <div className="omind-dim">{[...f.agents].filter(Boolean).join(', ')} · {ago(f.at)}</div>
                  </div>
                ))}
                {!files.length && <div className="omind-dim">No files changed {fullMind ? 'in this period' : 'in the last minute'}.</div>}
              </div>
            )}
          </div>
        )}

        {agents.length > 0 && <div className="omind-strip omind-ui">{agents.filter((a) => !a.parentKey || a.status === 'running').map(agentChip)}</div>}
        <div className="omind-hint omind-ui">Drag to orbit · right-drag to pan · scroll to zoom · click an agent to open it</div>
      </div>
    </div>
  );
}
