import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import type { ActiveWorkerDetail, QuotaWindow, SessionSummary } from '../../shared/types';
import { fileUriToFsPath, pathsMatchAnyRoot } from '../projectPaths';
import { readRecentCompleteJsonlLines } from './jsonlTail';
import { decodeAgyGenMetadata, decodeAgySummaryMetadata } from './protobufLite';

export interface AgyQuotaCache {
  updatedAt: number | null;
  geminiFiveHour: QuotaWindow;
  geminiWeekly: QuotaWindow;
  externalFiveHour: QuotaWindow;
  externalWeekly: QuotaWindow;
  sourceNote: string;
}

let cachedQuota: AgyQuotaCache = {
  updatedAt: null,
  geminiFiveHour: { label: 'Gemini models · 5-hour limit', usedPercent: 0, resetsAtIso: null, available: false },
  geminiWeekly: { label: 'Gemini models · weekly limit', usedPercent: 0, resetsAtIso: null, available: false },
  externalFiveHour: { label: 'Claude & GPT models · 5-hour limit', usedPercent: 0, resetsAtIso: null, available: false },
  externalWeekly: { label: 'Claude & GPT models · weekly limit', usedPercent: 0, resetsAtIso: null, available: false },
  sourceNote: 'Polled via agy usage --json'
};
let lastQuotaPollMs = 0;
let quotaPoll: Promise<void> | null = null;

// agy names its buckets "... Limit Remaining" while OmniTool shows the used share, and both pools
// use the same names; so each bar gets its own plain label.
const BUCKET_LABELS: Record<string, string> = {
  'gemini-5h': 'Gemini models · 5-hour limit',
  'gemini-weekly': 'Gemini models · weekly limit',
  '3p-5h': 'Claude & GPT models · 5-hour limit',
  '3p-weekly': 'Claude & GPT models · weekly limit'
};

/** Asks `agy usage --json` for fresh figures (at most every 90 s unless forced). Resolves when it answered. */
export function refreshAntigravityQuotaAsync(agyBinary: string | null, force = false): Promise<void> {
  if (!agyBinary || !fs.existsSync(agyBinary)) return Promise.resolve();
  if (quotaPoll) return quotaPoll;
  if (!force && Date.now() - lastQuotaPollMs < 90_000) return Promise.resolve();

  lastQuotaPollMs = Date.now();
  quotaPoll = new Promise<void>((resolve) => {
    execFile(agyBinary, ['usage', '--json'], { timeout: 12_000, windowsHide: true }, (err, stdout) => {
      quotaPoll = null;
      if (!err && stdout) applyAgyUsage(stdout);
      resolve();
    });
  });
  return quotaPoll;
}

function applyAgyUsage(stdout: string): void {
    try {
      const parsed = JSON.parse(stdout);
      const groups = parsed?.command?.data?.groups;
      if (!Array.isArray(groups)) return;

      const next: AgyQuotaCache = {
        ...cachedQuota,
        updatedAt: Date.now(),
        sourceNote: 'From agy usage --json (asked every 90 s)'
      };

      for (const grp of groups) {
        for (const b of grp.buckets || []) {
          const usedPct = Math.max(0, Math.min(100, Math.round((1 - Number(b.remaining_fraction ?? 1)) * 1000) / 10));
          const win: QuotaWindow = {
            label: BUCKET_LABELS[b.id] || String(b.name || b.id).replace(/\s*remaining\s*$/i, ''),
            usedPercent: usedPct,
            resetsAtIso: b.reset_time || null,
            available: true
          };
          if (b.id === 'gemini-5h') next.geminiFiveHour = win;
          if (b.id === 'gemini-weekly') next.geminiWeekly = win;
          if (b.id === '3p-5h') next.externalFiveHour = win;
          if (b.id === '3p-weekly') next.externalWeekly = win;
        }
      }
      cachedQuota = next;
    } catch {}
}

function uriListMatchesProject(workspaceUrisRaw: unknown, projectRoots: string[]): string | null {
  if (!workspaceUrisRaw) return null;
  let candidates: string[] = [];
  if (typeof workspaceUrisRaw === 'string') {
    try {
      const parsed = JSON.parse(workspaceUrisRaw);
      candidates = Array.isArray(parsed) ? parsed : [workspaceUrisRaw];
    } catch {
      candidates = workspaceUrisRaw.split(/[,;\s]+/);
    }
  }
  for (const raw of candidates) {
    const cleaned = fileUriToFsPath(String(raw || '').trim());
    if (!cleaned) continue;
    if (pathsMatchAnyRoot(cleaned, projectRoots)) return cleaned;
  }
  return null;
}

export function pollAntigravityTelemetry(
  agyDataDir: string | null,
  agyBinary: string | null,
  projectRoots: string[],
  opts?: { includeDefaultDirs?: boolean }
): { sessions: SessionSummary[]; workers: ActiveWorkerDetail[]; quota: AgyQuotaCache } {
  void refreshAntigravityQuotaAsync(agyBinary, false);

  if (projectRoots.length === 0) {
    return { sessions: [], workers: [], quota: cachedQuota };
  }

  const includeDefaults = opts?.includeDefaultDirs !== false;
  const geminiRoot = process.env.GEMINI_DIR || path.join(os.homedir(), '.gemini');
  // Scan both Antigravity CLI (~/.gemini/antigravity-cli) and Antigravity Desktop (~/.gemini/antigravity)
  const candidateDirs = Array.from(
    new Set(
      [
        agyDataDir,
        ...(includeDefaults
          ? [path.join(geminiRoot, 'antigravity'), path.join(geminiRoot, 'antigravity-cli')]
          : [])
      ].filter((d): d is string => Boolean(d && fs.existsSync(d)))
    )
  );

  if (candidateDirs.length === 0) {
    return { sessions: [], workers: [], quota: cachedQuota };
  }

  const sessionsMap = new Map<string, SessionSummary>();
  const workersMap = new Map<string, ActiveWorkerDetail>();

  for (const dataDir of candidateDirs) {
    const summariesDbPath = path.join(dataDir, 'conversation_summaries.db');
    if (!fs.existsSync(summariesDbPath)) continue;

    let sumDb: DatabaseSync | null = null;
    try {
      sumDb = new DatabaseSync(summariesDbPath, { readOnly: true });
      const colRows = sumDb.prepare('PRAGMA table_info(conversation_summaries)').all() as Array<{ name?: string }>;
      const colSet = new Set(colRows.map((c) => String(c.name || '')));
      const optionalCols = [
        'agent_name',
        'parent_conversation_id',
        'nesting_depth',
        'last_user_input_step_index',
        'raw_summary'
      ].filter((c) => colSet.has(c));
      const selectCols = [
        'conversation_id',
        'title',
        'preview',
        'workspace_uris',
        'status',
        'not_fully_idle',
        'last_modified_time',
        ...optionalCols
      ].join(', ');

      const parentMap = new Map<string, string>();
      try {
        const pRows = sumDb
          .prepare('SELECT conversation_id, parent_id FROM conversation_parents')
          .all() as Array<{ conversation_id?: string; parent_id?: string }>;
        for (const pr of pRows) {
          const cid = String(pr.conversation_id || '').trim();
          const pid = String(pr.parent_id || '').trim();
          if (cid && pid) parentMap.set(cid, pid);
        }
      } catch {}

      const rows = sumDb.prepare(
        `SELECT ${selectCols}
         FROM conversation_summaries
         ORDER BY last_modified_time DESC`
      ).all() as Array<Record<string, any>>;

      for (const row of rows) {
        const convId = String(row.conversation_id || '');
        if (!convId) continue;
        const matchedCwd = uriListMatchesProject(row.workspace_uris, projectRoots);
        if (!matchedCwd) continue;

        const pbMeta = row.raw_summary instanceof Uint8Array ? decodeAgySummaryMetadata(row.raw_summary) : null;
        const sqlParent = String(row.parent_conversation_id || '').trim() || parentMap.get(convId) || '';
        const pbRootParent =
          pbMeta?.rootConversationId && pbMeta.rootConversationId !== convId ? pbMeta.rootConversationId : '';
        const resolvedParentId =
          sqlParent ||
          (pbMeta?.parentConversationId || '').trim() ||
          (pbMeta?.workflowParentId || '').trim() ||
          pbRootParent ||
          '';
        const nestingDepth = Number(row.nesting_depth || 0);
        const agentName = String(row.agent_name || '').trim() || (pbMeta?.agentName || '').trim();
        const hasUserStep = colSet.has('last_user_input_step_index')
          ? Number(row.last_user_input_step_index ?? -1) >= 0
          : false;
        const isSubagent =
          Boolean(resolvedParentId) ||
          nestingDepth > 0 ||
          Boolean(pbMeta?.subagentType || pbMeta?.subagentRole || pbMeta?.workflowParentId) ||
          (Boolean(agentName) && !hasUserStep);

        const hasLock = fs.existsSync(path.join(dataDir, 'presence', `${convId}.lock`));
        const isBusy = Boolean(row.not_fully_idle) || hasLock;
        const rawTs = row.last_modified_time;
        const updatedMs = typeof rawTs === 'number'
          ? (rawTs < 1e11 ? rawTs * 1000 : rawTs)
          : (Date.parse(String(rawTs || '')) || Date.now());

        // Read plaintext thinking & tool calls from transcript.jsonl
        const transcriptPath = path.join(dataDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
        const lines = readRecentCompleteJsonlLines(transcriptPath, 192 * 1024);

        let modelId = 'gemini-4-neon-high';
        let thinkingText = '';
        let lastTool = 'Ready';
        let stepRunning = false;

        for (const rec of lines) {
          if (rec.model) modelId = rec.model;
          if (rec.status === 'RUNNING') stepRunning = true;
          if (rec.status === 'DONE' || rec.status === 'ERROR') stepRunning = false;
          if (typeof rec.thinking === 'string' && rec.thinking.trim()) {
            thinkingText = rec.thinking;
          }
          if (Array.isArray(rec.tool_calls) && rec.tool_calls.length > 0) {
            const tc = rec.tool_calls[rec.tool_calls.length - 1];
            const argTarget = tc?.args?.Path || tc?.args?.CommandLine || '';
            lastTool = `${tc?.name || 'tool'}${argTarget ? ' ' + String(argTarget).slice(0, 60) : ''}`;
          }
        }

        // Read exact Protobuf TTFT & streaming tok/s from conversations/<uuid>.db
        let tokPerSec = 0;
        let ttftMs: number | null = null;
        let modelLabel = modelId;
        let inputTokens = 0;
        let outputTokens = 0;
        let thinkingTokens = 0;
        let cachedTokens = 0;
        let contextUsed: number | null = null;
        let contextMax: number | null = null;

        const convDbPath = path.join(dataDir, 'conversations', `${convId}.db`);
        if (fs.existsSync(convDbPath)) {
          let convDb: DatabaseSync | null = null;
          try {
            convDb = new DatabaseSync(convDbPath, { readOnly: true });
            const genRow = convDb.prepare(`SELECT data FROM gen_metadata ORDER BY idx DESC LIMIT 1`).get() as { data?: Uint8Array } | undefined;
            if (genRow?.data) {
              const decoded = decodeAgyGenMetadata(genRow.data);
              if (decoded) {
                inputTokens = decoded.inputTokens;
                outputTokens = decoded.outputTokens;
                thinkingTokens = decoded.thinkingTokens;
                cachedTokens = decoded.cacheReadTokens;
                contextUsed = decoded.contextUsed;
                contextMax = decoded.contextMax;
                if (decoded.modelId) modelId = decoded.modelId;
                if (decoded.modelLabel) modelLabel = decoded.modelLabel;
                if (decoded.ttftSeconds) ttftMs = Math.round(decoded.ttftSeconds * 1000);
                if (decoded.durationSeconds && decoded.outputTokens > 0) {
                  tokPerSec = Number((decoded.outputTokens / decoded.durationSeconds).toFixed(1));
                }
              }
            }
          } catch {} finally {
            try { convDb?.close(); } catch {}
          }
        }

        const rowStatusStr = String(row.status || '').toUpperCase();
        const isWaiting =
          rowStatusStr.includes('WAIT') ||
          rowStatusStr.includes('ASK') ||
          rowStatusStr.includes('APPROV') ||
          rowStatusStr.includes('CONFIRM');
        const activeNow = (isBusy || stepRunning) && !isWaiting;
        const status: 'working' | 'waiting' | 'idle' = isWaiting ? 'waiting' : activeNow ? 'working' : 'idle';
        const rawTitle = String(row.title || '').trim();
        const previewSnippet = String(row.preview || '').trim().replace(/\s+/g, ' ').slice(0, 64);
        const helperRoleTitle =
          (pbMeta?.subagentRole || '').trim() ||
          (pbMeta?.workflowRole || '').trim() ||
          (isSubagent && agentName ? `Subagent (${agentName})` : '');
        const existingSession = sessionsMap.get(convId);
        const mergedSubagent = isSubagent || Boolean(existingSession?.isSubagent);
        const mergedParentId = resolvedParentId || existingSession?.parentId;
        const workerRole: 'foreground' | 'subagent' = mergedSubagent ? 'subagent' : 'foreground';
        const bestRawTitle = rawTitle || existingSession?.rawTitle || '';
        const defaultFallback = mergedSubagent ? 'Antigravity Subagent' : 'Antigravity Chat';
        const title =
          bestRawTitle ||
          helperRoleTitle ||
          (existingSession && existingSession.title !== 'Antigravity Chat' && existingSession.title !== 'Antigravity Subagent'
            ? existingSession.title
            : '') ||
          previewSnippet ||
          defaultFallback;

        if (
          !existingSession ||
          updatedMs > existingSession.updatedAt ||
          (rawTitle && !existingSession.rawTitle) ||
          (mergedSubagent && !existingSession.isSubagent) ||
          (mergedParentId && !existingSession.parentId)
        ) {
          sessionsMap.set(convId, {
            id: convId,
            vendor: 'antigravity',
            title,
            rawTitle: bestRawTitle,
            cwd: matchedCwd,
            model: modelLabel,
            status: activeNow || existingSession?.status === 'working' ? 'working' : status,
            updatedAt: Math.max(updatedMs, existingSession?.updatedAt || 0),
            tokPerSec: activeNow ? tokPerSec : (existingSession?.tokPerSec || 0),
            speedKind: tokPerSec > 0 ? 'exact' : (existingSession?.speedKind || 'idle'),
            lastActivity: lastTool !== 'Ready' ? lastTool : (existingSession?.lastActivity || lastTool),
            isSubagent: mergedSubagent,
            workerRole,
            transcriptPath: fs.existsSync(transcriptPath) ? transcriptPath : existingSession?.transcriptPath,
            parentId: mergedParentId || undefined
          });
        }

        if (activeNow || Date.now() - updatedMs < 15 * 60 * 1000) {
          const existingWorker = workersMap.get(convId);
          const mergedWorkerRole: 'foreground' | 'subagent' =
            mergedSubagent || existingWorker?.role === 'subagent' ? 'subagent' : 'foreground';
          if (!existingWorker || updatedMs >= existingWorker.updatedAt || thinkingText || (mergedWorkerRole === 'subagent' && existingWorker.role !== 'subagent')) {
            workersMap.set(convId, {
              id: convId,
              vendor: 'antigravity',
              name: title,
              cwd: matchedCwd,
              modelId,
              modelLabel,
              effort: 'high',
              role: mergedWorkerRole,
              status,
              tokPerSec: activeNow ? tokPerSec : 0,
              speedKind: tokPerSec > 0 ? 'exact' : 'idle',
              tpm: activeNow ? Math.round(tokPerSec * 60) : 0,
              ttftMs,
              inputTokens,
              outputTokens,
              thinkingTokens,
              cachedTokens,
              contextUsed,
              contextMax,
              thinkingText: thinkingText || existingWorker?.thinkingText || 'Plaintext planner thinking ready (streamed from transcript.jsonl)...',
              thinkingSource: thinkingText ? 'plaintext' : (existingWorker?.thinkingSource || 'none'),
              currentToolOrFile: lastTool,
              updatedAt: updatedMs
            });
          }
        }
      }
    } catch {} finally {
      try { sumDb?.close(); } catch {}
    }
  }

  const sessions = Array.from(sessionsMap.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  const workers = Array.from(workersMap.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  return { sessions, workers, quota: cachedQuota };
}
