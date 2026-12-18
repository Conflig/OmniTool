import type {
  UpdateInfo,
  IntegrationCheck,
  DiscoveredEnvironment,
  DockStatus,
  EmbedBoundsPayload,
  GlobalSkillsReport,
  HandoffRequest,
  HandoffResult,
  GuideWikiInfo,
  AgentStartReport,
  HubConfig,
  LaunchRequest,
  LaunchResult,
  MindSnapshot,
  MindVitalsReading,
  ProjectDocsPayload,
  TelemetrySnapshot,
  WikiArticle,
  WikiProposal,
  VendorId
} from '../shared/types';

export interface ProjectAddResult {
  ok?: boolean;
  error?: string;
  config: HubConfig;
  docs: ProjectDocsPayload | null;
  telemetry: TelemetrySnapshot;
}

export interface OmniToolBridge {
  init: () => Promise<{
    config: HubConfig;
    isFirstRun: boolean;
    configPath: string;
    environment: DiscoveredEnvironment;
    telemetry: TelemetrySnapshot;
  }>;
  checkUpdate: () => Promise<UpdateInfo>;
  installUpdate: (version: string) => Promise<boolean>;
  openReleases: () => Promise<void>;
  checkHealth: (confirm?: { vendor: VendorId; version: string }) => Promise<IntegrationCheck[]>;
  discoverEnvironment: () => Promise<DiscoveredEnvironment>;
  saveConfig: (cfg: HubConfig) => Promise<{ config: HubConfig; configPath: string; telemetry: TelemetrySnapshot }>;
  pickFolder: (title?: string) => Promise<string | null>;
  pickFile: (title?: string) => Promise<string | null>;
  addProject: (payload: { name: string; rootPath: string; scaffoldDocs: boolean; workDir?: string }) => Promise<ProjectAddResult>;
  createProject: (payload: { name: string; scaffoldDocs: boolean; projectsRoot?: string }) => Promise<ProjectAddResult>;
  removeProject: (projectId: string) => Promise<{
    config: HubConfig;
    docs: ProjectDocsPayload | null;
    telemetry: TelemetrySnapshot;
  }>;
  scaffoldProjectDocs: (projectId: string) => Promise<ProjectDocsPayload | null>;
  syncProjectSkills: (projectId: string) => Promise<{ ok: boolean; message: string; docs: ProjectDocsPayload | null }>;
  handoffSession: (req: HandoffRequest) => Promise<HandoffResult>;
  readDocs: (projectId: string) => Promise<ProjectDocsPayload | null>;
  saveDocFile: (payload: {
    projectId: string;
    file: string;
    original: string;
    content: string;
  }) => Promise<ProjectDocsPayload>;
  linkGlobalSkills: (payload: {
    globalSkillsDir?: string;
    projectsRoot?: string;
    repoint?: boolean;
    dryRun?: boolean;
  }) => Promise<GlobalSkillsReport>;
  openWikiLink: (href: string) => Promise<{ ok: boolean; message: string }>;
  restoreWikiPage: (id: string, href: string) => Promise<string | null>;
  wikiArticle: (id: string, href: string) => Promise<WikiArticle>;
  previewWikiPage: (article: WikiArticle) => Promise<WikiProposal>;
  applyWikiPage: (article: WikiArticle, draft: string) => Promise<{ ok: boolean; output: string }>;
  rebuildWiki: (projectId: string) => Promise<{ ok: boolean; output: string; docs: ProjectDocsPayload | null }>;
  openWikiInBrowser: (href: string) => Promise<{ ok: boolean; message: string }>;
  /** Removes one of OmniTool's own unfinished-work notes (Done ✓) and rebuilds the wiki. */
  dismissUnfinishedNote: (payload: { projectId: string; fileName: string }) => Promise<{ ok: boolean; message: string; docs: ProjectDocsPayload | null }>;
  onWikiChanged: (cb: (ev: { projectId: string | null }) => void) => () => void;
  onStatus: (cb: (message: string) => void) => () => void;
  launchAgent: (req: LaunchRequest) => Promise<LaunchResult>;
  setEmbedBounds: (bounds: EmbedBoundsPayload) => Promise<void>;
  dockDesktopApp: (vendor: VendorId) => Promise<DockStatus>;
  undockDesktopApp: (restoreRect?: boolean) => Promise<DockStatus>;
  syncDockedProject: (projectId?: string) => Promise<{ ok: boolean; switched: boolean; message: string }>;
  getDockStatus: () => Promise<DockStatus>;
  onDockStatus: (cb: (status: DockStatus) => void) => () => void;
  refreshQuotas: () => Promise<TelemetrySnapshot>;
  /** Mind view data for the active project (read-only; see docs/TELEMETRY_SPEC.md). */
  mindSnapshot: (fullMind: boolean) => Promise<MindSnapshot>;
  mindVitals: () => Promise<MindVitalsReading>;
  /** The packed Getting started guide wiki (omnitool-file: URLs; null when not packed). */
  guideInfo: () => Promise<GuideWikiInfo>;
  /** What happened to the agent desktop apps when OmniTool started. */
  agentStartReport: () => Promise<AgentStartReport>;
  onAgentsStarted: (cb: (report: AgentStartReport) => void) => () => void;
  openPathInExplorer: (targetPath: string) => Promise<void>;
  testNotification: () => Promise<{ ok: boolean }>;
  onAlertOpen: (cb: (ev: { vendor: VendorId; sessionId: string; title: string }) => void) => () => void;
  onDocsUpdated: (cb: (docs: ProjectDocsPayload) => void) => () => void;
  onTelemetry: (cb: (snap: TelemetrySnapshot) => void) => () => void;
}

declare global {
  interface Window {
    omniTool: OmniToolBridge;
  }
}
