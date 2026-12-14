// Finds chats that stopped because the plan's usage limit ran out, from the chat's own transcript.
// Strictly read-only and Electron-free (testable with plain Node on real transcripts).
//
// Only structured fields are trusted, never message text: transcripts also hold tool
// descriptions, docs and replies that merely talk about limits ("usage_limit", "rate limit").
// Shapes verified on real transcripts (2026-12-14, see docs/TELEMETRY_SPEC.md section 5):
//   Claude Code: an assistant record with `isApiErrorMessage: true`, `error: "rate_limit"`,
//     `apiError: "usage_limit_reached"` and `apiErrorParams.rate_limit_info.{rateLimitType, resetsAt}`
//     (rateLimitType five_hour | seven_day | seven_day_overage_included; resetsAt in epoch seconds).
//     A normal turn end is a real (not "<synthetic>") assistant record with stop_reason "end_turn".
//   Codex: an `event_msg` `task_complete` whose `error.codex_error_info` is "usage_limit_exceeded".
//     Which window ran out and when it resets come from the last `token_count.rate_limits` with
//     windows (limit_id "codex"; the "premium" one after it has null windows): the fuller window,
//     whose resets_at matches the "try again at" time in the message.
//     A normal turn end is a `task_complete` without `error`.
//   Antigravity: no record marks a main chat stopping on a limit (a helper's limit is only quoted
//     as text in its parent's transcript), so Antigravity is not detected here.
import type { VendorId } from '../../shared/types';

type Rec = Record<string, any>;

export type LimitReason = 'five_hour' | 'weekly' | 'unknown';

export interface LimitStopInfo {
  /** When the limit error was written (ms). */
  at: number;
  reason: LimitReason;
  /** When the plan window resets (ms), when recorded. */
  resetsAt: number | null;
}

export interface TranscriptLimitState {
  /** The latest limit stop in the transcript, if any. */
  stop: LimitStopInfo | null;
  /** The latest normal turn end (ms), if any. */
  lastCompletionAt: number | null;
  /** The latest sign of new work (a real reply, or a Codex turn start), if any. */
  lastActivityAt: number | null;
}

const ms = (iso: unknown): number => {
  const t = Date.parse(String(iso || ''));
  return Number.isFinite(t) ? t : 0;
};

export function claudeReason(type: unknown): LimitReason {
  const t = String(type || '');
  if (t === 'five_hour') return 'five_hour';
  if (t.startsWith('seven_day')) return 'weekly';
  return 'unknown';
}

/** Is this Claude record the CLI's usage-limit error? */
export function isClaudeLimitRecord(r: Rec): boolean {
  return r?.type === 'assistant' && r.isApiErrorMessage === true && r.error === 'rate_limit';
}

/** Is this Codex record a turn that ended on the usage limit? */
export function isCodexLimitRecord(r: Rec): boolean {
  const p = r?.payload;
  return r?.type === 'event_msg' && p?.type === 'task_complete' && /^usage_limit/.test(String(p?.error?.codex_error_info || ''));
}

function codexWindowReason(rl: Rec | null): { reason: LimitReason; resetsAt: number | null } {
  if (!rl) return { reason: 'unknown', resetsAt: null };
  const wins = [rl.primary, rl.secondary].filter((w) => w && typeof w.used_percent === 'number');
  if (!wins.length) return { reason: 'unknown', resetsAt: null };
  // The fuller window is the one that ran out; on a tie the later reset binds.
  wins.sort((a, b) => b.used_percent - a.used_percent || (b.resets_at || 0) - (a.resets_at || 0));
  const w = wins[0];
  const minutes = Number(w.window_minutes) || 0;
  const reason: LimitReason = minutes > 0 && minutes <= 24 * 60 ? 'five_hour' : minutes >= 6 * 24 * 60 ? 'weekly' : 'unknown';
  return { reason, resetsAt: Number(w.resets_at) > 0 ? Number(w.resets_at) * 1000 : null };
}

/** The limit state of one transcript's records (oldest first). Helper/side-chain records are ignored. */
export function transcriptLimitState(records: Rec[], vendor: VendorId): TranscriptLimitState {
  let stop: LimitStopInfo | null = null;
  let lastCompletionAt: number | null = null;
  let lastActivityAt: number | null = null;
  if (vendor === 'claude') {
    for (const r of records) {
      if (!r || r.isSidechain || r.type !== 'assistant') continue;
      const at = ms(r.timestamp);
      if (isClaudeLimitRecord(r)) {
        const info = r.apiErrorParams?.rate_limit_info || r.quotaLimits || {};
        const resets = Number(info.resetsAt);
        stop = { at, reason: claudeReason(info.rateLimitType), resetsAt: resets > 0 ? resets * 1000 : null };
        continue;
      }
      if (r.isApiErrorMessage || String(r.message?.model || '').startsWith('<')) continue;
      lastActivityAt = Math.max(lastActivityAt || 0, at);
      if (r.message?.stop_reason === 'end_turn') lastCompletionAt = Math.max(lastCompletionAt || 0, at);
    }
  } else if (vendor === 'codex') {
    let rateLimits: Rec | null = null;
    for (const r of records) {
      const p = r?.payload;
      if (r?.type !== 'event_msg' || !p) continue;
      const at = ms(r.timestamp);
      if (p.type === 'token_count' && p.rate_limits && (p.rate_limits.primary || p.rate_limits.secondary)) rateLimits = p.rate_limits;
      if (p.type === 'task_started') lastActivityAt = Math.max(lastActivityAt || 0, at);
      if (p.type !== 'task_complete') continue;
      if (isCodexLimitRecord(r)) stop = { at, ...codexWindowReason(rateLimits) };
      else if (!p.error) lastCompletionAt = Math.max(lastCompletionAt || 0, at);
    }
  }
  return { stop, lastCompletionAt, lastActivityAt };
}

/** The chat is stopped on its limit now: the limit error came after any later work. */
export function isStoppedNow(state: TranscriptLimitState): boolean {
  if (!state.stop) return false;
  return !(state.lastActivityAt && state.lastActivityAt > state.stop.at) && !(state.lastCompletionAt && state.lastCompletionAt > state.stop.at);
}

/** The chat finished a turn normally after the given stop time (its note can go). */
export function completedSince(state: TranscriptLimitState, stoppedAt: number): boolean {
  return !!state.lastCompletionAt && state.lastCompletionAt > stoppedAt && !(state.stop && state.stop.at > state.lastCompletionAt);
}

export function reasonLabel(reason: LimitReason): string {
  return reason === 'five_hour' ? '5-hour limit' : reason === 'weekly' ? 'weekly limit' : 'usage limit';
}
