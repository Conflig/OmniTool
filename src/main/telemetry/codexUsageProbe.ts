import fs from 'node:fs';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import type { QuotaWindow } from '../../shared/types';

/**
 * Asks the Codex CLI for the plan usage (Electron-free). Costs no usage: no message is sent.
 *
 * Codex writes `rate_limits` into a chat log only when a turn ends, so the figures go stale between
 * turns. `codex app-server` answers the JSON-RPC request `account/rateLimits/read` with the live
 * figures. OmniTool starts its OWN short-lived app-server over stdio for this and stops it after the
 * answer; it never touches Codex Desktop's socket or pipes.
 */

export interface CodexQuotaReading {
  updatedAt: number | null;
  planType: string | null;
  fiveHour: QuotaWindow;
  weekly: QuotaWindow;
  sourceNote: string;
}

/** Do not ask again by ourselves sooner than this. */
export const CODEX_AUTO_PROBE_EVERY_MS = 5 * 60_000;
const FORCED_PROBE_EVERY_MS = 10_000;
const PROBE_TIMEOUT_MS = 25_000;

function toWindow(fallbackLabel: string, raw: any): QuotaWindow | null {
  const used = Number(raw?.usedPercent);
  if (!raw || !Number.isFinite(used)) return null;
  const mins = Number(raw.windowDurationMins);
  const resets = Number(raw.resetsAt);
  return {
    label: Number.isFinite(mins) && mins > 0 ? fallbackLabel.replace('%m', String(mins)) : fallbackLabel.replace(' (%mm)', ''),
    usedPercent: Math.max(0, Math.min(100, used)),
    resetsAtIso: Number.isFinite(resets) && resets > 0 ? new Date(resets * 1000).toISOString() : null,
    available: true
  };
}

/** Turns the `account/rateLimits/read` result into a reading. Null when it holds no figures. */
export function parseCodexRateLimitsResult(result: any, now = Date.now()): CodexQuotaReading | null {
  const rl = result?.rateLimits;
  const fiveHour = toWindow('Primary (%mm)', rl?.primary);
  const weekly = toWindow('Weekly (%mm)', rl?.secondary);
  if (!fiveHour && !weekly) return null;
  const plan = typeof rl.planType === 'string' && rl.planType ? rl.planType : null;
  return {
    updatedAt: now,
    planType: plan,
    fiveHour: fiveHour || { label: 'Primary', usedPercent: 0, resetsAtIso: null, available: false },
    weekly: weekly || { label: 'Weekly', usedPercent: 0, resetsAtIso: null, available: false },
    sourceNote: `Asked from the Codex CLI, costs no usage (${plan ? plan.toUpperCase() : 'Codex'})`
  };
}

/** The reading to show: the CLI answer when it is newer than the newest chat log. */
export function pickNewerCodexQuota<T extends CodexQuotaReading>(fromLogs: T, probe: CodexQuotaReading | null): T | CodexQuotaReading {
  if (!probe || !probe.updatedAt) return fromLogs;
  if (fromLogs.updatedAt && fromLogs.updatedAt >= probe.updatedAt) return fromLogs;
  // The CLI does not always name the plan; keep the one from the logs then.
  return probe.planType ? probe : { ...probe, planType: fromLogs.planType };
}

let lastReading: CodexQuotaReading | null = null;
let lastAttemptAt = 0;
let inFlight: Promise<void> | null = null;

export function getCodexProbeReading(): CodexQuotaReading | null {
  return lastReading;
}

/** Ask the CLI now. Resolves when it has answered (or failed); never rejects. */
export function probeCodexUsage(codexBinary: string | null, force = false): Promise<void> {
  if (inFlight) return inFlight;
  if (!codexBinary || !fs.existsSync(codexBinary)) return Promise.resolve();
  const now = Date.now();
  if (now - lastAttemptAt < (force ? FORCED_PROBE_EVERY_MS : CODEX_AUTO_PROBE_EVERY_MS)) return Promise.resolve();
  lastAttemptAt = now;

  inFlight = new Promise<void>((resolve) => {
    let done = false;
    let child: ReturnType<typeof spawn> | null = null;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        child?.stdin?.end();
      } catch {}
      try {
        // Through the shell, kill() would only stop cmd.exe; stop the whole tree so no app-server stays behind.
        if (process.platform === 'win32' && child?.pid) {
          execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
        } else {
          child?.kill();
        }
      } catch {}
      inFlight = null;
      resolve();
    };
    const timer = setTimeout(finish, PROBE_TIMEOUT_MS);

    try {
      // npm installs codex as a .cmd wrapper on Windows; those only start through the shell.
      const viaShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(codexBinary);
      child = viaShell
        ? spawn(`"${codexBinary}" app-server`, { shell: true, cwd: os.tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
        : spawn(codexBinary, ['app-server'], { cwd: os.tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      finish();
      return;
    }

    const send = (msg: unknown) => {
      try {
        child?.stdin?.write(JSON.stringify(msg) + '\n');
      } catch {}
    };

    let buf = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: any;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg?.id === 1 && msg.result) {
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read' });
        } else if (msg?.id === 1 && msg.error) {
          finish();
        } else if (msg?.id === 2) {
          const reading = parseCodexRateLimitsResult(msg.result);
          if (reading) lastReading = reading;
          finish();
        }
      }
    });
    child.on('error', finish);
    child.on('exit', finish);
    child.stdin?.on('error', () => {});

    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'omnitool', title: 'OmniTool', version: '1' } } });
  });
  return inFlight;
}

/** Called from the telemetry poll: asks in the background when the newest reading is old. */
export function maybeProbeCodexUsage(codexBinary: string | null, logReadingAt: number | null): void {
  const readingAt = Math.max(logReadingAt || 0, lastReading?.updatedAt || 0);
  if (readingAt && Date.now() - readingAt < CODEX_AUTO_PROBE_EVERY_MS) return;
  void probeCodexUsage(codexBinary, false);
}
