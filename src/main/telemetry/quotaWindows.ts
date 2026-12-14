// Usage readings can be old: Claude's plan-limits.json and Codex's rollout snapshot only change
// when a chat sends a message. A window whose reset time has passed since the reading is empty
// again, so it is shown as 0% (marked resetPassed) instead of the old figure. Electron-free.
import type { QuotaWindow, VendorQuotaState } from '../../shared/types';

export function settleWindow(w: QuotaWindow, now = Date.now()): QuotaWindow {
  if (!w || !w.available || !w.resetsAtIso) return w;
  const reset = Date.parse(w.resetsAtIso);
  if (!Number.isFinite(reset) || reset > now) return w;
  return { ...w, usedPercent: 0, resetPassed: true };
}

export function settleQuotas(q: VendorQuotaState, now = Date.now()): VendorQuotaState {
  return {
    claude: { ...q.claude, fiveHour: settleWindow(q.claude.fiveHour, now), sevenDay: settleWindow(q.claude.sevenDay, now) },
    codex: { ...q.codex, fiveHour: settleWindow(q.codex.fiveHour, now), weekly: settleWindow(q.codex.weekly, now) },
    antigravity: {
      ...q.antigravity,
      geminiFiveHour: settleWindow(q.antigravity.geminiFiveHour, now),
      geminiWeekly: settleWindow(q.antigravity.geminiWeekly, now),
      externalFiveHour: settleWindow(q.antigravity.externalFiveHour, now),
      externalWeekly: settleWindow(q.antigravity.externalWeekly, now)
    }
  };
}
