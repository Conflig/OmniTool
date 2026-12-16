import fs from 'node:fs';
import path from 'node:path';
import type { ActiveWorkerDetail, QuotaWindow, SessionSummary } from '../../shared/types';
import { pathsMatchAnyRoot } from '../projectPaths';
import { mindContext } from './mindTrail';
import type { ClaudeScope } from '../claudeDesktopSessions';
import { readRecentCompleteJsonlLines } from './jsonlTail';

export interface ClaudeWatchResult {
  sessions: SessionSummary[];
  workers: ActiveWorkerDetail[];
  quota: {
    updatedAt: number | null;
    fiveHour: QuotaWindow;
    sevenDay: QuotaWindow;
    sourceNote: string;
  };
}

function formatClaudeModelLabel(modelId: string): string {
  const lower = (modelId || '').toLowerCase();
  if (lower.includes('opus-5-5') || lower.includes('opus')) return 'Claude Opus 5.5';
  if (lower.includes('sonnet-5-5') || lower.includes('sonnet')) return 'Claude Sonnet 5.5';
  if (lower.includes('haiku-5-5') || lower.includes('haiku')) return 'Claude Haiku 5.5';
  return modelId || 'Claude Code';
}

function isPidAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function cwdToClaudeSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9_-]/g, '-');
}

export function pollClaudeTelemetry(claudeDataDir: string | null, projectRoots: string[], scope?: ClaudeScope | null): ClaudeWatchResult {
  const emptyQuota: ClaudeWatchResult['quota'] = {
    updatedAt: null,
    fiveHour: { label: '5-Hour Session', usedPercent: 0, resetsAtIso: null, available: false },
    sevenDay: { label: '7-Day Rolling', usedPercent: 0, resetsAtIso: null, available: false },
    sourceNote: 'Waiting for ~/.claude/state/plan-limits.json'
  };

  if (!claudeDataDir || !fs.existsSync(claudeDataDir)) {
    return { sessions: [], workers: [], quota: scope?.quota ?? emptyQuota };
  }

  // 1. Read zero-API-cost quota from ~/.claude/state/plan-limits.json
  const planLimitsPath = path.join(claudeDataDir, 'state', 'plan-limits.json');
  let quota = scope?.quota ?? emptyQuota;
  if (!scope && fs.existsSync(planLimitsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(planLimitsPath, 'utf8'));
      const fh = parsed?.five_hour;
      const sd = parsed?.seven_day;
      quota = {
        // When the reading was taken: the status line's own stamp, else the file's write time.
        updatedAt: typeof parsed?.at === 'number' ? parsed.at : fs.statSync(planLimitsPath).mtimeMs,
        fiveHour: {
          label: '5-Hour Window',
          usedPercent: Number(fh?.used_percentage ?? 0),
          resetsAtIso: fh?.resets_at ? new Date(Number(fh.resets_at) * 1000).toISOString() : null,
          available: Boolean(fh)
        },
        sevenDay: {
          label: '7-Day Window',
          usedPercent: Number(sd?.used_percentage ?? 0),
          resetsAtIso: sd?.resets_at ? new Date(Number(sd.resets_at) * 1000).toISOString() : null,
          available: Boolean(sd)
        },
        sourceNote: 'From ~/.claude/state/plan-limits.json, written by your Claude Code status line'
      };
    } catch {}
  }

  // 2. Live PID sessions in ~/.claude/sessions/*.json
  const liveSessionMap = new Map<
    string,
    { pid: number; status: 'working' | 'waiting' | 'idle'; name: string; cwd: string; waitingFor?: string }
  >();
  const sessionsDir = path.join(claudeDataDir, 'sessions');
  if (fs.existsSync(sessionsDir)) {
    try {
      for (const file of fs.readdirSync(sessionsDir)) {
        if (!file.endsWith('.json')) continue;
        const raw = JSON.parse(fs.readFileSync(path.join(sessionsDir, file), 'utf8'));
        if (raw?.sessionId && isPidAlive(Number(raw.pid))) {
          const derivedStatus: 'working' | 'waiting' | 'idle' =
            raw.status === 'busy'
              ? 'working'
              : raw.status === 'waiting' || raw.waitingFor
                ? 'waiting'
                : 'idle';
          liveSessionMap.set(raw.sessionId, {
            pid: Number(raw.pid),
            status: derivedStatus,
            name: raw.name || '',
            cwd: raw.cwd || '',
            waitingFor: typeof raw.waitingFor === 'string' ? raw.waitingFor : undefined
          });
        }
      }
    } catch {}
  }

  if (projectRoots.length === 0) {
    return { sessions: [], workers: [], quota };
  }

  // 3. Locate matching project folder under ~/.claude/projects/
  const projectsRoot = path.join(claudeDataDir, 'projects');
  if (!fs.existsSync(projectsRoot)) {
    return { sessions: [], workers: [], quota };
  }

  // Claude names transcript folders after the cwd (slug). Match the project folder and the work
  // folder, plus sub-folders of either (slug prefix); the cwd check below drops false positives.
  const slugs = projectRoots.map((r) => cwdToClaudeSlug(r).toLowerCase());
  const basenames = projectRoots.map((r) => path.basename(r).toLowerCase()).filter(Boolean);
  const candidateDirs: string[] = [];
  try {
    for (const d of fs.readdirSync(projectsRoot, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const name = d.name.toLowerCase();
      if (
        slugs.some((slug) => name === slug || name.startsWith(slug + '-')) ||
        basenames.some((b) => name.endsWith(b))
      ) {
        candidateDirs.push(path.join(projectsRoot, d.name));
      }
    }
  } catch {}

  const sessions: SessionSummary[] = [];
  const workers: ActiveWorkerDetail[] = [];

  for (const projDir of candidateDirs) {
    let files: string[] = [];
    try {
      files = fs.readdirSync(projDir).filter(f => f.endsWith('.jsonl'));
    } catch {
      continue;
    }

    for (const file of files) {
      const sessionId = file.replace(/\.jsonl$/, '');
      const chat = scope?.chats.get(sessionId.toLowerCase());
      if (scope && !chat) continue;
      const fullPath = path.join(projDir, file);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }

      const lines = readRecentCompleteJsonlLines(fullPath);
      if (lines.length === 0) continue;

      const recordCwd: string = lines.find(l => typeof l.cwd === 'string')?.cwd || liveSessionMap.get(sessionId)?.cwd || '';
      if (!pathsMatchAnyRoot(recordCwd, projectRoots)) continue;

      let modelId = 'claude-opus-5-5';
      let effort = 'high';
      let aiTitle = '';
      let firstUserPrompt = '';
      let thinkingText = '';
      let currentTool = 'Ready';
      let lastRequestStartMs = 0;
      let lastReplyEndMs = 0;
      let lastReplyOutTokens = 0;

      // Deduplicate token sums by message.id as verified in telemetry spec
      const seenMsgIds = new Set<string>();
      let totalIn = 0;
      let totalOut = 0;
      let totalThinking = 0;
      let totalCached = 0;
      const completedToolUseIds = new Set<string>();

      for (const rec of lines) {
        if (rec.type === 'ai-title' && rec.aiTitle) {
          aiTitle = rec.aiTitle;
        } else if (rec.type === 'user' && !firstUserPrompt && rec.message?.content) {
          const c = rec.message.content;
          if (typeof c === 'string' && c.trim() && !c.trim().startsWith('<')) {
            firstUserPrompt = c.trim().replace(/\s+/g, ' ').slice(0, 64);
          } else if (Array.isArray(c)) {
            const tb = c.find((b: any) => b?.type === 'text' && typeof b.text === 'string' && b.text.trim() && !b.text.trim().startsWith('<'));
            if (tb) firstUserPrompt = tb.text.trim().replace(/\s+/g, ' ').slice(0, 64);
          }
        } else if (rec.type === 'api-request') {
          lastRequestStartMs = Date.parse(rec.timestamp) || lastRequestStartMs;
          if (rec.params?.model) modelId = rec.params.model;
          if (rec.params?.output_config?.effort) effort = rec.params.output_config.effort;
        } else if (rec.type === 'attachment' && rec.attachment?.type === 'model') {
          if (rec.attachment.identity?.modelId) modelId = rec.attachment.identity.modelId;
        } else if (rec.type === 'user' && Array.isArray(rec.message?.content)) {
          for (const block of rec.message.content) {
            if (block?.type === 'tool_result' && block.tool_use_id) {
              completedToolUseIds.add(block.tool_use_id);
            }
          }
          if (rec.toolUseResult?.status === 'completed' && rec.toolUseResult?.toolUseId) {
            completedToolUseIds.add(rec.toolUseResult.toolUseId);
          }
        } else if (rec.type === 'assistant' && rec.message) {
          if (rec.message.model) modelId = rec.message.model;
          if (rec.effort) effort = rec.effort;

          const ts = Date.parse(rec.timestamp) || 0;
          if (ts > lastReplyEndMs) lastReplyEndMs = ts;

          if (Array.isArray(rec.message.content)) {
            for (const block of rec.message.content) {
              if (block?.type === 'thinking' && block.thinking) {
                thinkingText = block.thinking;
              } else if (block?.type === 'tool_use' && block.name) {
                const target = block.input?.file_path || block.input?.path || block.input?.command || '';
                currentTool = `${block.name}${target ? ' ' + String(target).slice(0, 64) : ''}`;
              }
            }
          }

          const msgId = rec.message.id;
          const usage = rec.message.usage;
          if (msgId && usage && !seenMsgIds.has(msgId)) {
            seenMsgIds.add(msgId);
            totalIn += Number(usage.input_tokens || 0);
            totalOut += Number(usage.output_tokens || 0);
            totalCached += Number(usage.cache_read_input_tokens || 0);
            totalThinking += Number(usage.output_tokens_details?.thinking_tokens || 0);
            lastReplyOutTokens = Number(usage.output_tokens || 0);
          }
        }
      }

      let tokPerSec = 0;
      if (lastReplyOutTokens > 0 && lastReplyEndMs > lastRequestStartMs && lastRequestStartMs > 0) {
        const durSec = Math.max(0.25, (lastReplyEndMs - lastRequestStartMs) / 1000);
        tokPerSec = Number((lastReplyOutTokens / durSec).toFixed(1));
      }

      const liveInfo = liveSessionMap.get(sessionId);
      const status: 'working' | 'waiting' | 'idle' = liveInfo ? liveInfo.status : 'idle';
      const title = (chat?.title || liveInfo?.name || aiTitle || firstUserPrompt || 'Claude Chat').trim();
      const modelLabel = formatClaudeModelLabel(modelId);
      const displayActivity =
        status === 'waiting' && liveInfo?.waitingFor
          ? `Needs input: ${liveInfo.waitingFor}`
          : currentTool;

      sessions.push({
        id: sessionId,
        vendor: 'claude',
        title,
        rawTitle: chat?.title || liveInfo?.name || aiTitle || '',
        cwd: recordCwd,
        model: modelLabel,
        status,
        updatedAt: stat.mtimeMs,
        tokPerSec: status === 'working' ? tokPerSec : 0,
        speedKind: tokPerSec > 0 ? 'exact' : 'idle',
        lastActivity: displayActivity,
        workerRole: 'foreground',
        transcriptPath: fullPath
      });

      if (liveInfo || Date.now() - stat.mtimeMs < 15 * 60 * 1000) {
        const context = mindContext(lines, 'claude');
        workers.push({
          id: sessionId,
          vendor: 'claude',
          name: title,
          cwd: recordCwd,
          modelId,
          modelLabel,
          effort,
          role: 'foreground',
          status,
          tokPerSec: status === 'working' ? tokPerSec : 0,
          speedKind: tokPerSec > 0 ? 'exact' : 'idle',
          tpm: status === 'working' ? Math.round(tokPerSec * 60) : 0,
          ttftMs: null,
          inputTokens: totalIn,
          outputTokens: totalOut,
          thinkingTokens: totalThinking,
          cachedTokens: totalCached,
          contextUsed: context?.used ?? null,
          contextMax: context?.window ?? null,
          thinkingText: thinkingText || 'Waiting for next completed API reply block (Claude interactive JSONL flushes summarized thinking per reply)...',
          thinkingSource: thinkingText ? 'summarized' : 'none',
          currentToolOrFile: currentTool,
          updatedAt: stat.mtimeMs
        });
      }

      // 4. Inspect subagents/<sessionId>/subagents/agent-*.meta.json
      const subDir = path.join(projDir, sessionId, 'subagents');
      if (fs.existsSync(subDir)) {
        try {
          for (const sf of fs.readdirSync(subDir)) {
            if (!sf.endsWith('.meta.json')) continue;
            const meta = JSON.parse(fs.readFileSync(path.join(subDir, sf), 'utf8'));
            const isFinished = meta.finished === true || (meta.toolUseId && completedToolUseIds.has(meta.toolUseId));
            if (!isFinished) {
              const subModelId = meta.model || modelId;
              const subModelLabel = formatClaudeModelLabel(subModelId);
              workers.push({
                id: `${sessionId}-${sf}`,
                vendor: 'claude',
                name: meta.name || meta.description || `Subagent (${meta.agentType || 'worker'})`,
                cwd: recordCwd,
                modelId: subModelId,
                modelLabel: subModelLabel,
                effort,
                role: 'subagent',
                status: 'working',
                tokPerSec,
                speedKind: tokPerSec > 0 ? 'exact' : 'idle',
                tpm: Math.round(tokPerSec * 60),
                ttftMs: null,
                inputTokens: 0,
                outputTokens: 0,
                thinkingTokens: 0,
                cachedTokens: 0,
                contextUsed: null,
                contextMax: null,
                thinkingText: meta.description || 'Active Claude subagent running sidechain task...',
                thinkingSource: 'summarized',
                currentToolOrFile: `Subagent: ${meta.agentType || 'task'}`,
                updatedAt: Date.now()
              });
            }
          }
        } catch {}
      }
    }
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  return { sessions, workers, quota };
}
