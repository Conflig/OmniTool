import { registerUpdateHandlers } from './updateHandlers';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import type { EmbedBoundsPayload, HandoffRequest, HubConfig, LaunchRequest, ProjectItem, TelemetrySnapshot, VendorId } from '../shared/types';
import { listNotes, notesDir, removeOwnNote, stopKey, UsageNotesWatch, usageAlerts } from './usageNotes';
import {
  createSessionHandoffFile,
  linkSharedGlobalSkills,
  loadOrCreateDefaultConfig,
  normalizeHubConfig,
  readProjectDocs,
  resolveAgentsMdPath,
  resolveWikiConfigPath,
  resolveWikiIndexPath,
  saveHubConfig,
  scaffoldWikiConfigIfMissing,
  scaffoldProjectDocsIfMissing,
  syncProjectSkills
} from './configStore';
import { getAgentStartReport, startAgentAppsOnLaunch } from './agentAutostart';
import { resolveGlobalSkillsDir, inspectIntegrations, discoverEnvironment, findAntigravityDesktopExe, findPython, resolveWorkspaceWikiSkillDir, suggestProjectsRoot } from './resolveEnvironment';
import {
  getProjectAllowedRoots,
  getProjectWorkDir,
  normalizeFsPath,
  pathToOmniFileUrl,
  resolveInsideRoots,
  sanitizeProjectFolderName,
  stripExtendedWinPrefix,
  urlToLocalPath
} from './projectPaths';
import { installOmniFileProtocol, isWikiHtmlUrl, registerOmniFileSchemePrivileged, WikiWatcher } from './wikiProtocol';
import { assertSameArticle, readWikiArticle, saveWikiArticle, suggestWikiArticle, wikiArticlePath } from './wikiEditor';
import type { WikiArticle, WikiProposal } from '../shared/types';
import { DesktopDockManager } from './desktopDockManager';
import { AgentLauncher, isProjectRegisteredInAntigravity, registerProjectInAntigravityCli } from './agentLauncher';
import { TelemetryEngine } from './telemetry/telemetryEngine';
import { buildDemoMindSnapshot, buildMindSnapshot } from './telemetry/mindFeed';
import { MindVitals } from './telemetry/mindVitals';
import { NotificationManager, resolveMainIconPath } from './notificationManager';

let mainWindow: BrowserWindow | null = null;
let currentConfig: HubConfig;
let isFirstRunFlag = false;
let currentConfigPath = '';
let dockManager: DesktopDockManager | null = null;
let agentLauncher: AgentLauncher | null = null;
let notificationManager: NotificationManager | null = null;
const telemetryEngine = new TelemetryEngine();
const mindVitals = new MindVitals();
let pollTimer: NodeJS.Timeout | null = null;
let lastBoardMtimeKey = '';

if (process.platform === 'win32') {
  app.setAppUserModelId('com.omnitool.desktop');
}

// Custom schemes must be registered as privileged before the app is ready.
registerOmniFileSchemePrivileged();

function getActiveProject(): ProjectItem | null {
  if (!currentConfig) return null;
  return currentConfig.projects.find((p) => p.id === currentConfig.activeProjectId) || currentConfig.projects[0] || null;
}

const wikiWatcher = new WikiWatcher(() => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('hub:wiki:changed', { projectId: getActiveProject()?.id || null });
  }
});

/**
 * The Getting started guide wiki packed with OmniTool: <resources>/guide-wiki when packaged
 * (electron-builder extraResources), <repo>/resources/guide-wiki when run from the repo.
 */
function resolveGuideWikiDir(): string | null {
  const candidates = [path.join(process.resourcesPath || '', 'guide-wiki'), path.join(app.getAppPath(), 'resources', 'guide-wiki')];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || null;
}
const guideWikiDir = resolveGuideWikiDir();
/** What wiki pages and "open" links may reach: the active project's folders plus the packed guide. */
function wikiAllowedRoots(): string[] {
  const roots = getProjectAllowedRoots(getActiveProject());
  return guideWikiDir ? [...roots, guideWikiDir] : roots;
}
function guideWikiInfo() {
  const page = (rel: string) => {
    if (!guideWikiDir) return null;
    const file = path.join(guideWikiDir, rel);
    return fs.existsSync(file) ? pathToOmniFileUrl(file) : null;
  };
  return {
    indexUrl: page('index.html'),
    pages: {
      readme: page('docs/guide/README.html'),
      claude: page('docs/guide/CLAUDE.html'),
      codex: page('docs/guide/CODEX.html'),
      antigravity: page('docs/guide/ANTIGRAVITY.html'),
      python: page('docs/guide/PYTHON.html'),
      troubleshooting: page('docs/guide/TROUBLESHOOTING.html')
    }
  };
}

/** Opens a file/folder from a wiki or file: URL, but only inside the active project's allowed roots. */
async function openLocalUrlNatively(href: string): Promise<{ ok: boolean; message: string }> {
  const local = urlToLocalPath(href);
  if (!local) return { ok: false, message: `Unsupported link: ${href}` };
  const real = resolveInsideRoots(local, wikiAllowedRoots());
  if (!real) return { ok: false, message: `Blocked or missing (outside this project's folders): ${local}` };
  const err = await shell.openPath(real);
  return err ? { ok: false, message: `Could not open ${real}: ${err}` } : { ok: true, message: `Opened ${real}` };
}

async function openWikiLink(href: string): Promise<{ ok: boolean; message: string }> {
  const clean = (href || '').trim();
  if (/^(https?:|mailto:)/i.test(clean)) {
    await shell.openExternal(clean);
    return { ok: true, message: `Opened ${clean}` };
  }
  if (/^(omnitool-file:|file:)/i.test(clean)) return openLocalUrlNatively(clean);
  return { ok: false, message: `Unsupported link: ${clean}` };
}

/** Runs the workspace-wiki builder once for this project's wiki.config.json. */
function runWikiBuild(proj: ProjectItem, article?: string): Promise<{ ok: boolean; output: string }> {
  const cfgPath = resolveWikiConfigPath(proj);
  if (!cfgPath) return Promise.resolve({ ok: false, output: `No wiki.config.json in ${proj.rootPath}` });
  const skillDir = resolveWorkspaceWikiSkillDir();
  const script = skillDir ? path.join(skillDir, 'scripts', 'build_wiki.py') : '';
  if (!script || !fs.existsSync(script)) {
    return Promise.resolve({ ok: false, output: 'The workspace-wiki skill (scripts/build_wiki.py) was not found in the OmniTool repo.' });
  }
  const python = findPython();
  if (!python) return Promise.resolve({ ok: false, output: 'Python was not found on PATH (where.exe python).' });
  const args = /(^|[\\/])py(\.exe)?$/i.test(python) ? ['-3', script, '--config', cfgPath] : [script, '--config', cfgPath];
  if (article) args.push('--page-source', article);
  return new Promise<{ ok: boolean; output: string }>((resolve) => {
    execFile(
      python,
      args,
      { cwd: proj.rootPath, timeout: 5 * 60_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => {
        if (article && !err) return resolve({ ok: true, output: String(stdout).trim() });
        const out = [`> ${python} ${args.join(' ')}`, String(stdout || '').trim(), String(stderr || '').trim()]
          .filter(Boolean)
          .join('\n');
        resolve({ ok: !err, output: err ? `${out}\n\n${err.message}` : out });
      }
    );
  });
}

// One wiki build per project at a time. A request while one runs is folded into a single
// follow-up build, so a burst of note changes never stacks builders.
const wikiBuilds = new Map<string, { running: Promise<{ ok: boolean; output: string }>; again: Promise<{ ok: boolean; output: string }> | null }>();
function rebuildProjectWiki(proj: ProjectItem): Promise<{ ok: boolean; output: string }> {
  const busy = wikiBuilds.get(proj.id);
  if (busy) {
    if (!busy.again) busy.again = busy.running.then(() => rebuildProjectWiki(proj));
    return busy.again;
  }
  const entry: { running: Promise<{ ok: boolean; output: string }>; again: Promise<{ ok: boolean; output: string }> | null } = { running: runWikiBuild(proj), again: null };
  wikiBuilds.set(proj.id, entry);
  // Release the slot before a queued build starts. Edits during that build can queue another.
  const release = () => wikiBuilds.delete(proj.id);
  void entry.running.then(release, release);
  return entry.running;
}

function rememberDismissedStops(keys: string[]): void {
  if (!keys.length) return;
  const list = [...(currentConfig.dismissedUsageStops || []), ...keys.filter((k) => !(currentConfig.dismissedUsageStops || []).includes(k))];
  currentConfig.dismissedUsageStops = list.slice(-200);
  try {
    currentConfigPath = saveHubConfig(currentConfig);
  } catch {}
}

// Usage-limit stops: write/remove the project's "unfinished work" notes, warn near the limit.
const usageWatch = new UsageNotesWatch();
let lastUsageCheck = 0;
function checkUsageStops(snap: TelemetrySnapshot): void {
  // The transcripts are only stat()ed per poll; still, every ~6 s is plenty for a stop.
  const now = Date.now();
  if (now - lastUsageCheck < 6000) return;
  lastUsageCheck = now;
  const proj = getActiveProject();
  let res;
  try {
    res = usageWatch.tick(snap, proj, new Set(currentConfig.dismissedUsageStops || []), now);
  } catch (err) {
    console.warn('[usage notes]', err);
    return;
  }
  for (const line of res.log) console.log('[usage notes]', line);
  rememberDismissedStops(res.newDismissals);
  for (const alert of res.freshAlerts) notificationManager?.showPlainToast(alert.text, 'Ask the working chats to write their few-point summary now (done / left / next step).');
  if (res.changed && proj) {
    const send = () => {
      if (mainWindow && !mainWindow.isDestroyed() && getActiveProject()?.id === proj.id) mainWindow.webContents.send('hub:docs:updated', readProjectDocs(proj));
    };
    send();
    if (resolveWikiConfigPath(proj)) void rebuildProjectWiki(proj).then(send);
  }
}

function isAppUrl(url: string): boolean {
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl && url.startsWith(devUrl)) return true;
  if (!devUrl && url.startsWith('file:')) {
    const own = pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
    return url.split('#')[0].split('?')[0].toLowerCase() === own.toLowerCase();
  }
  return false;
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

  // Navigation guards: the app window never leaves the app; iframes may only show wiki HTML
  // (omnitool-file:) or the srcdoc Workspace Board. Everything else opens natively / in the browser.
  mainWindow.webContents.on('will-frame-navigate', (details) => {
    const url = details.url || '';
    if (details.isMainFrame) {
      if (isAppUrl(url)) return;
      details.preventDefault();
      void openWikiLink(url);
      return;
    }
    if (url.startsWith('about:')) return;
    if (url.startsWith('omnitool-file:') && isWikiHtmlUrl(url)) return;
    details.preventDefault();
    void openWikiLink(url).then((res) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('hub:status', res.message);
    });
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void openWikiLink(url);
    return { action: 'deny' };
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
    checkUsageStops(snap);
    snap.usageAlerts = snap.isDemoData ? [] : usageAlerts(snap);
    mainWindow.webContents.send('hub:telemetry:push', snap);

    // Live auto-refresh Workspace Board.html / AGENTS.md whenever an agent edits them on disk
    const activeProj = getActiveProject();
    wikiWatcher.sync(activeProj ? path.join(activeProj.rootPath, 'wiki') : null);
    if (activeProj) {
      const agentsFile = resolveAgentsMdPath(activeProj).fullPath;
      let m2 = 0;
      try { if (fs.existsSync(agentsFile)) m2 = fs.statSync(agentsFile).mtimeMs; } catch {}
      // Wiki appearing/disappearing also refreshes docs so the Wiki tab shows up without a restart.
      // Unfinished-work notes an agent adds, edits or deletes also refresh the Wiki tab's notice strip.
      let notesSig = '';
      try {
        const dir = notesDir(activeProj.rootPath);
        if (fs.existsSync(dir)) notesSig = fs.readdirSync(dir).filter((n) => /\.md$/i.test(n)).map((n) => `${n}@${fs.statSync(path.join(dir, n)).mtimeMs}`).join('|');
      } catch {}
      const sig = `${activeProj.id}:${agentsFile}:${m2}:${resolveWikiIndexPath(activeProj) ? 1 : 0}:${resolveWikiConfigPath(activeProj) ? 1 : 0}:${notesSig}`;
      if (lastBoardMtimeKey && sig !== lastBoardMtimeKey) {
        mainWindow.webContents.send('hub:docs:updated', readProjectDocs(activeProj));
      }
      lastBoardMtimeKey = sig;
    }
  }, 2200);

  mainWindow.on('closed', () => {
    if (pollTimer) clearInterval(pollTimer);
    wikiWatcher.close();
    dockManager?.destroy();
    dockManager = null;
    notificationManager = null;
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  const activeWikiProject = (id: string) => {
    const project = getActiveProject();
    if (!project || project.id !== id) throw new Error('Project changed. Reopen this page.');
    return project;
  };
  const articleFor = (proj: ProjectItem, href: string) => readWikiArticle(proj, href, async (relative) => {
    const result = await runWikiBuild(proj, relative);
    if (!result.ok) throw new Error(result.output);
    return JSON.parse(result.output);
  });
  let review: { article: WikiArticle; proposal?: WikiProposal } | undefined;
  ipcMain.handle('hub:wiki:restore', (_event, id: string, href: string) => {
    const project = getActiveProject();
    return project?.id === id && wikiArticlePath(project, href) ? href : null;
  });
  ipcMain.handle('hub:wiki:article', async (_event, id: string, href: string) => {
    const article = await articleFor(activeWikiProject(id), href);
    activeWikiProject(id);
    review = { article };
    return article;
  });
  ipcMain.handle('hub:wiki:preview', async (_event, article: WikiArticle) => {
    const session = review;
    if (!session) throw new Error('Reopen the article.');
    assertSameArticle(session.article, article);
    const project = activeWikiProject(article.projectId);
    assertSameArticle(session.article, await articleFor(project, article.href));
    activeWikiProject(article.projectId);
    session.proposal = await suggestWikiArticle(currentConfig.agents.claude.binaryPath, session.article.original);
    return session.proposal;
  });
  ipcMain.handle('hub:wiki:apply', async (_event, article: WikiArticle, draft: string) => {
    const session = review;
    if (!session?.proposal || session.proposal.markdown !== draft) throw new Error('This preview expired. Reopen the article.');
    assertSameArticle(session.article, article);
    const project = activeWikiProject(article.projectId);
    const current = await articleFor(project, article.href);
    assertSameArticle(session.article, current);
    if (review !== session) throw new Error('The review changed. Reopen this article.');
    saveWikiArticle(activeWikiProject(article.projectId), current, session.proposal);
    review = undefined;
    return rebuildProjectWiki(project);
  });
  ipcMain.handle('hub:init', async () => {
    const env = await discoverEnvironment(currentConfigPath, {
      claudeBin: currentConfig.agents.claude.binaryPath,
      codexBin: currentConfig.agents.codex.binaryPath,
      agyBin: currentConfig.agents.antigravity.binaryPath,
      claudeDir: currentConfig.agents.claude.dataDir,
      codexDir: currentConfig.agents.codex.dataDir,
      agyDir: currentConfig.agents.antigravity.dataDir,
      projectsRoot: currentConfig.projectsRoot,
      globalSkillsDir: currentConfig.globalSkillsDir
    });
    const telemetry = telemetryEngine.collectSnapshot(currentConfig);
    return {
      config: currentConfig,
      isFirstRun: isFirstRunFlag,
      configPath: currentConfigPath,
      environment: env,
      telemetry
    };
  });

  // Mind view: read only while the view asks (about every 2 s while it is visible).
  ipcMain.handle('hub:mind:snapshot', async (_e, fullMind: boolean) => {
    const telemetry = telemetryEngine.lastSnapshot || telemetryEngine.collectSnapshot(currentConfig);
    const projectId = getActiveProject()?.id || null;
    if (telemetry.isDemoData) return buildDemoMindSnapshot(projectId, telemetry, Boolean(fullMind));
    return buildMindSnapshot(projectId, telemetry, Boolean(fullMind));
  });
  ipcMain.handle('hub:mind:vitals', async () => mindVitals.read());
  ipcMain.handle('hub:guide:info', async () => guideWikiInfo());
  ipcMain.handle('hub:agents:startReport', async () => getAgentStartReport());

  ipcMain.handle('hub:health', (_e, confirm) => inspectIntegrations(currentConfig, confirm));

  ipcMain.handle('hub:env:discover', async () => {
    return discoverEnvironment(currentConfigPath, {
      claudeBin: currentConfig.agents.claude.binaryPath,
      codexBin: currentConfig.agents.codex.binaryPath,
      agyBin: currentConfig.agents.antigravity.binaryPath,
      claudeDir: currentConfig.agents.claude.dataDir,
      codexDir: currentConfig.agents.codex.dataDir,
      agyDir: currentConfig.agents.antigravity.dataDir,
      projectsRoot: currentConfig.projectsRoot,
      globalSkillsDir: currentConfig.globalSkillsDir
    });
  });

  ipcMain.handle('hub:config:save', async (_e, nextConfig: HubConfig) => {
    const prevTurbo = Boolean(currentConfig?.antigravityTurboPermissions);
    // The main process owns the dismissed usage stops; the renderer's copy may be older.
    currentConfig = normalizeHubConfig({ ...nextConfig, dismissedUsageStops: currentConfig?.dismissedUsageStops });
    isFirstRunFlag = false;
    currentConfigPath = saveHubConfig(currentConfig);
    // The save may have kept projects added to the file from outside (configMerge.ts).
    currentConfig = normalizeHubConfig(currentConfig);
    if (!prevTurbo && currentConfig.antigravityTurboPermissions && agentLauncher) {
      void agentLauncher.syncDockedAntigravityProject(getActiveProject(), currentConfig);
    }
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

  const registerProject = (payload: {
    name: string;
    rootPath: string;
    scaffoldDocs: boolean;
    workDir?: string;
    /** New projects under the projects root also get wiki.config.json from the workspace-wiki skill. */
    scaffoldWikiConfig?: boolean;
  }) => {
    try {
      const cleanRoot = path.resolve(stripExtendedWinPrefix(payload.rootPath.trim()));
      fs.mkdirSync(cleanRoot, { recursive: true });
      const existing = currentConfig.projects.find((p) => normalizeFsPath(p.rootPath) === normalizeFsPath(cleanRoot));
      let item: ProjectItem;
      if (existing) {
        item = existing;
      } else {
        const wd = stripExtendedWinPrefix((payload.workDir || '').trim());
        item = {
          id: `proj-${Date.now().toString(36)}`,
          name: payload.name.trim() || path.basename(cleanRoot),
          rootPath: cleanRoot,
          docsDir: 'docs',
          createdAt: new Date().toISOString(),
          workDir: wd && normalizeFsPath(wd) !== normalizeFsPath(cleanRoot) ? path.resolve(wd) : undefined,
          linkedFolders: []
        };
        currentConfig.projects.push(item);
      }
      if (payload.scaffoldDocs) {
        // Writes only into rootPath, never into the work folder; existing files are never overwritten.
        scaffoldProjectDocsIfMissing(item);
      }
      if (payload.scaffoldWikiConfig) {
        try {
          scaffoldWikiConfigIfMissing(item);
        } catch {}
      }
      currentConfig.activeProjectId = item.id;
      if (currentConfig.projects.length > 0) {
        currentConfig.demoTelemetry = false;
      }
      saveHubConfig(currentConfig);

      // Background-register via agy CLI only on CLI-only installs (Antigravity Desktop registers
      // folders natively with three-slash file:/// URIs via UIA "New Project" -> Open workspace).
      const agyCfg = currentConfig.agents.antigravity;
      const workDir = getProjectWorkDir(item);
      const hasAgyDesktop = Boolean(findAntigravityDesktopExe() || agyCfg.protocolRegistered);
      if (!hasAgyDesktop && agyCfg.binaryPath && fs.existsSync(workDir) && !isProjectRegisteredInAntigravity(workDir, agyCfg.dataDir)) {
        void registerProjectInAntigravityCli(agyCfg.binaryPath, workDir);
      }
      if (agentLauncher) {
        void agentLauncher.syncDockedAntigravityProject(item, currentConfig);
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
  };

  // "Add existing folder": any folder anywhere (kept for projects that must not move).
  ipcMain.handle(
    'hub:project:add',
    async (_e, payload: { name: string; rootPath: string; scaffoldDocs: boolean; workDir?: string }) =>
      registerProject(payload)
  );

  // "New project": <projectsRoot>/<Name>/, created if missing, then starter docs scaffolded.
  ipcMain.handle('hub:project:create', async (_e, payload: { name: string; scaffoldDocs: boolean; projectsRoot?: string }) => {
    const checked = sanitizeProjectFolderName(payload?.name || '');
    const fail = (error: string) => ({
      ok: false,
      error,
      config: currentConfig,
      docs: null,
      telemetry: telemetryEngine.collectSnapshot(currentConfig)
    });
    if (!checked.ok) return fail(checked.error);
    const root = ((payload.projectsRoot || '').trim() || (currentConfig.projectsRoot || '').trim() || suggestProjectsRoot() || '').trim();
    if (!root) return fail('Set the projects root in Setup & Paths first.');
    if (!fs.existsSync(root)) return fail(`Projects root not found: ${root}`);
    if (!(currentConfig.projectsRoot || '').trim() || normalizeFsPath(currentConfig.projectsRoot || '') !== normalizeFsPath(root)) {
      // Remember the root the user just used (it was only a suggestion until now).
      currentConfig.projectsRoot = root;
    }
    return registerProject({
      name: checked.name,
      rootPath: path.join(root, checked.name),
      scaffoldDocs: payload.scaffoldDocs !== false,
      scaffoldWikiConfig: payload.scaffoldDocs !== false
    });
  });

  ipcMain.handle('hub:project:remove', async (_e, projectId: string) => {
    currentConfig.projects = currentConfig.projects.filter((p) => p.id !== projectId);
    if (currentConfig.activeProjectId === projectId) {
      currentConfig.activeProjectId = currentConfig.projects[0]?.id || null;
    }
    saveHubConfig(currentConfig, projectId);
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
    async (_e, payload: { projectId: string; file: string; original: string; content: string }) => {
      const proj = getActiveProject();
      if (!proj || proj.id !== payload.projectId) throw new Error('Project changed. Reopen the rules.');
      const current = readProjectDocs(proj);
      const dest = current.agentsMdPath;
      if (dest !== payload.file || current.agentsMarkdown !== payload.original ||
          (fs.existsSync(dest) && (!resolveInsideRoots(dest, getProjectAllowedRoots(proj)) || fs.readFileSync(dest, 'utf8') !== payload.original))) {
        throw new Error('Rules changed. Copy your draft and reopen the current file.');
      }
      fs.writeFileSync(dest, payload.content, 'utf8');
      return readProjectDocs(proj);
    }
  );

  ipcMain.handle('hub:project:syncSkills', async (_e, projectId: string) => {
    const proj = currentConfig.projects.find((p) => p.id === projectId);
    if (!proj) return { ok: false, message: 'Project not found', docs: null };
    // Agents load project skills from the work folder (where chats start).
    const res = syncProjectSkills(getProjectWorkDir(proj));
    return { ok: res.ok, message: res.message, docs: readProjectDocs(proj) };
  });

  ipcMain.handle('hub:session:handoff', async (_e, req: HandoffRequest) => {
    const proj = currentConfig.projects.find((p) => p.id === req.projectId);
    if (!proj || !agentLauncher) {
      return { ok: false, handoffPath: '', copiedToClipboard: false, message: 'Project or launcher not ready' };
    }
    if (getActiveProject()?.id !== proj.id || !telemetryEngine.lastSnapshot?.sessions.some(s => s.id === req.sourceSessionId && s.vendor === req.sourceVendor)) {
      return { ok: false, handoffPath: '', copiedToClipboard: false, message: 'Project or chat changed. Reopen the handoff.' };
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
        projectPath: getProjectWorkDir(proj),
        prompt
      },
      currentConfig
    );
    return {
      ok: launchRes.ok,
      handoffPath,
      copiedToClipboard: copied,
      message: !launchRes.ok ? 'Handoff saved, but launch failed. ' + launchRes.message : copied
        ? `Handoff saved & prompt copied — press Ctrl+V in Antigravity (${path.basename(handoffPath)})`
        : `Handed off to ${req.targetVendor.toUpperCase()} (${path.basename(handoffPath)})`
    };
  });

  ipcMain.handle(
    'hub:skills:link',
    async (_e, payload: { globalSkillsDir?: string; projectsRoot?: string; repoint?: boolean; dryRun?: boolean }) => {
      if (!payload?.dryRun) {
        if (typeof payload?.globalSkillsDir === 'string') currentConfig.globalSkillsDir = payload.globalSkillsDir.trim();
        if (typeof payload?.projectsRoot === 'string') currentConfig.projectsRoot = payload.projectsRoot.trim();
        saveHubConfig(currentConfig);
      }
      return linkSharedGlobalSkills(currentConfig, { repoint: Boolean(payload?.repoint), dryRun: Boolean(payload?.dryRun) });
    }
  );

  // Rebuild <rootPath>/wiki from <rootPath>/wiki.config.json with the workspace-wiki skill's builder.
  ipcMain.handle('hub:wiki:rebuild', async (_e, projectId: string) => {
    const proj = currentConfig.projects.find((p) => p.id === projectId);
    if (!proj) return { ok: false, output: 'Project not found', docs: null };
    const result = await rebuildProjectWiki(proj);
    return { ...result, docs: readProjectDocs(proj) };
  });

  // "Done ✓" on an unfinished-work note: removes OmniTool's own note (never another file), remembers
  // the stop so the note is not written again, and rebuilds the wiki when the project has one.
  ipcMain.handle('hub:unfinished:done', async (_e, payload: { projectId: string; fileName: string }) => {
    const proj = currentConfig.projects.find((p) => p.id === payload?.projectId);
    if (!proj) return { ok: false, message: 'Project not found', docs: null };
    const note = listNotes(proj.rootPath).find((n) => n.fileName === payload.fileName);
    if (!note) return { ok: false, message: 'That note is already gone.', docs: readProjectDocs(proj) };
    if (!note.ownedByOmniTool) {
      return { ok: false, message: `${note.fileName} was written by an agent, so OmniTool leaves it alone. Ask the agent (or delete it yourself) when the work is done.`, docs: readProjectDocs(proj) };
    }
    const stoppedAt = Date.parse(note.stoppedAt || '');
    if (!removeOwnNote(proj.rootPath, note.fileName, note.sessionId || undefined)) {
      return { ok: false, message: `Could not remove ${note.fileName}.`, docs: readProjectDocs(proj) };
    }
    if (note.vendor && note.sessionId && Number.isFinite(stoppedAt)) rememberDismissedStops([stopKey(note.vendor, note.sessionId, stoppedAt)]);
    const built = resolveWikiConfigPath(proj) ? await rebuildProjectWiki(proj) : null;
    return {
      ok: true,
      message: `Removed ${note.fileName}${built ? (built.ok ? ' and rebuilt the wiki.' : ' (the wiki rebuild failed).') : '.'}`,
      docs: readProjectDocs(proj)
    };
  });

  ipcMain.handle('hub:wiki:openLink', async (_e, href: string) => openWikiLink(href));

  ipcMain.handle('hub:wiki:openInBrowser', async (_e, href: string) => {
    const local = urlToLocalPath(href || '');
    if (!local) return { ok: false, message: 'Nothing to open' };
    const real = resolveInsideRoots(local, wikiAllowedRoots());
    if (!real) return { ok: false, message: `Blocked or missing: ${local}` };
    let hash = '';
    try {
      hash = new URL(href).hash;
    } catch {}
    await shell.openExternal(pathToFileURL(real).href + hash);
    return { ok: true, message: `Opened ${real} in the default browser` };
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
    if (!dockManager || !['claude', 'codex', 'antigravity'].includes(vendor)) return { vendor: null, attached: false, windowTitle: null, message: 'Select a desktop app.' };
    return dockManager.dockVendor(vendor, 3, 250);
  });

  ipcMain.handle('hub:dock:undock', async (_e, restoreRect = true) => {
    if (!dockManager) return { vendor: null, attached: false, windowTitle: null, message: 'Dock manager not ready' };
    return dockManager.undock(Boolean(restoreRect));
  });

  ipcMain.handle('hub:dock:syncProject', async (_e, projectId?: string) => {
    if (!agentLauncher) return { ok: false, switched: false, message: '' };
    const proj = projectId
      ? currentConfig.projects.find((p) => p.id === projectId) || null
      : getActiveProject();
    return agentLauncher.syncDockedAntigravityProject(proj, currentConfig);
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
    await telemetryEngine.forceQuotaRefresh(currentConfig);
    return telemetryEngine.collectSnapshot(currentConfig);
  });

  ipcMain.handle('hub:shell:openPath', async (_e, targetPath: string) => {
    if (!targetPath || !fs.existsSync(targetPath)) return;
    const project = getActiveProject();
    const allowed = [
      ...getProjectAllowedRoots(project), currentConfig.projectsRoot,
      resolveGlobalSkillsDir(currentConfig.globalSkillsDir, currentConfig.projectsRoot || suggestProjectsRoot())
    ].filter((p): p is string => !!p);
    const real = resolveInsideRoots(targetPath, allowed);
    if (!real) return;
    if (fs.statSync(real).isDirectory() && allowed.some(p => normalizeFsPath(p) === normalizeFsPath(targetPath))) {
      await shell.openPath(real);
    } else if (project && path.extname(real).toLowerCase() === '.md' && resolveInsideRoots(real, [notesDir(project.rootPath)])) {
      await shell.openPath(real);
    }
  });


}

/**
 * Starts the agent desktop apps once OmniTool's own page has loaded, so its window always shows
 * first (main/agentAutostart.ts). The renderer gets the report and docks the agent of the
 * selected chat, if one is selected.
 */
function scheduleAgentAutostart(): void {
  const win = mainWindow;
  if (!win) return;
  const run = () =>
    setTimeout(async () => {
      try {
        if (win.isDestroyed() || !dockManager) return;
        const dock = dockManager;
        const env = await discoverEnvironment(currentConfigPath, {
          claudeBin: currentConfig.agents.claude.binaryPath,
          codexBin: currentConfig.agents.codex.binaryPath,
          agyBin: currentConfig.agents.antigravity.binaryPath,
          claudeDir: currentConfig.agents.claude.dataDir,
          codexDir: currentConfig.agents.codex.dataDir,
          agyDir: currentConfig.agents.antigravity.dataDir,
          projectsRoot: currentConfig.projectsRoot,
          globalSkillsDir: currentConfig.globalSkillsDir
        });
        await startAgentAppsOnLaunch({
          config: currentConfig,
          env,
          dock,
          mainWindow: win,
          onDone: (r) => {
            if (!win.isDestroyed()) win.webContents.send('hub:agents:started', r);
          }
        });
      } catch (err) {
        console.warn('[agent-autostart] failed:', err);
      }
    }, 1500);
  // createWindow already awaited the page load (isLoading() can stay true while the wiki
  // iframe loads, and did-finish-load has fired by then, so don't wait for it again).
  run();
}

app.whenReady().then(async () => {
  installOmniFileProtocol(wikiAllowedRoots);
  registerIpcHandlers();
  registerUpdateHandlers(() => mainWindow);
  await createWindow();
  scheduleAgentAutostart();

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
