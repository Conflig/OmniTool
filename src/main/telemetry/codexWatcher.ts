import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { ActiveWorkerDetail, QuotaWindow, SessionSummary } from '../../shared/types';
import { findLatestVersionedSqlite } from '../resolveEnvironment';
import { pathsMatchAnyRoot } from '../projectPaths';
import { mindContext } from './mindTrail';
import { readRecentCompleteJsonlLines } from './jsonlTail';

export interface CodexWatchResult {
  sessions: SessionSummary[];
  workers: ActiveWorkerDetail[];
  quota: {
    updatedAt: number | null;
    planType: string | null;
    fiveHour: QuotaWindow;
    weekly: QuotaWindow;
    sourceNote: string;
  };
}

function formatCodexModelLabel(modelId: string): string {
  if (!modelId) return 'Codex';
  if (modelId === 'codex-auto-review') return 'Codex Guardian Review';
  return modelId;
}

export function pollCodexTelemetry(codexDataDir: string | null, projectRoots: string[]): CodexWatchResult {
  const emptyQuota: CodexWatchResult['quota'] = {
    updatedAt: null,
    planType: null,
    fiveHour: { label: '5-Hour Primary (300m)', usedPercent: 0, resetsAtIso: null, available: false },
    weekly: { label: 'Weekly Secondary (10080m)', usedPercent: 0, resetsAtIso: null, available: false },
    sourceNote: 'Waiting for token_count rate_limits snapshot in rollout-*.jsonl'
  };

  if (!codexDataDir || !fs.existsSync(codexDataDir)) {
    return { sessions: [], workers: [], quota: emptyQuota };
  }

  const stateDbPath = findLatestVersionedSqlite(codexDataDir, 'state');
  const historyDbPath = findLatestVersionedSqlite(codexDataDir, 'thread_history');
  if (!stateDbPath) {
    return { sessions: [], workers: [], quota: emptyQuota };
  }

  let stateDb: DatabaseSync | null = null;
  let historyDb: DatabaseSync | null = null;

  const sessions: SessionSummary[] = [];
  const workers: ActiveWorkerDetail[] = [];
  let quota = emptyQuota;

  try {
    stateDb = new DatabaseSync(stateDbPath, { readOnly: true });
    if (historyDbPath && fs.existsSync(historyDbPath)) {
      historyDb = new DatabaseSync(historyDbPath, { readOnly: true });
    }

    // Track in-progress turns & recent items from thread_history_*.sqlite
    const inProgressTurnThreads = new Set<string>();
    const recentThreadActivity = new Map<string, string>();

    if (historyDb) {
      try {
        const activeRows = historyDb.prepare(
          `SELECT thread_id FROM thread_turns WHERE status = 'inProgress' OR completed_at IS NULL`
        ).all() as Array<{ thread_id: string }>;
        for (const r of activeRows) {
          if (r.thread_id) inProgressTurnThreads.add(r.thread_id);
        }
      } catch {}

      try {
        const itemRows = historyDb.prepare(
          `SELECT thread_id, item_json FROM thread_items ORDER BY rowid DESC LIMIT 60`
        ).all() as Array<{ thread_id: string; item_json: string }>;
        for (const row of itemRows) {
          if (!row.thread_id || recentThreadActivity.has(row.thread_id)) continue;
          try {
            const item = JSON.parse(row.item_json);
            if (item.type === 'commandExecution' && item.command) {
              recentThreadActivity.set(row.thread_id, `Cmd: ${String(item.command).slice(0, 68)}`);
            } else if (item.type === 'fileChange' && Array.isArray(item.changes) && item.changes[0]?.path) {
              recentThreadActivity.set(row.thread_id, `Edit: ${item.changes[0].path}`);
            } else if (item.type === 'collabAgentToolCall') {
              recentThreadActivity.set(row.thread_id, `Subagent Collab: ${item.tool || 'spawn'}`);
            }
          } catch {}
        }
      } catch {}
    }

    // Map spawned child threads
    const childThreadIds = new Set<string>();
    const parentOf = new Map<string, string>();
    try {
      const edges = stateDb.prepare(
        `SELECT parent_thread_id, child_thread_id FROM thread_spawn_edges`
      ).all() as Array<{ parent_thread_id: string; child_thread_id: string }>;
      for (const e of edges) {
        if (e.child_thread_id) childThreadIds.add(e.child_thread_id);
        if (e.child_thread_id && e.parent_thread_id) parentOf.set(e.child_thread_id, e.parent_thread_id);
      }
    } catch {}

    // Query threads table dynamically
    let threadRows: Array<Record<string, any>> = [];
    try {
      threadRows = stateDb.prepare(
        `SELECT id, cwd, updated_at, rollout_path, title, model FROM threads ORDER BY updated_at DESC`
      ).all() as Array<Record<string, any>>;
    } catch {}

    let newestQuotaTs = 0;

    let recent = 0;
    for (const row of threadRows) {
      const threadId = String(row.id || '');
      const cwd = String(row.cwd || '');
      // Include recent global logs for account limits, then skip unrelated projects before any I/O.
      const matched = pathsMatchAnyRoot(cwd, projectRoots);
      if (recent++ >= 12 && !matched) continue;
      const rolloutPath = typeof row.rollout_path === 'string' ? row.rollout_path : '';
      const rawUpdated = row.updated_at;
      const updatedMs = typeof rawUpdated === 'number'
        ? (rawUpdated < 1e11 ? rawUpdated * 1000 : rawUpdated)
        : (Date.parse(String(rawUpdated || '')) || Date.now());

      // Inspect rollout JSONL for global account rate_limits and per-thread telemetry
      const lines = rolloutPath && fs.existsSync(rolloutPath)
        ? readRecentCompleteJsonlLines(rolloutPath, 256 * 1024)
        : [];

      let modelId = String(row.model || 'codex');
      let effort = 'high';
      let reasoningText = '';
      let firstUserPrompt = '';
      let totalIn = 0;
      let totalOut = 0;
      let totalReasoning = 0;
      let totalCached = 0;
      let workerRole: 'foreground' | 'subagent' | 'guardian' = childThreadIds.has(threadId) ? 'subagent' : 'foreground';
      let taskActiveFromEvents = false;

      const tokenSnapshots: Array<{ ts: number; outTokens: number; totalTokens: number }> = [];
      const seenResponses = new Set<string>();

      for (const rec of lines) {
        const recTs = Date.parse(rec.timestamp) || updatedMs;
        if (rec.type === 'session_meta' && rec.payload) {
          if (rec.payload.source?.subagent?.thread_spawn) workerRole = 'subagent';
          if (rec.payload.source?.subagent?.other === 'guardian') workerRole = 'guardian';
        } else if (rec.type === 'turn_context' && rec.payload) {
          if (rec.payload.model) modelId = rec.payload.model;
          if (rec.payload.effort) effort = rec.payload.effort;
        } else if (rec.type === 'token_usage_record' && rec.payload) {
          if (rec.payload.model) modelId = rec.payload.model;
          const dedupeKey = `${rec.payload.thread_id || threadId}:${rec.payload.response_id || rec.ordinal}`;
          if (!seenResponses.has(dedupeKey) && rec.payload.usage) {
            seenResponses.add(dedupeKey);
            const u = rec.payload.usage;
            tokenSnapshots.push({
              ts: recTs,
              outTokens: Number(u.output_tokens || 0),
              totalTokens: Number(u.total_tokens || 0)
            });
          }
        } else if (rec.type === 'event_msg' && rec.payload) {
          const p = rec.payload;
          if (!firstUserPrompt && p.type === 'user_message' && typeof p.message === 'string' && p.message.trim()) {
            firstUserPrompt = p.message.trim().replace(/\s+/g, ' ').slice(0, 64);
          }
          if (p.type === 'task_started') taskActiveFromEvents = true;
          if (p.type === 'task_complete' || p.type === 'turn_aborted') taskActiveFromEvents = false;
          if (p.type === 'thread_settings_applied' && p.thread_settings) {
            if (p.thread_settings.model) modelId = p.thread_settings.model;
            if (p.thread_settings.reasoning_effort) effort = p.thread_settings.reasoning_effort;
          }
          if (p.type === 'item_completed' && p.item?.type === 'Reasoning') {
            const arr = p.item.summary_text;
            if (Array.isArray(arr) && arr.length > 0) {
              reasoningText = arr.join(' ');
            } else if (typeof arr === 'string' && arr.trim()) {
              reasoningText = arr;
            }
          }
          if (p.type === 'token_count') {
            if (p.info?.total_token_usage) {
              const tu = p.info.total_token_usage;
              totalIn = Number(tu.input_tokens || 0);
              totalOut = Number(tu.output_tokens || 0);
              totalReasoning = Number(tu.reasoning_output_tokens || 0);
              totalCached = Number(tu.cached_input_tokens || 0);
            }
            if (p.info?.last_token_usage) {
              tokenSnapshots.push({
                ts: recTs,
                outTokens: Number(p.info.last_token_usage.output_tokens || 0),
                totalTokens: Number(p.info.last_token_usage.total_tokens || 0)
              });
            }
            if ((p.rate_limits?.primary || p.rate_limits?.secondary) && recTs >= newestQuotaTs) {
              newestQuotaTs = recTs;
              const rl = p.rate_limits;
              const prim = rl.primary;
              const sec = rl.secondary;
              quota = {
                updatedAt: recTs,
                planType: rl.plan_type || null,
                fiveHour: {
                  label: `Primary (${prim?.window_minutes || 300}m)`,
                  usedPercent: Number(prim?.used_percent ?? 0),
                  resetsAtIso: prim?.resets_at ? new Date(Number(prim.resets_at) * 1000).toISOString() : null,
                  available: Boolean(prim)
                },
                weekly: {
                  label: `Weekly (${sec?.window_minutes || 10080}m)`,
                  usedPercent: Number(sec?.used_percent ?? 0),
                  resetsAtIso: sec?.resets_at ? new Date(Number(sec.resets_at) * 1000).toISOString() : null,
                  available: Boolean(sec)
                },
                sourceNote: `From the newest Codex chat log, rollout-*.jsonl (${rl.plan_type ? rl.plan_type.toUpperCase() : 'Codex'})`
              };
            }
          }
        }
      }

      if (modelId === 'codex-auto-review') workerRole = 'guardian';

      // Filter project-scoped sessions & workers strictly to the project folder or its work folder
      if (!matched) {
        continue;
      }

      // Compute rolling tok/s across recent mid-turn pulses (~11.5-21s apart)
      let rollingTokPerSec = 0;
      if (tokenSnapshots.length >= 2) {
        const recent = tokenSnapshots.slice(-4);
        const spanSec = (recent[recent.length - 1].ts - recent[0].ts) / 1000;
        const sumOut = recent.slice(1).reduce((acc, s) => acc + s.outTokens, 0);
        if (spanSec > 0.5 && sumOut > 0) {
          rollingTokPerSec = Number((sumOut / spanSec).toFixed(1));
        }
      }

      const isWorking = inProgressTurnThreads.has(threadId) || taskActiveFromEvents;
      const status: 'working' | 'waiting' | 'idle' = isWorking ? 'working' : 'idle';
      const rawTitle = String(row.title || row.name || '').trim();
      const title = rawTitle || firstUserPrompt || 'Codex Chat';
      const activity = recentThreadActivity.get(threadId) || (isWorking ? 'Executing turn...' : 'Idle');
      const modelLabel = formatCodexModelLabel(modelId);

      sessions.push({
        id: threadId,
        vendor: 'codex',
        title,
        rawTitle,
        cwd,
        model: modelLabel,
        status,
        updatedAt: updatedMs,
        tokPerSec: isWorking ? rollingTokPerSec : 0,
        speedKind: rollingTokPerSec > 0 ? 'rolling' : 'idle',
        lastActivity: activity,
        isSubagent: workerRole !== 'foreground',
        workerRole,
        transcriptPath: rolloutPath || undefined,
        parentId: parentOf.get(threadId)
      });

      if (isWorking || Date.now() - updatedMs < 15 * 60 * 1000) {
        const context = mindContext(lines, 'codex');
        workers.push({
          id: threadId,
          vendor: 'codex',
          name: title,
          cwd,
          modelId,
          modelLabel,
          effort,
          role: workerRole,
          status,
          tokPerSec: isWorking ? rollingTokPerSec : 0,
          speedKind: rollingTokPerSec > 0 ? 'rolling' : 'idle',
          tpm: isWorking ? Math.round(rollingTokPerSec * 60) : 0,
          ttftMs: null,
          inputTokens: totalIn,
          outputTokens: totalOut,
          thinkingTokens: totalReasoning,
          cachedTokens: totalCached,
          contextUsed: context?.used ?? null,
          contextMax: context?.window ?? null,
          thinkingText: reasoningText || `Encrypted Codex reasoning — live SQLite item feed: ${activity}`,
          thinkingSource: reasoningText ? 'summarized' : 'encrypted-fallback',
          currentToolOrFile: activity,
          updatedAt: updatedMs
        });
      }
    }
  } catch {
    // Graceful fallback if DB is temporarily locked or absent
  } finally {
    try { historyDb?.close(); } catch {}
    try { stateDb?.close(); } catch {}
  }

  return { sessions, workers, quota };
}
