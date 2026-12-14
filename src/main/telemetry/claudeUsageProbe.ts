import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { QuotaWindow } from '../../shared/types';

/**
 * Asks the Claude Code CLI for the plan usage (Electron-free).
 *
 * Chats in the Claude desktop app never update ~/.claude/state/plan-limits.json, and the CLI has no
 * "usage" command. But every answer the CLI prints in stream-json mode carries a `rate_limit_event`
 * with both plan windows. So one very small Haiku message (no tools, no saved chat) gives fresh,
 * exact figures. It costs a few thousand Haiku tokens, so it runs rarely: see `maybeProbeClaudeUsage`.
 */

export interface ClaudeQuotaReading {
  updatedAt: number | null;
  fiveHour: QuotaWindow;
  sevenDay: QuotaWindow;
  sourceNote: string;
}

/** Do not ask again by ourselves sooner than this. */
export const AUTO_PROBE_EVERY_MS = 10 * 60_000;
/** The Refresh button may ask this often. */
const FORCED_PROBE_EVERY_MS = 20_000;
/** "A Claude chat is in use" means it changed this recently. */
export const CLAUDE_ACTIVE_WITHIN_MS = 10 * 60_000;

const PROBE_NOTE = 'Asked from the Claude Code CLI (one tiny Haiku message)';

function toWindow(label: string, raw: any): QuotaWindow | null {
  const util = Number(raw?.utilization);
  if (!raw || !Number.isFinite(util)) return null;
  const resets = Number(raw.resetsAt);
  return {
    label,
    usedPercent: Math.max(0, Math.min(100, Math.round(util * 100))),
    resetsAtIso: Number.isFinite(resets) && resets > 0 ? new Date(resets * 1000).toISOString() : null,
    available: true
  };
}

/** Reads the plan windows out of `claude -p --output-format stream-json` output. Null when absent. */
export function parseClaudeRateLimitOutput(stdout: string, now = Date.now()): ClaudeQuotaReading | null {
  let found: ClaudeQuotaReading | null = null;
  for (const line of String(stdout || '').split('\n')) {
    if (!line.includes('rate_limit_event')) continue;
    let rec: any;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec?.type !== 'rate_limit_event') continue;
    const windows = rec.rate_limit_info?.unifiedWindows;
    const fiveHour = toWindow('5-Hour Window', windows?.five_hour);
    const sevenDay = toWindow('7-Day Window', windows?.seven_day);
    if (!fiveHour && !sevenDay) continue;
    found = {
      updatedAt: now,
      fiveHour: fiveHour || { label: '5-Hour Window', usedPercent: 0, resetsAtIso: null, available: false },
      sevenDay: sevenDay || { label: '7-Day Window', usedPercent: 0, resetsAtIso: null, available: false },
      sourceNote: PROBE_NOTE
    };
  }
  return found;
}

/** The reading to show: the CLI answer when it is newer than the status-line file. */
export function pickNewerClaudeQuota<T extends ClaudeQuotaReading>(fromFile: T, probe: ClaudeQuotaReading | null): T | ClaudeQuotaReading {
  if (!probe || !probe.updatedAt) return fromFile;
  if (fromFile.updatedAt && fromFile.updatedAt >= probe.updatedAt) return fromFile;
  return probe;
}

/**
 * Should OmniTool ask by itself now? Only when the reading is old, we have not asked lately, and
 * either it is the first check since start or a Claude chat is in use (idle = nothing changes).
 */
export function shouldAutoProbe(opts: {
  now: number;
  readingAt: number | null;
  lastAttemptAt: number;
  claudeActive: boolean;
}): boolean {
  const { now, readingAt, lastAttemptAt, claudeActive } = opts;
  if (readingAt && now - readingAt < AUTO_PROBE_EVERY_MS) return false;
  if (lastAttemptAt === 0) return true;
  if (now - lastAttemptAt < AUTO_PROBE_EVERY_MS) return false;
  return claudeActive;
}

let lastReading: ClaudeQuotaReading | null = null;
let lastAttemptAt = 0;
let inFlight: Promise<void> | null = null;

export function getClaudeProbeReading(): ClaudeQuotaReading | null {
  return lastReading;
}

/** Runs the CLI in a folder of its own, so the call never shows up as a chat of some project. */
function probeCwd(): string {
  const dir = path.join(os.tmpdir(), 'omnitool-usage-check');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}
  return fs.existsSync(dir) ? dir : os.tmpdir();
}

/** Ask the CLI now. Resolves when it has answered (or failed); never rejects. */
export function probeClaudeUsage(claudeBinary: string | null, force = false): Promise<void> {
  if (inFlight) return inFlight;
  if (!claudeBinary || !fs.existsSync(claudeBinary)) return Promise.resolve();
  const now = Date.now();
  if (now - lastAttemptAt < (force ? FORCED_PROBE_EVERY_MS : AUTO_PROBE_EVERY_MS)) return Promise.resolve();
  lastAttemptAt = now;

  inFlight = new Promise<void>((resolve) => {
    const child = execFile(
      claudeBinary,
      [
        '-p',
        'Reply with the single word OK.',
        '--model',
        'haiku',
        '--output-format',
        'stream-json',
        '--verbose',
        '--no-session-persistence',
        '--strict-mcp-config',
        '--tools',
        '',
        '--system-prompt',
        'Reply with OK.'
      ],
      { cwd: probeCwd(), timeout: 60_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (_err, stdout) => {
        // Even a failed run (for example "limit reached") can carry the figures.
        const reading = parseClaudeRateLimitOutput(String(stdout || ''));
        if (reading) lastReading = reading;
        inFlight = null;
        resolve();
      }
    );
    try {
      child.stdin?.end();
    } catch {}
  });
  return inFlight;
}

/** Called from the telemetry poll: asks in the background when `shouldAutoProbe` says so. */
export function maybeProbeClaudeUsage(claudeBinary: string | null, fileReadingAt: number | null, claudeActive: boolean): void {
  const readingAt = Math.max(fileReadingAt || 0, lastReading?.updatedAt || 0) || null;
  if (!shouldAutoProbe({ now: Date.now(), readingAt, lastAttemptAt, claudeActive })) return;
  void probeClaudeUsage(claudeBinary, false);
}
