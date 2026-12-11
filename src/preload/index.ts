import { contextBridge, ipcRenderer } from 'electron';
import type {
  EmbedBoundsPayload,
  HubConfig,
  LaunchRequest,
  TelemetrySnapshot
} from '../shared/types';

const omniToolApi = {
  init: () => ipcRenderer.invoke('hub:init'),
  discoverEnvironment: () => ipcRenderer.invoke('hub:env:discover'),
  saveConfig: (cfg: HubConfig) => ipcRenderer.invoke('hub:config:save', cfg),
  pickFolder: (title?: string) => ipcRenderer.invoke('hub:dialog:pickFolder', title),
  pickFile: (title?: string) => ipcRenderer.invoke('hub:dialog:pickFile', title),
  addProject: (payload: { name: string; rootPath: string; scaffoldDocs: boolean }) =>
    ipcRenderer.invoke('hub:project:add', payload),
  scaffoldProjectDocs: (projectId: string) => ipcRenderer.invoke('hub:project:scaffold', projectId),
  readDocs: (projectId: string) => ipcRenderer.invoke('hub:docs:read', projectId),
  saveDocFile: (payload: { projectId: string; target: 'overview' | 'agents' | 'board'; content: string }) =>
    ipcRenderer.invoke('hub:docs:saveFile', payload),
  linkGlobalSkills: (dir: string) => ipcRenderer.invoke('hub:skills:link', dir),
  launchAgent: (req: LaunchRequest) => ipcRenderer.invoke('hub:agent:launch', req),
  setEmbedBounds: (bounds: EmbedBoundsPayload) => ipcRenderer.invoke('hub:embed:setBounds', bounds),
  loadEmbedUrl: (url: string) => ipcRenderer.invoke('hub:embed:loadUrl', url),
  reloadEmbed: () => ipcRenderer.invoke('hub:embed:reload'),
  openEmbedExternal: () => ipcRenderer.invoke('hub:embed:openExternal'),
  refreshQuotas: () => ipcRenderer.invoke('hub:quota:refresh'),
  openPathInExplorer: (targetPath: string) => ipcRenderer.invoke('hub:shell:openPath', targetPath),
  onTelemetry: (cb: (snap: TelemetrySnapshot) => void) => {
    const handler = (_e: unknown, snap: TelemetrySnapshot) => cb(snap);
    ipcRenderer.on('hub:telemetry:push', handler);
    return () => ipcRenderer.removeListener('hub:telemetry:push', handler);
  }
};

contextBridge.exposeInMainWorld('omniTool', omniToolApi);
