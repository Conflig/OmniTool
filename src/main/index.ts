import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import type { EmbedBoundsPayload, HandoffRequest, HubConfig, LaunchRequest, ProjectItem, VendorId } from '../shared/types';
import {
  createSessionHandoffFile,
  linkSharedGlobalSkills,
  loadOrCreateDefaultConfig,
  readProjectDocs,
  resolveProjectOverviewPath,
  saveHubConfig,
  scaffoldProjectDocsIfMissing,
  syncProjectSkills
} from './configStore';
import { discoverEnvironment } from './resolveEnvironment';
import { DesktopDockManager } from './desktopDockManager';
import { AgentLauncher, isProjectRegisteredInAntigravity, registerProjectInAntigravityCli } from './agentLauncher';
import { TelemetryEngine } from './telemetry/telemetryEngine';
import { NotificationManager, resolveMainIconPath } from './notificationManager';

let mainWindow: BrowserWindow | null = null;
let currentConfig: HubConfig;
let isFirstRunFlag = false;
let currentConfigPath = '';
let dockManager: DesktopDockManager | null = null;
let agentLauncher: AgentLauncher | null = null;
let notificationManager: NotificationManager | null = null;
const telemetryEngine = new TelemetryEngine();
let pollTimer: NodeJS.Timeout | null = null;
let lastBoardMtimeKey = '';

if (process.platform === 'win32') {
  app.setAppUserModelId('com.omnitool.desktop');
}

async function createWindow(): Promise<void> {
  const loaded = await loadOrCreateDefaultConfig();
  currentConfig = loaded.config;
  isFirstRunFlag = loaded.isFirstRun;
  currentConfigPath = loaded.configPath;

  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    backgroundColor: '#0b0b0c',
    title: 'OmniTool',
    icon: resolveMainIconPath(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  dockManager = new DesktopDockManager(mainWindow);
  dockManager.onStatusChange((status) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('hub:dock:status', status);
    }
  });
  agentLauncher = new AgentLauncher(dockManager);
  notificationManager = new NotificationManager(mainWindow, (ev) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('hub:alert:open', {
        vendor: ev.vendor,
        sessionId: ev.sessionId,
        title: ev.rawTitle || ev.title
      });
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  pollTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const snap = telemetryEngine.collectSnapshot(currentConfig);
    const notifRes = notificationManager?.processSnapshot(snap, currentConfig);
    snap.unreadSessionKeys = notifRes?.unreadKeys || [];
    mainWindow.webContents.send('hub:telemetry:push', snap);

    // Live auto-refresh Workspace Board.html / AGENTS.md whenever an agent edits them on disk
    const activeProj =
      currentConfig.projects.find((p) => p.id === currentConfig.activeProjectId) || currentConfig.projects[0];
    if (activeProj) {
      const boardFile = path.join(activeProj.rootPath, activeProj.docsDir || 'docs', 'Workspace Board.html');
      const agentsFile = path.join(activeProj.rootPath, 'AGENTS.md');
      let m1 = 0;
      let m2 = 0;
      try { if (fs.existsSync(boardFile)) m1 = fs.statSync(boardFile).mtimeMs; } catch {}
      try { if (fs.existsSync(agentsFile)) m2 = fs.statSync(agentsFile).mtimeMs; } catch {}
      const sig = `${activeProj.id}:${m1}:${m2}`;
      if (lastBoardMtimeKey && sig !== lastBoardMtimeKey) {
        mainWindow.webContents.send('hub:docs:updated', readProjectDocs(activeProj));
      }
      lastBoardMtimeKey = sig;
    }
  }, 2200);

  mainWindow.on('closed', () => {
    if (pollTimer) clearInterval(pollTimer);
    dockManager?.destroy();
    dockManager = null;
    notificationManager = null;
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('hub:init', async () => {
    const env = await discoverEnvironment(currentConfigPath);
    const telemetry = telemetryEngine.collectSnapshot(currentConfig);
    return {
      config: currentConfig,
      isFirstRun: isFirstRunFlag,
      configPath: currentConfigPath,
      environment: env,
      telemetry
    };
  });

  ipcMain.handle('hub:env:discover', async () => {
    return discoverEnvironment(currentConfigPath, {
      claudeBin: currentConfig.agents.claude.binaryPath,
      codexBin: currentConfig.agents.codex.binaryPath,
      agyBin: currentConfig.agents.antigravity.binaryPath,
      claudeDir: currentConfig.agents.claude.dataDir,
      codexDir: currentConfig.agents.codex.dataDir,
      agyDir: currentConfig.agents.antigravity.dataDir
    });
  });

  ipcMain.handle('hub:config:save', async (_e, nextConfig: HubConfig) => {
    currentConfig = nextConfig;
    isFirstRunFlag = false;
    currentConfigPath = saveHubConfig(currentConfig);
    const snap = telemetryEngine.collectSnapshot(currentConfig);
    return { config: currentConfig, configPath: currentConfigPath, telemetry: snap };
  });

  ipcMain.handle('hub:dialog:pickFolder', async (_e, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Select Folder',
      properties: ['openDirectory', 'createDirectory']
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });

  ipcMain.handle('hub:dialog:pickFile', async (_e, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Select Executable',
      properties: ['openFile']
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });

  ipcMain.handle(
    'hub:project:add',
    async (_e, payload: { name: string; rootPath: string; scaffoldDocs: boolean }) => {
      try {
        const cleanRoot = path.resolve(payload.rootPath.trim());
        fs.mkdirSync(cleanRoot, { recursive: true });
        const existing = currentConfig.projects.find(
          (p) => path.resolve(p.rootPath).toLowerCase() === cleanRoot.toLowerCase()
        );
        let item: ProjectItem;
        if (existing) {
          item = existing;
        } else {
          item = {
            id: `proj-${Date.now().toString(36)}`,
            name: payload.name.trim() || path.basename(cleanRoot),
            rootPath: cleanRoot,
            docsDir: 'docs',
            createdAt: new Date().toISOString()
          };
          currentConfig.projects.push(item);
        }
        if (payload.scaffoldDocs) {
          scaffoldProjectDocsIfMissing(item);
        }
        currentConfig.activeProjectId = item.id;
        if (currentConfig.projects.length > 0) {
          currentConfig.demoTelemetry = false;
        }
        saveHubConfig(currentConfig);

        // Background-register brand-new project in Antigravity via agy --new-project so Antigravity Desktop knows about it immediately
        const agyCfg = currentConfig.agents.antigravity;
        if (agyCfg.binaryPath && !isProjectRegisteredInAntigravity(item.rootPath, agyCfg.dataDir)) {
          void registerProjectInAntigravityCli(agyCfg.binaryPath, item.rootPath);
        }

        return {
          ok: true,
          config: currentConfig,
          docs: readProjectDocs(item),
          telemetry: telemetryEngine.collectSnapshot(currentConfig)
        };
      } catch (err) {
        return {
          ok: false,
          error: (err as Error).message,
          config: currentConfig,
          docs: null,
          telemetry: telemetryEngine.collectSnapshot(currentConfig)
        };
      }
    }
  );

  ipcMain.handle('hub:project:remove', async (_e, projectId: string) => {
    currentConfig.projects = currentConfig.projects.filter((p) => p.id !== projectId);
    if (currentConfig.activeProjectId === projectId) {
      currentConfig.activeProjectId = currentConfig.projects[0]?.id || null;
    }
    saveHubConfig(currentConfig);
    const nextActive = currentConfig.projects.find((p) => p.id === currentConfig.activeProjectId) || null;
    return {
      config: currentConfig,
      docs: nextActive ? readProjectDocs(nextActive) : null,
      telemetry: telemetryEngine.collectSnapshot(currentConfig)
    };
  });

  ipcMain.handle('hub:project:scaffold', async (_e, projectId: string) => {
    const proj = currentConfig.projects.find(p => p.id === projectId);
    if (!proj) return null;
    scaffoldProjectDocsIfMissing(proj);
    return readProjectDocs(proj);
  });

  ipcMain.handle('hub:docs:read', async (_e, projectId: string) => {
    const proj = currentConfig.projects.find(p => p.id === projectId);
    if (!proj) return null;
    return readProjectDocs(proj);
  });

  ipcMain.handle(
    'hub:docs:saveFile',
    async (_e, payload: { projectId: string; target: 'overview' | 'agents' | 'board'; content: string }) => {
      const proj = currentConfig.projects.find(p => p.id === payload.projectId);
      if (!proj) throw new Error('Project not found');
      const docsDir = path.join(proj.rootPath, proj.docsDir || 'docs');
      fs.mkdirSync(docsDir, { recursive: true });

      const resolvedOverview = resolveProjectOverviewPath(proj);
      const dest =
        payload.target === 'overview'
          ? resolvedOverview.fullPath
          : payload.target === 'board'
            ? path.join(docsDir, 'Workspace Board.html')
            : path.join(proj.rootPath, 'AGENTS.md');

      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, payload.content, 'utf8');
      return readProjectDocs(proj);
    }
  );

  ipcMain.handle('hub:project:syncSkills', async (_e, projectId: string) => {
    const proj = currentConfig.projects.find((p) => p.id === projectId);
    if (!proj) return { ok: false, message: 'Project not found', docs: null };
    const res = syncProjectSkills(proj.rootPath);
    return { ok: res.ok, message: res.message, docs: readProjectDocs(proj) };
  });

  ipcMain.handle('hub:session:handoff', async (_e, req: HandoffRequest) => {
    const proj = currentConfig.projects.find((p) => p.id === req.projectId);
    if (!proj || !agentLauncher) {
      return { ok: false, handoffPath: '', copiedToClipboard: false, message: 'Project or launcher not ready' };
    }
    const { handoffPath, prompt } = createSessionHandoffFile(proj, req);
    let copied = false;
    if (req.targetVendor === 'antigravity') {
      clipboard.writeText(prompt);
      copied = true;
    }
    const launchRes = await agentLauncher.launch(
      {
        vendor: req.targetVendor,
        projectPath: proj.rootPath,
        prompt
      },
      currentConfig
    );
    return {
      ok: launchRes.ok,
      handoffPath,
      copiedToClipboard: copied,
      message: copied
        ? `Handoff saved & prompt copied — press Ctrl+V in Antigravity (${path.basename(handoffPath)})`
        : `Handed off to ${req.targetVendor.toUpperCase()} (${path.basename(handoffPath)})`
    };
  });

  ipcMain.handle('hub:skills:link', async (_e, globalSkillsDir: string) => {
    currentConfig.globalSkillsDir = globalSkillsDir;
    saveHubConfig(currentConfig);
    return linkSharedGlobalSkills(globalSkillsDir, currentConfig.agents.claude.dataDir);
  });

  ipcMain.handle('hub:agent:launch', async (_e, req: LaunchRequest) => {
    if (!agentLauncher) throw new Error('Launcher not ready');
    if (req.sessionId) {
      notificationManager?.clearUnread(`${req.vendor}:${req.sessionId}`);
    }
    return agentLauncher.launch(req, currentConfig);
  });

  ipcMain.handle('hub:notifications:test', async () => {
    const active = currentConfig.projects.find((p) => p.id === currentConfig.activeProjectId) || currentConfig.projects[0];
    notificationManager?.sendTestNotification(active?.name || 'OmniTool');
    return { ok: true };
  });

  ipcMain.handle('hub:embed:setBounds', async (_e, bounds: EmbedBoundsPayload) => {
    await dockManager?.applyBounds(bounds);
  });

  ipcMain.handle('hub:dock:attach', async (_e, vendor: VendorId) => {
    if (!dockManager) return { vendor: null, attached: false, windowTitle: null, message: 'Dock manager not ready' };
    return dockManager.dockVendor(vendor, 3, 250);
  });

  ipcMain.handle('hub:dock:undock', async (_e, restoreRect = true) => {
    if (!dockManager) return { vendor: null, attached: false, windowTitle: null, message: 'Dock manager not ready' };
    return dockManager.undock(Boolean(restoreRect));
  });

  ipcMain.handle('hub:dock:getStatus', async () => {
    return (
      dockManager?.getStatus() || {
        vendor: null,
        attached: false,
        windowTitle: null,
        message: 'Select Claude, Codex, or Antigravity to dock its installed desktop app here.'
      }
    );
  });

  ipcMain.handle('hub:quota:refresh', async () => {
    telemetryEngine.forceQuotaRefresh(currentConfig);
    return telemetryEngine.collectSnapshot(currentConfig);
  });

  ipcMain.handle('hub:shell:openPath', async (_e, targetPath: string) => {
    if (targetPath && fs.existsSync(targetPath)) {
      await shell.openPath(targetPath);
    }
  });

  ipcMain.handle(
    'hub:shell:openDocLink',
    async (_e, payload: { projectRoot: string; href: string }) => {
      const href = (payload?.href || '').trim();
      if (!href) return { ok: false, message: 'Empty link' };
      if (/^https?:\/\//i.test(href)) {
        await shell.openExternal(href);
        return { ok: true, message: `Opened ${href}` };
      }

      let cleanHref = href.split('#')[0].split('?')[0];
      try {
        cleanHref = decodeURIComponent(cleanHref);
      } catch {}
      if (cleanHref.startsWith('file:///')) {
        cleanHref = cleanHref.replace(/^file:\/\/\//, '');
      }

      const docsDir = path.join(payload.projectRoot, 'docs');
      const candidates = path.isAbsolute(cleanHref)
        ? [cleanHref]
        : [path.resolve(docsDir, cleanHref), path.resolve(payload.projectRoot, cleanHref)];

      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          await shell.openPath(candidate);
          return { ok: true, message: `Opened ${candidate}` };
        }
      }
      return { ok: false, message: `Linked file not found: ${cleanHref}` };
    }
  );
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  dockManager?.destroy();
  agentLauncher?.shutdownAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
