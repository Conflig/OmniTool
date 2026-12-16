import type {
  ActiveWorkerDetail,
  HubConfig,
  ModelTallyChip,
  SessionSummary,
  TelemetrySnapshot
} from '../../shared/types';
import { pollClaudeTelemetry } from './claudeWatcher';
import { pollCodexTelemetry } from './codexWatcher';
import { pollAntigravityTelemetry, refreshAntigravityQuotaAsync } from './antigravityWatcher';
import { settleQuotas } from './quotaWindows';
import {
  CLAUDE_ACTIVE_WITHIN_MS,
  getClaudeProbeReading,
  maybeProbeClaudeUsage,
  pickNewerClaudeQuota,
  probeClaudeUsage
} from './claudeUsageProbe';
import { getCodexProbeReading, maybeProbeCodexUsage, pickNewerCodexQuota, probeCodexUsage } from './codexUsageProbe';
import { createHash } from 'node:crypto';
import { readClaudeScope } from '../claudeDesktopSessions';
import { getProjectChatRoots } from '../projectPaths';

export class TelemetryEngine {
  private sparklineHistory: number[] = Array(28).fill(0);
  private tickerIdx = 0;
  /** The latest snapshot, for the Mind view (it reads transcripts only while it is open). */
  public lastSnapshot: TelemetrySnapshot | null = null;

  /**
   * Asks all three for fresh figures and resolves once they have answered: Antigravity (`agy usage`),
   * Claude (one tiny CLI message) and Codex (its own app-server, no message).
   */
  public async forceQuotaRefresh(config: HubConfig): Promise<void> {
    await Promise.all([
      refreshAntigravityQuotaAsync(config.agents.antigravity.binaryPath, true),
      readClaudeScope() ? Promise.resolve() : probeClaudeUsage(config.agents.claude.binaryPath, true),
      probeCodexUsage(config.agents.codex.binaryPath, true)
    ]);
  }

  public collectSnapshot(config: HubConfig): TelemetrySnapshot {
    const activeProject = config.projects.find(p => p.id === config.activeProjectId) || config.projects[0] || null;
    const activePath = activeProject?.rootPath || null;
    // Chats belong to the project when their cwd is inside the project folder OR the work folder.
    const projectRoots = getProjectChatRoots(activeProject);

    const scope = readClaudeScope();
    const claudeRes = pollClaudeTelemetry(config.agents.claude.dataDir, projectRoots, scope);
    const codexRes = pollCodexTelemetry(config.agents.codex.dataDir, projectRoots);
    const agyRes = pollAntigravityTelemetry(
      config.agents.antigravity.dataDir,
      config.agents.antigravity.binaryPath,
      projectRoots
    );

    const hiddenSet = new Set(config.hiddenSessionIds || []);
    const customTitles = config.sessionTitles || {};

    let sessions: SessionSummary[] = [
      ...claudeRes.sessions,
      ...codexRes.sessions,
      ...agyRes.sessions
    ]
      .filter((s) => !hiddenSet.has(`${s.vendor}:${s.id}`))
      .map((s) => {
        const custom = customTitles[`${s.vendor}:${s.id}`];
        return custom ? { ...s, title: custom } : s;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);

    let workers: ActiveWorkerDetail[] = [
      ...claudeRes.workers,
      ...codexRes.workers,
      ...agyRes.workers
    ]
      .filter((w) => !hiddenSet.has(`${w.vendor}:${w.id}`))
      .map((w) => {
        const custom = customTitles[`${w.vendor}:${w.id}`];
        return custom ? { ...w, name: custom } : w;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);

    let isDemoData = false;
    if (config.demoTelemetry && workers.length === 0) {
      isDemoData = true;
      const demo = this.buildDemoTelemetry(activePath || '~/projects/demo-workspace');
      sessions = demo.sessions;
      workers = demo.workers;
    }

    // Build exact "What Model Is Doing What" tally (e.g. 3x Claude Opus 5.5 + 1x Sonnet)
    const tallyMap = new Map<string, ModelTallyChip>();
    for (const w of workers) {
      const key = `${w.vendor}::${w.modelLabel}`;
      const existing = tallyMap.get(key) || {
        vendor: w.vendor,
        modelLabel: w.modelLabel,
        totalCount: 0,
        workingCount: 0
      };
      existing.totalCount += 1;
      if (w.status === 'working') existing.workingCount += 1;
      tallyMap.set(key, existing);
    }

    const totalTokPerSec = Number(
      workers
        .filter(w => w.status === 'working')
        .reduce((acc, w) => acc + w.tokPerSec, 0)
        .toFixed(1)
    );
    const totalTpm = Math.round(totalTokPerSec * 60);

    this.sparklineHistory.push(totalTokPerSec);
    if (this.sparklineHistory.length > 36) this.sparklineHistory.shift();

    const activeWorkers = workers.filter(w => w.status === 'working');
    let tickerLine = 'All project agents idle • Click + Claude, + Codex, or + Antigravity to start a session in this folder.';
    if (activeWorkers.length > 0) {
      const pick = activeWorkers[this.tickerIdx % activeWorkers.length];
      this.tickerIdx += 1;
      tickerLine = `[${pick.modelLabel} • ${pick.role}] ${pick.currentToolOrFile} — ${pick.thinkingText.slice(0, 115)}`;
    }

    // Never mix CLI quota with a Desktop profile.
    if (!isDemoData) {
      const now = Date.now();
      const claudeActive = claudeRes.workers.some(
        (w) => w.status === 'working' || now - w.updatedAt < CLAUDE_ACTIVE_WITHIN_MS
      );
      if (!scope) maybeProbeClaudeUsage(config.agents.claude.binaryPath, claudeRes.quota.updatedAt, claudeActive);
      // Codex only writes its figures when a turn ends; asking its CLI is free, so do it every 5 minutes.
      maybeProbeCodexUsage(config.agents.codex.binaryPath, codexRes.quota.updatedAt);
    }

    const quotas = isDemoData
      ? this.buildDemoQuotas()
      : settleQuotas({
          claude: scope?.quota ?? pickNewerClaudeQuota(claudeRes.quota, getClaudeProbeReading()),
          codex: pickNewerCodexQuota(codexRes.quota, getCodexProbeReading()),
          antigravity: agyRes.quota
        });

    this.lastSnapshot = {
      profileKey: scope ? createHash('sha256').update(scope.key).digest('hex').slice(0, 16) : undefined,
      timestamp: Date.now(),
      activeProjectPath: activePath,
      activeProjectRoots: projectRoots,
      isDemoData,
      totalTokPerSec,
      totalTpm,
      sparklineHistory: [...this.sparklineHistory],
      modelTallies: Array.from(tallyMap.values()),
      tickerLine,
      sessions,
      workers,
      quotas
    };
    return this.lastSnapshot;
  }

  private buildDemoTelemetry(projectPath: string): { sessions: SessionSummary[]; workers: ActiveWorkerDetail[] } {
    const jitter = () => Number(((Math.random() - 0.5) * 9).toFixed(1));
    const workers: ActiveWorkerDetail[] = [
      {
        id: 'demo-opus-1',
        vendor: 'claude',
        name: 'Gateway architecture & subagent coordinator',
        cwd: projectPath,
        modelId: 'claude-opus-5-5',
        modelLabel: 'Claude Opus 5.5',
        effort: 'xhigh',
        role: 'foreground',
        status: 'working',
        tokPerSec: Math.max(18, Number((64.2 + jitter()).toFixed(1))),
        speedKind: 'exact',
        tpm: 3850,
        ttftMs: 820,
        inputTokens: 41200,
        outputTokens: 6410,
        thinkingTokens: 3180,
        cachedTokens: 118400,
        contextUsed: 159600,
        contextMax: 200000,
        thinkingText: 'Verifying atomic state transitions across concurrent worker queues before dispatching schema patch...',
        thinkingSource: 'summarized',
        currentToolOrFile: 'Edit src/core/orchestrator.ts',
        updatedAt: Date.now()
      },
      {
        id: 'demo-opus-2',
        vendor: 'claude',
        name: 'Subagent: Auth token rotation audit',
        cwd: projectPath,
        modelId: 'claude-opus-5-5',
        modelLabel: 'Claude Opus 5.5',
        effort: 'high',
        role: 'subagent',
        status: 'working',
        tokPerSec: Math.max(15, Number((58.5 + jitter()).toFixed(1))),
        speedKind: 'exact',
        tpm: 3510,
        ttftMs: 760,
        inputTokens: 22900,
        outputTokens: 3120,
        thinkingTokens: 1640,
        cachedTokens: 64000,
        contextUsed: 86900,
        contextMax: 200000,
        thinkingText: 'Checking replay-window mutex boundaries when two refresh requests arrive within 5ms...',
        thinkingSource: 'summarized',
        currentToolOrFile: 'Read src/auth/sessionMutex.ts',
        updatedAt: Date.now() - 2000
      },
      {
        id: 'demo-opus-3',
        vendor: 'claude',
        name: 'Subagent: Workspace Board diagram writer',
        cwd: projectPath,
        modelId: 'claude-opus-5-5',
        modelLabel: 'Claude Opus 5.5',
        effort: 'high',
        role: 'subagent',
        status: 'working',
        tokPerSec: Math.max(15, Number((61.0 + jitter()).toFixed(1))),
        speedKind: 'exact',
        tpm: 3660,
        ttftMs: 790,
        inputTokens: 18400,
        outputTokens: 2840,
        thinkingTokens: 1120,
        cachedTokens: 48000,
        contextUsed: 66400,
        contextMax: 200000,
        thinkingText: 'Updating docs/Workspace Board.html module cards with new architecture dependency edges...',
        thinkingSource: 'summarized',
        currentToolOrFile: 'Write docs/Workspace Board.html',
        updatedAt: Date.now() - 4000
      },
      {
        id: 'demo-sonnet-1',
        vendor: 'claude',
        name: 'Subagent: Continuous Vitest runner',
        cwd: projectPath,
        modelId: 'claude-sonnet-5-5',
        modelLabel: 'Claude Sonnet 5.5',
        effort: 'medium',
        role: 'subagent',
        status: 'working',
        tokPerSec: Math.max(40, Number((114.6 + jitter()).toFixed(1))),
        speedKind: 'exact',
        tpm: 6876,
        ttftMs: 410,
        inputTokens: 14300,
        outputTokens: 1950,
        thinkingTokens: 420,
        cachedTokens: 39200,
        contextUsed: 53500,
        contextMax: 200000,
        thinkingText: 'Running targeted integration assertions on modified auth and SQLite telemetry adapters...',
        thinkingSource: 'summarized',
        currentToolOrFile: 'Bash npm test',
        updatedAt: Date.now() - 5000
      },
      {
        id: 'demo-codex-1',
        vendor: 'codex',
        name: 'SQLite WAL index & rollout parser',
        cwd: projectPath,
        modelId: 'gpt-5.4-codex',
        modelLabel: 'gpt-5.4-codex',
        effort: 'xhigh',
        role: 'foreground',
        status: 'working',
        tokPerSec: Math.max(25, Number((78.4 + jitter()).toFixed(1))),
        speedKind: 'rolling',
        tpm: 4704,
        ttftMs: null,
        inputTokens: 29400,
        outputTokens: 4210,
        thinkingTokens: 2100,
        cachedTokens: 19800,
        contextUsed: 29400,
        contextMax: 258400,
        thinkingText: 'Encrypted Codex reasoning — live SQLite item feed: Edit: src/db/migrations/004_index.sql',
        thinkingSource: 'encrypted-fallback',
        currentToolOrFile: 'Edit: src/db/migrations/004_index.sql',
        updatedAt: Date.now() - 7000
      },
      {
        id: 'demo-agy-1',
        vendor: 'antigravity',
        name: 'UI layout & Protobuf duration benchmarks',
        cwd: projectPath,
        modelId: 'gemini-4-neon-high',
        modelLabel: 'Gemini 4 Neon (High)',
        effort: 'high',
        role: 'foreground',
        status: 'working',
        tokPerSec: Math.max(35, Number((96.8 + jitter()).toFixed(1))),
        speedKind: 'exact',
        tpm: 5808,
        ttftMs: 530,
        inputTokens: 31200,
        outputTokens: 5190,
        thinkingTokens: 1890,
        cachedTokens: 142000,
        contextUsed: 173200,
        contextMax: 512000,
        thinkingText: 'Plaintext planner trace: Cross-checking f1.f11 TTFT and f1.f12 streaming duration against transcript step counts...',
        thinkingSource: 'plaintext',
        currentToolOrFile: 'read_file src/telemetry/protobufLite.ts',
        updatedAt: Date.now() - 9000
      }
    ];

    const sessions: SessionSummary[] = workers
      .filter(w => w.role === 'foreground')
      .map(w => ({
        id: w.id,
        vendor: w.vendor,
        title: w.name,
        cwd: w.cwd,
        model: w.modelLabel,
        status: w.status,
        updatedAt: w.updatedAt,
        tokPerSec: w.tokPerSec,
        speedKind: w.speedKind,
        lastActivity: w.currentToolOrFile,
        workerRole: w.role
      }));

    return { sessions, workers };
  }

  private buildDemoQuotas() {
    const in3h = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
    const in5d = new Date(Date.now() + 5 * 86400 * 1000).toISOString();
    return {
      claude: {
        updatedAt: Date.now(),
        fiveHour: { label: '5-Hour Window', usedPercent: 28, resetsAtIso: in3h, available: true },
        sevenDay: { label: '7-Day Window', usedPercent: 41, resetsAtIso: in5d, available: true },
        sourceNote: 'Demo preview (turn off Demo Telemetry for real plan-limits.json)'
      },
      codex: {
        updatedAt: Date.now(),
        planType: 'plus',
        fiveHour: { label: 'Primary (300m)', usedPercent: 15, resetsAtIso: in3h, available: true },
        weekly: { label: 'Weekly (10080m)', usedPercent: 34, resetsAtIso: in5d, available: true },
        sourceNote: 'Demo preview (turn off Demo Telemetry for real rollout-*.jsonl)'
      },
      antigravity: {
        updatedAt: Date.now(),
        geminiFiveHour: { label: 'Gemini 5h Limit', usedPercent: 4.9, resetsAtIso: in3h, available: true },
        geminiWeekly: { label: 'Gemini Weekly', usedPercent: 29.5, resetsAtIso: in5d, available: true },
        externalFiveHour: { label: 'Claude/GPT 5h', usedPercent: 0, resetsAtIso: in3h, available: true },
        externalWeekly: { label: 'Claude/GPT Weekly', usedPercent: 50, resetsAtIso: in5d, available: true },
        sourceNote: 'Demo preview (turn off Demo Telemetry for real agy usage --json)'
      }
    };
  }
}
