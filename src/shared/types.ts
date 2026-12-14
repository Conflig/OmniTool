export type VendorId = 'claude' | 'codex' | 'antigravity';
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
  workspaceBoardPath: string;
  workspaceBoardHtml: string;
  projectSkills: ProjectSkillsStatus;
  extraFiles: Array<{ name: string; relativePath: string; updatedAt: number }>;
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
