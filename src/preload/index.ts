import { contextBridge, ipcRenderer } from 'electron';
import type {
  DockStatus,
  EmbedBoundsPayload,
  HandoffRequest,
  HubConfig,
  LaunchRequest,
  ProjectDocsPayload,
  TelemetrySnapshot,
  WikiArticle,
  VendorId
} from '../shared/types';

const omniToolApi = {
  init: () => ipcRenderer.invoke('hub:init'),
  checkUpdate: () => ipcRenderer.invoke('hub:update:check'),
  installUpdate: (version: string) => ipcRenderer.invoke('hub:update:install', version),
  openReleases: () => ipcRenderer.invoke('hub:update:releases'),
  checkHealth: (confirm?: { vendor: VendorId; version: string }) => ipcRenderer.invoke('hub:health', confirm),
  discoverEnvironment: () => ipcRenderer.invoke('hub:env:discover'),
  saveConfig: (cfg: HubConfig) => ipcRenderer.invoke('hub:config:save', cfg),
  pickFolder: (title?: string) => ipcRenderer.invoke('hub:dialog:pickFolder', title),
  pickFile: (title?: string) => ipcRenderer.invoke('hub:dialog:pickFile', title),
  addProject: (payload: { name: string; rootPath: string; scaffoldDocs: boolean; workDir?: string }) =>
    ipcRenderer.invoke('hub:project:add', payload),
  createProject: (payload: { name: string; scaffoldDocs: boolean; projectsRoot?: string }) =>
    ipcRenderer.invoke('hub:project:create', payload),
  removeProject: (projectId: string) => ipcRenderer.invoke('hub:project:remove', projectId),
  scaffoldProjectDocs: (projectId: string) => ipcRenderer.invoke('hub:project:scaffold', projectId),
  syncProjectSkills: (projectId: string) => ipcRenderer.invoke('hub:project:syncSkills', projectId),
  handoffSession: (req: HandoffRequest) => ipcRenderer.invoke('hub:session:handoff', req),
  readDocs: (projectId: string) => ipcRenderer.invoke('hub:docs:read', projectId),
  saveDocFile: (payload: { projectId: string; file: string; original: string; content: string }) =>
    ipcRenderer.invoke('hub:docs:saveFile', payload),
  linkGlobalSkills: (payload: { globalSkillsDir?: string; projectsRoot?: string; repoint?: boolean; dryRun?: boolean }) =>
    ipcRenderer.invoke('hub:skills:link', payload),
  openWikiLink: (href: string) => ipcRenderer.invoke('hub:wiki:openLink', href),
  restoreWikiPage: (id: string, href: string) => ipcRenderer.invoke('hub:wiki:restore', id, href),
  wikiArticle: (id: string, href: string) => ipcRenderer.invoke('hub:wiki:article', id, href),
  previewWikiPage: (article: WikiArticle) => ipcRenderer.invoke('hub:wiki:preview', article),
  applyWikiPage: (article: WikiArticle, draft: string) => ipcRenderer.invoke('hub:wiki:apply', article, draft),
  rebuildWiki: (projectId: string) => ipcRenderer.invoke('hub:wiki:rebuild', projectId),
  openWikiInBrowser: (href: string) => ipcRenderer.invoke('hub:wiki:openInBrowser', href),
  dismissUnfinishedNote: (payload: { projectId: string; fileName: string }) => ipcRenderer.invoke('hub:unfinished:done', payload),
  onWikiChanged: (cb: (ev: { projectId: string | null }) => void) => {
    const handler = (_e: unknown, ev: { projectId: string | null }) => cb(ev);
    ipcRenderer.on('hub:wiki:changed', handler);
    return () => ipcRenderer.removeListener('hub:wiki:changed', handler);
  },
  onStatus: (cb: (message: string) => void) => {
    const handler = (_e: unknown, message: string) => cb(message);
    ipcRenderer.on('hub:status', handler);
    return () => ipcRenderer.removeListener('hub:status', handler);
  },
  launchAgent: (req: LaunchRequest) => ipcRenderer.invoke('hub:agent:launch', req),
  setEmbedBounds: (bounds: EmbedBoundsPayload) => ipcRenderer.invoke('hub:embed:setBounds', bounds),
  dockDesktopApp: (vendor: VendorId) => ipcRenderer.invoke('hub:dock:attach', vendor),
  undockDesktopApp: (restoreRect = true) => ipcRenderer.invoke('hub:dock:undock', restoreRect),
  syncDockedProject: (projectId?: string) => ipcRenderer.invoke('hub:dock:syncProject', projectId),
  getDockStatus: () => ipcRenderer.invoke('hub:dock:getStatus'),
  onDockStatus: (cb: (status: DockStatus) => void) => {
    const handler = (_e: unknown, status: DockStatus) => cb(status);
    ipcRenderer.on('hub:dock:status', handler);
    return () => ipcRenderer.removeListener('hub:dock:status', handler);
  },
  refreshQuotas: () => ipcRenderer.invoke('hub:quota:refresh'),
  mindSnapshot: (fullMind: boolean) => ipcRenderer.invoke('hub:mind:snapshot', fullMind),
  mindVitals: () => ipcRenderer.invoke('hub:mind:vitals'),
  guideInfo: () => ipcRenderer.invoke('hub:guide:info'),
  agentStartReport: () => ipcRenderer.invoke('hub:agents:startReport'),
  onAgentsStarted: (cb: (report: unknown) => void) => {
    const handler = (_e: unknown, report: unknown) => cb(report);
    ipcRenderer.on('hub:agents:started', handler);
    return () => ipcRenderer.removeListener('hub:agents:started', handler);
  },
  openPathInExplorer: (targetPath: string) => ipcRenderer.invoke('hub:shell:openPath', targetPath),
  testNotification: () => ipcRenderer.invoke('hub:notifications:test'),
  onAlertOpen: (cb: (ev: { vendor: VendorId; sessionId: string; title: string }) => void) => {
    const handler = (_e: unknown, ev: { vendor: VendorId; sessionId: string; title: string }) => cb(ev);
    ipcRenderer.on('hub:alert:open', handler);
    return () => ipcRenderer.removeListener('hub:alert:open', handler);
  },
  onDocsUpdated: (cb: (docs: ProjectDocsPayload) => void) => {
    const handler = (_e: unknown, docs: ProjectDocsPayload) => cb(docs);
    ipcRenderer.on('hub:docs:updated', handler);
    return () => ipcRenderer.removeListener('hub:docs:updated', handler);
  },
  onTelemetry: (cb: (snap: TelemetrySnapshot) => void) => {
    const handler = (_e: unknown, snap: TelemetrySnapshot) => cb(snap);
    ipcRenderer.on('hub:telemetry:push', handler);
    return () => ipcRenderer.removeListener('hub:telemetry:push', handler);
  }
};

contextBridge.exposeInMainWorld('omniTool', omniToolApi);
