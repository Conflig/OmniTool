export type VendorId = 'claude' | 'codex' | 'antigravity';
export interface UpdateInfo {
  installed: boolean;
  version: string | null;
  notes: string;
  error?: string;
}

export interface IntegrationCheck {
  vendor: VendorId;
  version: string | null;
  previous: string | null;
  changed: boolean;
  state: 'Verified' | 'Updated' | 'Unverified' | 'Degraded' | 'Broken';
  issues: string[];
}
export type ThemeId = 'antigravity' | 'vista' | 'y2k-chrome' | 'dark-slate' | 'y2k-ice';
export type LaunchMode = 'deeplink' | 'embedded-rc' | 'cli';

export interface AgentConfigEntry {
  enabled: boolean;
  launchMode: LaunchMode;
  binaryPath: string | null;
  dataDir: string | null;
  protocolRegistered: boolean;
}

export interface LinkedFolder {
  label: string;
  path: string;
}

export interface ProjectItem {
  id: string;
  name: string;
  /** OmniTool project folder: docs, wiki/, .hub/handoffs, scaffolded starter files. */
  rootPath: string;
  docsDir: string;
  createdAt: string;
  /** Where chats start (cwd of Claude/Codex/Antigravity). Defaults to rootPath. May be a separate repo. */
  workDir?: string;
  /** Extra folders shown as quick "open in Explorer" buttons and allowed for wiki links. */
  linkedFolders?: LinkedFolder[];
  /** Icon shown before the project name in the picker: one emoji (or a few characters). */
  icon?: string;
}

export interface HubConfig {
  schemaVersion: 1;
  theme: ThemeId;
  /** Parent folder holding one sub-folder per OmniTool project. Empty = not chosen yet. */
  projectsRoot?: string;
  /** Shared skills folder. Empty = <projectsRoot>/Global skills. */
  globalSkillsDir: string;
  demoTelemetry: boolean;
  agents: Record<VendorId, AgentConfigEntry>;
  projects: ProjectItem[];
  activeProjectId: string | null;
  sessionTitles?: Record<string, string>;
  hiddenSessionIds?: string[];
  notificationsEnabled?: boolean;
  /** Start the installed agent desktop apps when OmniTool starts (default true). */
  launchAgentsOnStart?: boolean;
  /** Opt-in: select Antigravity's "Turbo" (run all commands without restrictions) preset on new docked chats and pass --dangerously-skip-permissions to agy CLI. */
  antigravityTurboPermissions?: boolean;
  /** Mind view display settings (remembered between runs). */
  mind?: MindSettings;
  /**
   * Usage-limit stops whose "unfinished work" note was dismissed (Done button, or the note was
   * deleted by hand): `<vendor>:<sessionId>:<stoppedAt ms>`. Such a stop never gets a note again.
   */
  dismissedUsageStops?: string[];
}

/** One note in <rootPath>/docs/unfinished (see src/main/usageNotes.ts). */
export interface UnfinishedNoteInfo {
  fileName: string;
  fullPath: string;
  title: string;
  vendor: VendorId | null;
  sessionId: string | null;
  /** ISO times from the note's front matter (null for a note an agent made without them). */
  stoppedAt: string | null;
  reason: string | null;
  resetsAt: string | null;
  /** Written by OmniTool (front matter `generator: omnitool-usage-note`): only these can be removed by OmniTool. */
  ownedByOmniTool: boolean;
  hasAgentSummary: boolean;
  updatedAt: number;
  /** omnitool-file: URL of the note's wiki page, when the wiki has it. */
  wikiUrl?: string | null;
}

/** A plan window at 90% or more while chats on that plan are working. */
export interface UsageAlert {
  /** Once-per-window key: label + reset time. */
  key: string;
  vendor: VendorId;
  window: 'five_hour' | 'weekly';
  usedPercent: number;
  workingChats: number;
  resetsAt: string | null;
  /** "Claude 5h limit at 92% — 2 chats working" */
  text: string;
}

export interface MindSettings {
  /** false = only what is active now (default); true = the full history of the session period. */
  fullMind: boolean;
  /** full = all motion, calm = slower, static = a still picture (reduced motion). */
  motion: 'full' | 'calm' | 'static';
  /** Glow strength, 10-100. */
  glow: number;
  /** Label size in px: 12, 14 or 16. */
  labels: number;
  /** auto = the map turns into a file tree / web while files are searched; tree = task tree; constellation = never. */
  shapes: 'auto' | 'tree' | 'constellation';
  /** Show the CPU / GPU / RAM dials. */
  vitals: boolean;
}

// ---- Mind view data (read-only, built from the agents' own transcripts; see docs/TELEMETRY_SPEC.md) ----

export type MindTrailGroup = 'file' | 'search' | 'shell' | 'web' | 'agent' | 'tool' | 'image' | 'mcp';
export interface MindPlanItem { text: string; status: 'pending' | 'in_progress' | 'completed'; active?: string }
export interface MindTrailEvent {
  id: string;
  kind: 'ask' | 'reply' | 'tool' | 'thought';
  at: string;
  text?: string;
  tool?: string;
  group?: MindTrailGroup;
  target?: string;
  path?: string;
  status?: 'running' | 'completed' | 'failed' | 'unknown';
  turn?: string;
  /** The agent (or helper) this step belongs to: MindAgent.key. */
  actorId?: string;
  actorName?: string;
  change?: 'read' | 'edit';
  added?: number;
  removed?: number;
  fullText?: string;
  detail?: string;
  technical?: string;
  plan?: MindPlanItem[];
  task?: { op: 'create' | 'update' | 'delete'; id?: string; text?: string; status?: MindPlanItem['status']; active?: string };
  mcp?: string;
  url?: string;
  links?: { title: string; url: string }[];
  http?: { code: number; bytes: number };
}

/** A plan usage window. usedPercent null = the provider gave no number (shown as "unknown"). */
export interface MindPlanWindow { label: string; usedPercent: number | null; resetsAt: string | null }

export interface MindAgent {
  /** `${vendor}:${sessionId}` for an agent, `${parentKey}/${helperId}` for a helper. */
  key: string;
  vendor: VendorId;
  sessionId: string;
  /** Helpers: the agent that launched them, and the step that did (exact ids only, never guessed). */
  parentKey?: string;
  parentEventId?: string;
  role: 'foreground' | 'subagent' | 'guardian';
  name: string;
  /** Title the desktop app shows, for selecting the chat when it is opened. */
  rawTitle?: string;
  model: string;
  /** Agents: working / waiting / idle. Helpers: running / completed / failed / stopped. */
  status: 'working' | 'waiting' | 'idle' | 'running' | 'completed' | 'failed' | 'stopped';
  waitingFor?: string;
  updatedAt: number;
  /** Newest recorded step (ms), 0 when none. */
  lastEventAt: number;
  step?: string;
  report?: string;
  brief?: string;
  usage?: { fresh: number; cached: number; output: number; calls: number } | null;
  /** Context fill from the latest recorded request; null = unknown. */
  context: { used: number; window: number; estimated: boolean } | null;
  /** The account plan windows this agent draws on (5-hour and weekly). */
  plan: { fiveHour: MindPlanWindow; weekly: MindPlanWindow; group?: string };
  /** True when older steps were cut from this agent's window. */
  truncated?: boolean;
}

export interface MindSnapshot {
  projectId: string | null;
  at: number;
  fullMind: boolean;
  /** Full mind: how far back the session period reaches, in hours. */
  periodHours: number;
  agents: MindAgent[];
  /** Every agent's steps, ids already unique across agents, oldest first. */
  trail: MindTrailEvent[];
  isDemoData: boolean;
}

export interface MindVitalsReading {
  at: number;
  cpu: { load: number | null; threads: number };
  ram: { used: number; total: number };
  gpu: { name: string; load: number; memUsed: number | null; memTotal: number | null; temp: number | null } | null;
}

export type GlobalSkillLinkStatus =
  | 'ok'
  | 'created'
  | 'missing'
  | 'skipped-real-folder'
  | 'conflict'
  | 'repointed'
  | 'stale-removed'
  | 'stale'
  | 'blocked'
  | 'duplicate'
  | 'error';

/** omnitool = skills shipped in the OmniTool repo (.claude/skills); global = <projectsRoot>/Global skills. */
export type SkillSourceGroup = 'omnitool' | 'global';

export interface GlobalSkillLinkItem {
  group: SkillSourceGroup;
  skill: string;
  location: 'claude' | 'agents';
  linkPath: string;
  status: GlobalSkillLinkStatus;
  detail: string;
  currentTarget?: string | null;
}

export interface GlobalSkillsReport {
  ok: boolean;
  dryRun: boolean;
  globalDir: string;
  /** OmniTool repo skills folder, or '' when OmniTool is not running from its repo. */
  omnitoolSkillsDir: string;
  skillNames: string[];
  omnitoolSkillNames: string[];
  items: GlobalSkillLinkItem[];
  /** Same-named links pointing elsewhere; relinked only by an explicit "repoint" action. */
  conflicts: number;
  /** Items that still need action (missing, stale, conflicts, real-folder clashes, errors). */
  issues: number;
  details: string[];
}

export interface DiscoveredEnvironment {
  platform: string;
  hubConfigPath: string;
  /** Parent of the OmniTool repo when it can be found, else null (ask the user). */
  projectsRootSuggested: string | null;
  /** Effective global skills folder: config value, else <projectsRoot>/Global skills, else ''. */
  globalSkillsSuggested: string;
  globalSkillsLinked: {
    claudeLinked: boolean;
    agentsLinked: boolean;
    claudeTarget?: string | null;
    agentsTarget?: string | null;
    skillCount?: number;
    issues?: number;
  };
  claude: {
    binary: string | null;
    protocolRegistered: boolean;
    dataDir: string;
    planLimitsExists: boolean;
  };
  codex: {
    binary: string | null;
    protocolRegistered: boolean;
    dataDir: string;
    stateDb: string | null;
    historyDb: string | null;
  };
  antigravity: {
    binary: string | null;
    protocolRegistered: boolean;
    dataDir: string;
    summariesDbExists: boolean;
  };
  candidateProjectPaths: string[];
  /** A Python 3 that really runs (needed by "Rebuild wiki"), or null. */
  python: string | null;
  /** Whether each agent's data folder exists (it has been used on this computer). */
  dataDirsFound: Record<VendorId, boolean>;
  /** Claude settings.json remoteControlAtStartup (read only); null = not set / unreadable. */
  claudeRemoteControl: boolean | null;
}

/** The Getting started guide packed with OmniTool (resources/guide-wiki), as omnitool-file: URLs. */
export interface GuideWikiInfo {
  indexUrl: string | null;
  pages: Record<'readme' | 'claude' | 'codex' | 'antigravity' | 'python' | 'troubleshooting', string | null>;
}

export interface SessionSummary {
  id: string;
  vendor: VendorId;
  title: string;
  rawTitle?: string;
  cwd: string;
  model: string;
  status: 'working' | 'waiting' | 'idle';
  updatedAt: number;
  tokPerSec: number;
  speedKind: 'exact' | 'rolling' | 'idle';
  lastActivity: string;
  isSubagent?: boolean;
  workerRole?: 'foreground' | 'subagent' | 'guardian';
  remoteUrl?: string;
  /** Main-process only: the transcript the Mind view reads (Claude .jsonl, Codex rollout, Antigravity transcript.jsonl). */
  transcriptPath?: string;
  /** Codex: the thread that spawned this one (thread_spawn_edges), when recorded. */
  parentId?: string;
}

export interface ActiveWorkerDetail {
  id: string;
  vendor: VendorId;
  name: string;
  cwd: string;
  modelId: string;
  modelLabel: string;
  effort: string;
  role: 'foreground' | 'subagent' | 'guardian';
  status: 'working' | 'waiting' | 'idle';
  tokPerSec: number;
  speedKind: 'exact' | 'rolling' | 'idle';
  tpm: number;
  ttftMs: number | null;
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cachedTokens: number;
  contextUsed: number | null;
  contextMax: number | null;
  thinkingText: string;
  thinkingSource: 'plaintext' | 'summarized' | 'encrypted-fallback' | 'none';
  currentToolOrFile: string;
  updatedAt: number;
}

export interface ModelTallyChip {
  vendor: VendorId;
  modelLabel: string;
  totalCount: number;
  workingCount: number;
}

export interface QuotaWindow {
  label: string;
  usedPercent: number;
  resetsAtIso: string | null;
  available: boolean;
  /** The reset time has passed since this reading: usedPercent is shown as 0 until a newer reading comes. */
  resetPassed?: boolean;
}

export interface VendorQuotaState {
  claude: {
    updatedAt: number | null;
    fiveHour: QuotaWindow;
    sevenDay: QuotaWindow;
    sourceNote: string;
  };
  codex: {
    updatedAt: number | null;
    planType: string | null;
    fiveHour: QuotaWindow;
    weekly: QuotaWindow;
    sourceNote: string;
  };
  antigravity: {
    updatedAt: number | null;
    geminiFiveHour: QuotaWindow;
    geminiWeekly: QuotaWindow;
    externalFiveHour: QuotaWindow;
    externalWeekly: QuotaWindow;
    sourceNote: string;
  };
}

export interface TelemetrySnapshot {
  profileKey?: string;
  timestamp: number;
  activeProjectPath: string | null;
  /** rootPath + workDir of the active project (chat cwd filter). */
  activeProjectRoots?: string[];
  isDemoData: boolean;
  totalTokPerSec: number;
  totalTpm: number;
  sparklineHistory: number[];
  modelTallies: ModelTallyChip[];
  tickerLine: string;
  sessions: SessionSummary[];
  workers: ActiveWorkerDetail[];
  quotas: VendorQuotaState;
  unreadSessionKeys?: string[];
  /** Plan windows at 90%+ while chats work (early warning before a usage-limit stop). */
  usageAlerts?: UsageAlert[];
}

export interface ProjectSkillsStatus {
  hasClaudeSkills: boolean;
  hasAgentsSkills: boolean;
  synced: boolean;
  needsSync: boolean;
  skillCount: number;
  summary: string;
}

export interface ProjectDocsPayload {
  projectId: string;
  rootPath: string;
  workDir: string;
  overviewPath: string;
  overviewLabel: string;
  overviewMarkdown: string;
  agentsMdPath: string;
  /** Which folder AGENTS.md came from: the project folder, the work folder, or none yet. */
  agentsMdSource: 'root' | 'workDir' | 'none';
  /** omnitool-file: URL of AGENTS.md, used as the base for its relative links and images. */
  agentsMdUrl: string;
  agentsMarkdown: string;
  /** omnitool-file: URL of <rootPath>/wiki/index.html when it exists. */
  wikiIndexUrl: string | null;
  wikiIndexPath: string | null;
  /** <rootPath>/wiki.config.json when present (input of the workspace-wiki builder). */
  wikiConfigPath: string | null;
  /** True when the OmniTool repo's workspace-wiki skill (builder script) was found. */
  wikiBuildAvailable: boolean;
  projectSkills: ProjectSkillsStatus;
  extraFiles: Array<{ name: string; relativePath: string; updatedAt: number }>;
  /** Notes in <rootPath>/docs/unfinished: chats that stopped on a usage limit (and agents' own notes). */
  unfinishedNotes: UnfinishedNoteInfo[];
}

export interface HandoffRequest {
  projectId: string;
  sourceVendor: VendorId;
  sourceSessionId: string;
  sourceTitle: string;
  sourceModel?: string;
  sourceActivity?: string;
  sourceThinking?: string;
  targetVendor: VendorId;
  extraNote?: string;
}

export interface HandoffResult {
  ok: boolean;
  handoffPath: string;
  copiedToClipboard: boolean;
  message: string;
}

export interface LaunchRequest {
  vendor: VendorId;
  projectPath: string;
  sessionId?: string;
  sessionTitle?: string;
  prompt?: string;
  reviewMode?: boolean;
  antigravityTurbo?: boolean;
}

export interface LaunchResult {
  ok: boolean;
  mode: 'deeplink' | 'desktop-dock' | 'embedded-rc' | 'cli';
  message: string;
  embeddedUrl?: string;
  dockedVendor?: VendorId;
  sessionId?: string;
}

export interface DockStatus {
  vendor: VendorId | null;
  attached: boolean;
  windowTitle: string | null;
  message: string;
}

export interface EmbedBoundsPayload {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}

/** What happened to one agent app when OmniTool started (see main/agentAutostart.ts). */
export interface AgentStartEntry {
  vendor: VendorId;
  state: 'running' | 'started' | 'not-installed' | 'disabled' | 'off' | 'skipped' | 'failed';
  detail: string;
}
export interface AgentStartReport {
  /** launchAgentsOnStart at the time OmniTool started. */
  enabled: boolean;
  done: boolean;
  entries: AgentStartEntry[];
  at: number;
}

export interface WikiArticle {
  projectId: string;
  href: string;
  file: string;
  original: string;
}

export interface WikiProposal {
  markdown: string;
  issues: string[];
}
