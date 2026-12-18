// "Unfinished work" notes: when a chat stops because its plan's usage limit ran out, OmniTool
// writes a short Markdown note into the project folder, <rootPath>/docs/unfinished/<vendor>-<id>.md,
// built mechanically (no AI) from the chat's own transcript: what it was asked, what it changed,
// where it stopped and when the limit resets. The wiki builder shows these notes at the top of the
// main page; the Wiki tab lists them with a Done button. When the same chat later finishes a turn
// normally, OmniTool removes its note again.
//
// Rules this module keeps:
// - It writes only into <rootPath>/docs/unfinished (never into the work folder, never into the
//   agents' own folders: transcripts are only read).
// - It deletes only its own notes: files whose front matter says `generator: omnitool-usage-note`,
//   inside that folder. Notes an agent made on its own are shown, never deleted.
// - The section after `<!-- agent-summary -->` belongs to the agents: it is kept byte for byte
//   on every rewrite, and a note an agent created first is merged into that section.
// - A note's text depends only on the transcript (no "now"), and a file is written only when its
//   bytes change, so polling never churns the file or the wiki.
//
// Electron-free, so it can be compiled and tested with plain Node.
import fs from 'node:fs';
import path from 'node:path';
import type { MindTrailEvent, ProjectItem, SessionSummary, TelemetrySnapshot, UnfinishedNoteInfo, UsageAlert, VendorId } from '../shared/types';
import { isForegroundChatSession } from './projectPaths';
import { readRecentCompleteJsonlLines } from './telemetry/jsonlTail';
import { mindTrail } from './telemetry/mindTrail';
import { isStoppedNow, completedSince, reasonLabel, transcriptLimitState, type LimitReason, type LimitStopInfo, type TranscriptLimitState } from './telemetry/usageStops';

export const NOTES_DIR_PARTS = ['docs', 'unfinished'];
export const NOTE_GENERATOR = 'omnitool-usage-note';
export const AGENT_MARK = '<!-- agent-summary -->';
const AGENT_PLACEHOLDER = '_No summary from the agent yet. The agent of this chat may write its own few points here: done, left, next step._';

// The limit error and the turn end are written last, so a modest tail holds them.
const STATE_TAIL_BYTES = 512 * 1024;
// The note's steps need the whole turn; read more, but only when a note is (re)built.
const NOTE_TAIL_BYTES = 4 * 1024 * 1024;
// A stop older than this whose window has already reset is history, not unfinished work: this
// keeps the first start from writing notes for every old chat that once ended on a limit.
const STOP_MAX_AGE_MS = 24 * 3600_000;
// Early warning: a plan window this full while chats are working.
export const WARN_PERCENT = 90;

const VENDOR_NAME: Record<VendorId, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

export function notesDir(rootPath: string): string {
  return path.join(rootPath, ...NOTES_DIR_PARTS);
}

/** `<vendor>-<last 8 characters of the session id>.md` (the last characters are random in every vendor's ids). */
export function noteFileName(vendor: VendorId, sessionId: string): string {
  const tail = sessionId.replace(/[^A-Za-z0-9]/g, '').slice(-8).toLowerCase() || 'chat';
  return `${vendor}-${tail}.md`;
}

export function stopKey(vendor: VendorId, sessionId: string, stoppedAt: number): string {
  return `${vendor}:${sessionId}:${stoppedAt}`;
}

// ---------------------------------------------------------------- front matter

export function parseFrontMatter(text: string): { meta: Record<string, string>; body: string } {
  const src = text.replace(/^﻿/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(src);
  if (!m) return { meta: {}, body: src };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let value = kv[2].trim();
    if (value.startsWith('"')) {
      try { value = JSON.parse(value); } catch { value = value.replace(/^"|"$/g, ''); }
    }
    meta[kv[1]] = value;
  }
  return { meta, body: src.slice(m[0].length) };
}

const yamlValue = (v: string) => (/^[\w.:+-]*$/.test(v) && v !== '' ? v : JSON.stringify(v));

// ---------------------------------------------------------------- note text

const oneLine = (v: unknown, max: number) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

export function formatLocal(msValue: number | null): string {
  if (!msValue) return 'an unknown time';
  return new Date(msValue).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function shortPath(file: string, roots: string[]): string {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const f = norm(file);
  for (const r of roots.map(norm).filter(Boolean).sort((a, b) => b.length - a.length)) {
    if (f.toLowerCase().startsWith(`${r.toLowerCase()}/`)) return f.slice(r.length + 1);
  }
  return f;
}

export interface NoteInput {
  vendor: VendorId;
  sessionId: string;
  title: string;
  stop: LimitStopInfo;
  trail: MindTrailEvent[];
  /** Project folder + work folder, to show file paths short. */
  roots: string[];
}

/** The OmniTool-generated part of a note: front matter and sections, up to the agent section. */
export function buildGeneratedNote(input: NoteInput): string {
  const { vendor, sessionId, stop, roots } = input;
  const title = oneLine(input.title || `${VENDOR_NAME[vendor]} chat`, 120);
  const at = (e: MindTrailEvent) => Date.parse(e.at) || 0;
  // Steps up to the stop (a step written in the same second still counts).
  const trail = input.trail.filter((e) => at(e) <= stop.at + 1000);
  const askIdx: number[] = [];
  trail.forEach((e, i) => { if (e.kind === 'ask') askIdx.push(i); });
  // The request this work answers: the last prompt, and the one before when the last is only
  // a nudge such as "continue".
  let from = askIdx.length ? askIdx[askIdx.length - 1] : 0;
  const asks: string[] = [];
  if (askIdx.length) {
    const last = trail[askIdx[askIdx.length - 1]];
    if (String(last.text || '').trim().length < 25 && askIdx.length > 1) {
      from = askIdx[askIdx.length - 2];
      asks.push(oneLine(trail[from].text, 300), `Then: "${oneLine(last.text, 80)}"`);
    } else asks.push(oneLine(last.text, 300));
  }
  const turn = trail.slice(from);
  const tools = turn.filter((e) => e.kind === 'tool');
  const edits = new Map<string, { added: number; removed: number }>();
  for (const e of tools) {
    if (e.change !== 'edit' || !e.path) continue;
    const key = shortPath(e.path, roots);
    const cur = edits.get(key) || { added: 0, removed: 0 };
    edits.set(key, { added: cur.added + (e.added || 0), removed: cur.removed + (e.removed || 0) });
  }
  const commands = tools.filter((e) => e.group === 'shell').length;
  const stepText = (e: MindTrailEvent) => oneLine([e.tool, e.target || (e.path ? shortPath(e.path, roots) : '')].filter(Boolean).join(' · '), 160);
  const lastSteps = tools.slice(-4).map(stepText);
  const lastTool = tools[tools.length - 1];
  const lastThought = [...turn].reverse().find((e) => e.kind === 'thought' && e.text);

  const done: string[] = [];
  const files = [...edits.entries()];
  for (const [file, d] of files.slice(0, 8)) done.push(`Changed \`${file}\` (+${d.added} −${d.removed})`);
  if (files.length > 8) done.push(`…and ${files.length - 8} more files`);
  if (!files.length) done.push('No file changes recorded in this turn.');
  if (commands) done.push(`Ran ${commands} command${commands === 1 ? '' : 's'}.`);
  if (lastSteps.length) done.push(`Last steps: ${lastSteps.join('; ')}`);

  const where: string[] = [];
  if (lastTool) where.push(`Last step: ${stepText(lastTool)}${lastTool.status === 'running' ? ' (did not finish)' : lastTool.status === 'failed' ? ' (failed)' : ''}`);
  if (lastThought) where.push(`Last thought: ${oneLine(lastThought.text, 220)}`);
  if (!where.length) where.push('Nothing recorded after the request.');

  const reset = stop.resetsAt ? formatLocal(stop.resetsAt) : null;
  const startedAt = trail[from] ? at(trail[from]) : 0;
  const meta: [string, string][] = [
    ['generator', NOTE_GENERATOR],
    ['vendor', vendor],
    ['session', sessionId],
    ['chat', title],
    ...(startedAt ? [['started', new Date(startedAt).toISOString()] as [string, string]] : []),
    ['stopped', new Date(stop.at).toISOString()],
    ['reason', reasonLabel(stop.reason)],
    ...(stop.resetsAt ? [['resets', new Date(stop.resetsAt).toISOString()] as [string, string]] : [])
  ];
  const lines = [
    '---',
    ...meta.map(([k, v]) => `${k}: ${yamlValue(v)}`),
    '---',
    '',
    `# Unfinished: ${title}`,
    '',
    `${VENDOR_NAME[vendor]} stopped on its **${reasonLabel(stop.reason)}** on ${formatLocal(stop.at)}.` +
      (reset ? ` The limit resets on ${reset}.` : ' The reset time was not recorded.') +
      ' OmniTool wrote this note and removes it when this chat finishes a turn normally.',
    '',
    '## What it was asked',
    '',
    ...(asks.length ? asks : ['No request recorded in the readable part of the chat.']).map((t) => `- ${t}`),
    '',
    '## What was done',
    '',
    ...done.map((t) => `- ${t}`),
    '',
    '## Where it stopped',
    '',
    ...where.map((t) => `- ${t}`),
    '',
    '## To continue',
    '',
    `- ${reset ? `Resume this chat after ${reset}` : 'Resume this chat when the limit has reset'}: open it from OmniTool's chat list (${VENDOR_NAME[vendor]}, "${title}").`,
    '- Or hand it to another agent with the ⇄ button next to the chat.',
    '',
    '## Agent summary',
    '',
    AGENT_MARK
  ];
  return lines.join('\n');
}

/** What a rewrite must keep: everything after the agent marker, or an agent-made note's whole body. */
export function preservedAgentPart(existing: string | null): string {
  if (existing === null) return `\n${AGENT_PLACEHOLDER}\n`;
  const idx = existing.indexOf(AGENT_MARK);
  if (idx >= 0) return existing.slice(idx + AGENT_MARK.length);
  const { meta, body } = parseFrontMatter(existing);
  if (meta.generator === NOTE_GENERATOR || !body.trim()) return `\n${AGENT_PLACEHOLDER}\n`;
  // A note the agent wrote before OmniTool did: its text becomes the agent section.
  return `\n${body.replace(/\s+$/, '')}\n`;
}

export function composeNote(generated: string, existing: string | null): string {
  return generated + preservedAgentPart(existing);
}

/** Writes only when the bytes differ, through a temporary file so readers never see half a note. */
export function writeIfChanged(file: string, text: string): boolean {
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  } catch {}
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.omnitool-tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.writeFileSync(file, text, 'utf8');
    try { fs.unlinkSync(tmp); } catch {}
  }
  return true;
}

function insideNotesDir(rootPath: string, fileName: string): string | null {
  if (!/^[\w.-]+\.md$/i.test(fileName)) return null;
  const dir = path.resolve(notesDir(rootPath));
  const full = path.resolve(dir, fileName);
  return path.dirname(full) === dir ? full : null;
}

/**
 * Removes one of OmniTool's own notes. Refuses anything else: a file outside the notes folder,
 * without OmniTool's generator mark, or (when `sessionId` is given) for another chat.
 */
export function removeOwnNote(rootPath: string, fileName: string, sessionId?: string): boolean {
  const full = insideNotesDir(rootPath, fileName);
  if (!full || !fs.existsSync(full)) return false;
  try {
    const { meta } = parseFrontMatter(fs.readFileSync(full, 'utf8'));
    if (meta.generator !== NOTE_GENERATOR) return false;
    if (sessionId && meta.session !== sessionId) return false;
    fs.unlinkSync(full);
    return true;
  } catch {
    return false;
  }
}

/** Every note in <rootPath>/docs/unfinished (OmniTool's and agents' own), newest stop first. */
export function listNotes(rootPath: string): UnfinishedNoteInfo[] {
  const dir = notesDir(rootPath);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => /\.md$/i.test(n));
  } catch {
    return [];
  }
  const out: UnfinishedNoteInfo[] = [];
  for (const fileName of names) {
    const fullPath = path.join(dir, fileName);
    let text = '';
    let mtime = 0;
    try {
      text = fs.readFileSync(fullPath, 'utf8');
      mtime = fs.statSync(fullPath).mtimeMs;
    } catch {
      continue;
    }
    const { meta, body } = parseFrontMatter(text);
    const h1 = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
    const prefix = /^(claude|codex|antigravity)-/i.exec(fileName)?.[1]?.toLowerCase();
    const vendor = (['claude', 'codex', 'antigravity'].includes(meta.vendor) ? meta.vendor : prefix) as VendorId | undefined;
    const agentPart = text.includes(AGENT_MARK) ? text.slice(text.indexOf(AGENT_MARK) + AGENT_MARK.length) : '';
    out.push({
      fileName,
      fullPath,
      title: meta.chat || (h1 ? h1.replace(/^Unfinished:\s*/i, '') : fileName.replace(/\.md$/i, '')),
      vendor: vendor || null,
      sessionId: meta.session || null,
      stoppedAt: meta.stopped || null,
      reason: meta.reason || null,
      resetsAt: meta.resets || null,
      ownedByOmniTool: meta.generator === NOTE_GENERATOR,
      hasAgentSummary: meta.generator === NOTE_GENERATOR ? !!agentPart.trim() && !agentPart.includes(AGENT_PLACEHOLDER) : true,
      updatedAt: mtime
    });
  }
  return out.sort((a, b) => (Date.parse(b.stoppedAt || '') || b.updatedAt) - (Date.parse(a.stoppedAt || '') || a.updatedAt));
}

// ---------------------------------------------------------------- the watcher

export interface UsageTickResult {
  /** A note was written or removed (the wiki needs a rebuild). */
  changed: boolean;
  /** Stops whose note someone removed by hand: remember them so the note is not written again. */
  newDismissals: string[];
  /** Plan windows at WARN_PERCENT or more while chats work. */
  alerts: UsageAlert[];
  /** Alerts seen for the first time (show a toast once per window). */
  freshAlerts: UsageAlert[];
  log: string[];
}

interface FileState { size: number; mtimeMs: number; state: TranscriptLimitState }

const isMainChat = (s: SessionSummary) =>
  (s.vendor === 'claude' || s.vendor === 'codex') && !!s.transcriptPath && !s.parentId && (!s.workerRole || s.workerRole === 'foreground');

export class UsageNotesWatch {
  private files = new Map<string, FileState>();
  /** stop key -> note path, for notes written in this run. */
  private written = new Map<string, string>();
  private alerted = new Set<string>();

  /** Limit state of a transcript, re-read only when the file changed. */
  stateOf(file: string, vendor: VendorId): TranscriptLimitState | null {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      return null;
    }
    const known = this.files.get(file);
    if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.state;
    const state = transcriptLimitState(readRecentCompleteJsonlLines(file, STATE_TAIL_BYTES), vendor);
    this.files.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, state });
    return state;
  }

  tick(snapshot: TelemetrySnapshot, project: ProjectItem | null, dismissed: Set<string>, now = Date.now()): UsageTickResult {
    const result: UsageTickResult = { changed: false, newDismissals: [], alerts: [], freshAlerts: [], log: [] };
    if (snapshot.isDemoData) return result;
    result.alerts = usageAlerts(snapshot, now);
    for (const a of result.alerts) if (!this.alerted.has(a.key)) { this.alerted.add(a.key); result.freshAlerts.push(a); }
    if (!project) return result;

    const dir = notesDir(project.rootPath);
    const roots = snapshot.activeProjectRoots || [project.rootPath];
    const chats = snapshot.sessions.filter(isMainChat);
    const states = new Map<string, TranscriptLimitState>();
    for (const s of chats) {
      const st = this.stateOf(s.transcriptPath!, s.vendor);
      if (st) states.set(`${s.vendor}:${s.id}`, st);
    }

    // Write or refresh notes for chats stopped on their limit now.
    for (const s of chats) {
      const st = states.get(`${s.vendor}:${s.id}`);
      if (!st?.stop || !isStoppedNow(st) || s.status === 'working') continue;
      const stop = st.stop;
      if (now - stop.at > STOP_MAX_AGE_MS && !(stop.resetsAt && stop.resetsAt > now)) continue;
      const key = stopKey(s.vendor, s.id, stop.at);
      if (dismissed.has(key)) continue;
      const file = path.join(dir, noteFileName(s.vendor, s.id));
      const exists = fs.existsSync(file);
      if (this.written.has(key)) {
        // Written in this run and gone now: someone removed it by hand. Do not write it again.
        if (!exists) {
          this.written.delete(key);
          result.newDismissals.push(key);
          result.log.push(`note removed by hand: ${path.basename(file)}`);
        }
        continue;
      }
      let existing: string | null = null;
      try { existing = exists ? fs.readFileSync(file, 'utf8') : null; } catch {}
      // Another chat's note under the same short name (very unlikely): keep it, use the full id.
      const owner = existing ? parseFrontMatter(existing).meta : {};
      const target = owner.generator === NOTE_GENERATOR && owner.session && owner.session !== s.id
        ? path.join(dir, `${s.vendor}-${s.id.replace(/[^A-Za-z0-9-]/g, '')}.md`)
        : file;
      if (target !== file) {
        try { existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null; } catch { existing = null; }
      }
      const records = readRecentCompleteJsonlLines(s.transcriptPath!, NOTE_TAIL_BYTES);
      const trail = mindTrail(records, s.vendor as 'claude' | 'codex', 400);
      const text = composeNote(buildGeneratedNote({ vendor: s.vendor, sessionId: s.id, title: s.title, stop, trail, roots }), existing);
      try {
        if (writeIfChanged(target, text)) {
          result.changed = true;
          result.log.push(`note written: ${path.basename(target)} (${reasonLabel(stop.reason)})`);
        }
        this.written.set(key, target);
      } catch (err) {
        result.log.push(`note could not be written: ${target}: ${String(err)}`);
      }
    }

    // Remove OmniTool's notes for chats that finished a turn normally after their stop.
    for (const note of listNotes(project.rootPath)) {
      if (!note.ownedByOmniTool || !note.vendor || !note.sessionId || !note.stoppedAt) continue;
      const st = states.get(`${note.vendor}:${note.sessionId}`);
      const stoppedAt = Date.parse(note.stoppedAt);
      if (!st || !Number.isFinite(stoppedAt) || !completedSince(st, stoppedAt)) continue;
      if (removeOwnNote(project.rootPath, note.fileName, note.sessionId)) {
        this.written.delete(stopKey(note.vendor, note.sessionId, stoppedAt));
        result.changed = true;
        result.log.push(`note removed (chat finished): ${note.fileName}`);
      }
    }
    return result;
  }
}

// ---------------------------------------------------------------- early warning

const geminiModel = (model: string) => !/claude|gpt|opus|sonnet|haiku|o\d/i.test(model);

/** Plan windows at WARN_PERCENT or more while chats of that plan are working (a passed reset counts as 0%). */
export function usageAlerts(snapshot: TelemetrySnapshot, now = Date.now()): UsageAlert[] {
  const q = snapshot.quotas;
  const working = snapshot.sessions.filter((s) => s.status === 'working' && isForegroundChatSession(s));
  const windows: { vendor: VendorId; window: 'five_hour' | 'weekly'; label: string; win: { usedPercent: number; resetsAtIso: string | null; available: boolean } | undefined; count: number }[] = [];
  const count = (v: VendorId, pool?: 'gemini' | 'external') =>
    working.filter((s) => s.vendor === v && (!pool || (pool === 'gemini') === geminiModel(s.model || ''))).length;
  windows.push({ vendor: 'claude', window: 'five_hour', label: 'Claude 5h limit', win: q.claude?.fiveHour, count: count('claude') });
  windows.push({ vendor: 'claude', window: 'weekly', label: 'Claude weekly limit', win: q.claude?.sevenDay, count: count('claude') });
  windows.push({ vendor: 'codex', window: 'five_hour', label: 'Codex 5h limit', win: q.codex?.fiveHour, count: count('codex') });
  windows.push({ vendor: 'codex', window: 'weekly', label: 'Codex weekly limit', win: q.codex?.weekly, count: count('codex') });
  windows.push({ vendor: 'antigravity', window: 'five_hour', label: 'Antigravity Gemini 5h limit', win: q.antigravity?.geminiFiveHour, count: count('antigravity', 'gemini') });
  windows.push({ vendor: 'antigravity', window: 'weekly', label: 'Antigravity Gemini weekly limit', win: q.antigravity?.geminiWeekly, count: count('antigravity', 'gemini') });
  windows.push({ vendor: 'antigravity', window: 'five_hour', label: 'Antigravity Claude/GPT 5h limit', win: q.antigravity?.externalFiveHour, count: count('antigravity', 'external') });
  windows.push({ vendor: 'antigravity', window: 'weekly', label: 'Antigravity Claude/GPT weekly limit', win: q.antigravity?.externalWeekly, count: count('antigravity', 'external') });
  const out: UsageAlert[] = [];
  for (const w of windows) {
    if (w.vendor === 'claude' && snapshot.profileKey && now - (q.claude.updatedAt || 0) > 15 * 60_000) continue;
    if (!w.win || !w.win.available || w.count === 0) continue;
    const reset = w.win.resetsAtIso ? Date.parse(w.win.resetsAtIso) : NaN;
    const used = Number.isFinite(reset) && reset < now ? 0 : Number(w.win.usedPercent) || 0;
    if (used < WARN_PERCENT) continue;
    const pct = Math.round(used);
    out.push({
      key: `${w.label}:${w.win.resetsAtIso || snapshot.profileKey || ''}`,
      vendor: w.vendor,
      window: w.window,
      usedPercent: pct,
      workingChats: w.count,
      resetsAt: w.win.resetsAtIso,
      text: `${w.label} at ${pct}% — ${w.count} chat${w.count === 1 ? '' : 's'} working`
    });
  }
  return out;
}

export type { LimitReason };
