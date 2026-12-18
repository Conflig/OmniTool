import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  UpdateInfo,
  IntegrationCheck,
  DiscoveredEnvironment,
  DockStatus,
  GlobalSkillsReport,
  HubConfig,
  LinkedFolder,
  ProjectDocsPayload,
  ProjectItem,
  TelemetrySnapshot,
  ThemeId,
  VendorId
} from '@shared/types';
import type { AgentStartReport, GuideWikiInfo } from '@shared/types';
import { renderMarkdownToHtml } from './utils/markdown';
import ProjectMindView from './components/ProjectMindView';
import { wikiThemeVars } from './utils/wikiTheme';
import SetupCheck from './components/SetupCheck';
import { chatKey, readChatOrder, orderedChats, moveChat, type ChatOrder } from './utils/chatOrder';
import WikiReview from './components/WikiReview';
import UnfinishedNotices, { UsageAlertBanner } from './components/UnfinishedNotices';

type ActiveTab = 'wiki' | 'thinking' | 'quotas' | 'agents';

/** Where chats start for a project (work folder), defaulting to the project folder. */
function projectWorkDir(p: Pick<ProjectItem, 'rootPath' | 'workDir'>): string {
  return (p.workDir || '').trim() || p.rootPath;
}

function samePathLoose(a: string, b: string): boolean {
  const n = (x: string) => x.trim().replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase();
  return n(a) === n(b);
}

function joinPath(root: string, name: string): string {
  const sep = root.includes('/') && !root.includes('\\') ? '/' : '\\';
  return root.replace(/[\\/]+$/, '') + sep + name;
}

const SKILL_STATUS_CLASS: Record<string, string> = {
  ok: 'st-ok',
  created: 'st-ok',
  repointed: 'st-ok',
  'stale-removed': 'st-ok',
  missing: 'st-warn',
  stale: 'st-warn',
  conflict: 'st-warn',
  'skipped-real-folder': 'st-warn',
  duplicate: 'st-warn',
  blocked: 'st-bad',
  error: 'st-bad'
};
type LayoutMode = 'workspace' | 'split' | 'chat';

const PROJECT_ICONS = ['🏂', '❄️', '🎮', '🛒', '🌲', '🛠️', '🎨', '📦', '🚀', '🧪', '🎬', '🎵', '🏔️', '🤖', '📚', '⭐'];

export default function App() {
  const [config, setConfig] = useState<HubConfig | null>(null);
  const [quotaRefreshing, setQuotaRefreshing] = useState(false);
  const [env, setEnv] = useState<DiscoveredEnvironment | null>(null);
  // Setup check (first start and the "Setup check" button) and the packed Getting started guide.
  const [checks, setChecks] = useState<IntegrationCheck[]>([]);
  const [healthError, setHealthError] = useState(false);
  const healthRequest = useRef(0);
  async function checkHealth(confirm?: { vendor: VendorId; version: string }) {
    const id = ++healthRequest.current;
    try {
      const results = await window.omniTool.checkHealth(confirm);
      if (id === healthRequest.current) { setChecks(results); setHealthError(false); }
    } catch { if (id === healthRequest.current) setHealthError(true); }
  }
  useEffect(() => {
    void checkHealth();
    const timer = window.setInterval(() => void checkHealth(), 10 * 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [showSetupCheck, setShowSetupCheck] = useState(false);
  const [guide, setGuide] = useState<GuideWikiInfo | null>(null);
  // A guide page asked for from the Setup check shows in the Wiki tab even when the project has its own wiki.
  const [guideForced, setGuideForced] = useState(false);
  // What happened to the agent desktop apps when OmniTool started (main/agentAutostart.ts).
  const [agentStart, setAgentStart] = useState<AgentStartReport | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [docs, setDocs] = useState<ProjectDocsPayload | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('wiki');
  const [thinkingViewMode, setThinkingViewMode] = useState<'mind' | 'cards'>('mind');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('workspace');
  const [vendorFilter, setVendorFilter] = useState<'all' | VendorId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusBanner, setStatusBanner] = useState<string>('');

  // Editors
  const [rulesSource, setRulesSource] = useState<ProjectDocsPayload | null>(null);
  const editingAgentsMd = !!rulesSource && rulesSource.projectId === config?.activeProjectId && rulesSource.agentsMdPath === docs?.agentsMdPath;
  const [agentsMdDraft, setAgentsMdDraft] = useState('');

  // Native Desktop App Dock State
  const [dockStatus, setDockStatus] = useState<DockStatus>({
    vendor: null,
    attached: false,
    windowTitle: null,
    message: 'Select Claude, Codex, or Antigravity to dock its installed desktop app here.'
  });
  const [selectedSessionKey, setSelectedSessionKey] = useState<string | null>(null);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const embedSlotRef = useRef<HTMLDivElement | null>(null);

  // Modals (note: docked desktop app parks behind OmniTool while any modal is open)
  const [showSetupModal, setShowSetupModal] = useState(false);
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjPath, setNewProjPath] = useState('');
  const [newProjScaffold, setNewProjScaffold] = useState(true);
  const [newProjMode, setNewProjMode] = useState<'new' | 'existing'>('new');
  const [newProjRoot, setNewProjRoot] = useState('');
  const [projSettingsDraft, setProjSettingsDraft] = useState<ProjectItem | null>(null);
  const [skillsReport, setSkillsReport] = useState<GlobalSkillsReport | null>(null);

  // Wiki tab: own back/forward stack (the frame is cross-origin, so its history is not readable)
  const wikiFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [wikiMount, setWikiMount] = useState<{ index: string; src: string } | null>(null);
  const [reviewPage, setReviewPage] = useState<{ projectId: string; href: string } | null>(null);
  const currentWiki = useRef<{ id: string; index: string; href: string } | null>(null);
  const [wikiStack, setWikiStack] = useState<{ list: string[]; idx: number }>({ list: [], idx: -1 });
  const [wikiTitle, setWikiTitle] = useState('');
  const [wikiEditable, setWikiEditable] = useState(false);
  const [wikiBuild, setWikiBuild] = useState<{ running: boolean; ok?: boolean; output: string } | null>(null);
  const wikiExpectedRef = useRef<string | null>(null);
  const [handoffSource, setHandoffSource] = useState<{
    vendor: VendorId;
    id: string;
    title: string;
    model: string;
    activity: string;
  } | null>(null);
  const [handoffTarget, setHandoffTarget] = useState<VendorId>('claude');
  const [handoffNote, setHandoffNote] = useState('');
  const [skillsFeedback, setSkillsFeedback] = useState<string>('');

  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState('');
  async function checkUpdate() {
    setUpdateBusy('Checking GitHub…');
    try { setUpdate(await window.omniTool.checkUpdate()); }
    catch { setUpdate({ installed: false, version: null, notes: '', error: 'Could not check for updates.' }); }
    finally { setUpdateBusy(''); }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => void checkUpdate(), 0);
    return () => window.clearTimeout(timer);
  }, []);
  async function installUpdate(info: UpdateInfo) {
    if (!info.version) return;
    setUpdateBusy('Waiting for confirmation, download and verification…');
    try { await window.omniTool.installUpdate(info.version); }
    catch (error) { setUpdate({ ...info, version: null, error: (error as Error).message }); }
    finally { setUpdateBusy(''); }
  }
  const anyModalOpen = updatesOpen || showSetupCheck || showSetupModal || showNewProjectModal || Boolean(handoffSource) || Boolean(projSettingsDraft) || Boolean(reviewPage);

  useEffect(() => {
    window.omniTool.guideInfo().then(setGuide, () => setGuide(null));
    window.omniTool.init().then((res) => {
      setConfig(res.config);
      setEnv(res.environment);
      setTelemetry(res.telemetry);
      if (res.isFirstRun) {
        setShowSetupCheck(true);
      } else if (res.config.projects.length === 0) {
        setShowSetupModal(true);
      }
      const activeId = res.config.activeProjectId || res.config.projects[0]?.id;
      if (activeId) {
        window.omniTool.readDocs(activeId).then(setDocs);
      }
    });

    const unsubTelemetry = window.omniTool.onTelemetry((snap) => {
      setTelemetry(snap);
    });
    const unsubDock = window.omniTool.onDockStatus((status) => {
      setDockStatus(status);
    });
    const unsubDocs = window.omniTool.onDocsUpdated((nextDocs) => {
      setDocs(nextDocs);
    });
    const unsubStatus = window.omniTool.onStatus((msg) => setStatusBanner(msg));
    const unsubWiki = window.omniTool.onWikiChanged(async ({ projectId }) => {
      const current = currentWiki.current;
      if (!current || current.id !== projectId) return;
      const exists = await window.omniTool.restoreWikiPage(current.id, current.href).catch(() => null);
      if (current !== currentWiki.current || !wikiFrameRef.current) return;
      if (!exists) wikiFrameRef.current.src = current.index;
      else wikiFrameRef.current.contentWindow?.postMessage({ __omnitoolWikiCmd: 'reload' }, '*');
    });
    window.omniTool.getDockStatus().then(setDockStatus).catch(() => {});
    return () => {
      unsubTelemetry();
      unsubDock();
      unsubDocs();
      unsubStatus();
      unsubWiki();
    };
  }, []);

  const activeProject = useMemo(() => {
    if (!config) return null;
    return config.projects.find(p => p.id === config.activeProjectId) || config.projects[0] || null;
  }, [config]);

  // Keep native Electron WebContentsView bounds synchronized with the React slot
  useEffect(() => {
    const syncBounds = () => {
      const el = embedSlotRef.current;
      const shouldShow = (layoutMode === 'split' || layoutMode === 'chat') && !anyModalOpen && Boolean(el);
      if (!el || !shouldShow) {
        window.omniTool.setEmbedBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
        return;
      }
      const rect = el.getBoundingClientRect();
      window.omniTool.setEmbedBounds({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        visible: true
      });
    };

    syncBounds();
    const observer = new ResizeObserver(syncBounds);
    if (embedSlotRef.current) observer.observe(embedSlotRef.current);
    window.addEventListener('resize', syncBounds);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', syncBounds);
    };
  }, [layoutMode, anyModalOpen, activeTab]);

  const updateConfig = async (patch: Partial<HubConfig>) => {
    if (!config) return;
    const next = { ...config, ...patch };
    setConfig(next);
    const saved = await window.omniTool.saveConfig(next);
    // Main may keep projects that were added to the config file from outside while OmniTool ran.
    if (saved?.config) setConfig(saved.config);
    setTelemetry(saved.telemetry);
  };

  // Wiki: (re)mount the frame on the wiki index whenever the project or its wiki changes
  // The Getting started guide takes the Wiki tab when demo data is on, no project is selected or
  // no agent was found on this computer (or when a Setup check link asked for a guide page).
  const noAgentFound = Boolean(env) && !(['claude', 'codex', 'antigravity'] as VendorId[]).some((v) => env![v].protocolRegistered || env![v].binary);
  const showingGuide = Boolean(guide?.indexUrl) && (guideForced || Boolean(config?.demoTelemetry) || !activeProject || noAgentFound);
  const wikiIndexUrl = showingGuide ? guide!.indexUrl : docs?.projectId === activeProject?.id ? docs?.wikiIndexUrl || null : null;
  const wikiMountSrc = wikiMount?.index === wikiIndexUrl ? wikiMount.src : null;
  const wikiConfigPath = showingGuide ? null : docs?.wikiConfigPath || null;
  const hasWikiTab = Boolean(wikiIndexUrl || wikiConfigPath);
  const docsProjectId = docs?.projectId || null;
  const guidePageRef = useRef<string | null>(null);
  const wikiHidden = layoutMode === 'chat';
  useEffect(() => {
    let cancelled = false;
    currentWiki.current = null;
    wikiExpectedRef.current = null;
    setWikiMount(null);
    setReviewPage(null);
    setWikiTitle('');
    setWikiEditable(false);
    if (!wikiIndexUrl || wikiHidden) return;
    const mount = (url: string | null) => {
      if (cancelled) return;
      const start = url || wikiIndexUrl;
      if (docsProjectId && !showingGuide) currentWiki.current = { id: docsProjectId, index: wikiIndexUrl, href: start };
      setWikiMount({ index: wikiIndexUrl, src: start });
      setWikiStack({ list: [start], idx: 0 });
    };
    let saved: string | null = null;
    if (!showingGuide && docsProjectId) {
      try { saved = localStorage.getItem('wiki:last:' + docsProjectId); } catch {}
    }
    if (saved && docsProjectId) {
      void window.omniTool.restoreWikiPage(docsProjectId, saved).then(mount, () => mount(null));
    } else mount(showingGuide ? guidePageRef.current : null);
    guidePageRef.current = null;
    return () => { cancelled = true; };
  }, [docsProjectId, wikiIndexUrl, showingGuide, wikiHidden]);

  /** Opens a page of the Getting started guide in the Wiki tab. */
  const openGuidePage = (url: string) => {
    setShowSetupCheck(false);
    setActiveTab('wiki');
    if (layoutMode === 'chat') setLayoutMode('split');
    if (showingGuide && wikiFrameRef.current) {
      setWikiStack((prev) => ({ list: [...prev.list.slice(0, prev.idx + 1), url], idx: prev.idx + 1 }));
      navigateWiki(url);
    } else {
      guidePageRef.current = url;
      setGuideForced(true);
    }
  };

  // What each helper can do: a desktop app (URL protocol) or a CLI. Neither = greyed out.
  const launchInfo = (v: VendorId) => {
    const name = v === 'claude' ? 'Claude' : v === 'codex' ? 'Codex' : 'Antigravity';
    const desktop = Boolean(env?.[v].protocolRegistered), cli = Boolean(env?.[v].binary);
    const where = activeProject ? ` in ${projectWorkDir(activeProject)}` : '';
    if (!env || desktop) return { ok: true, className: '', title: `New ${name} chat${where}`, onClick: () => handleLaunch(v) };
    if (cli) return { ok: true, className: '', title: `New ${name} chat${where}. Only the ${name} CLI was found, so it opens in a separate terminal window.`, onClick: () => handleLaunch(v) };
    return {
      ok: false,
      className: ' launch-unavailable',
      title: `${name} was not found on this computer (no desktop app and no CLI). See Getting started.`,
      onClick: () => setShowSetupCheck(true)
    };
  };

  useEffect(() => {
    setWikiBuild(null);
  }, [docsProjectId]);

  // Usage-limit early warnings hidden by the user (per plan window and reset time).
  const [hiddenUsageAlerts, setHiddenUsageAlerts] = useState<string[]>([]);

  const handleNoteDone = async (fileName: string) => {
    if (!docs) return;
    const res = await window.omniTool.dismissUnfinishedNote({ projectId: docs.projectId, fileName });
    if (res.docs) setDocs(res.docs);
    setStatusBanner(res.message);
  };

  const handleRebuildWiki = async () => {
    if (!docs) return;
    setWikiBuild({ running: true, output: 'Building wiki…' });
    const res = await window.omniTool.rebuildWiki(docs.projectId);
    setWikiBuild({ running: false, ok: res.ok, output: res.output });
    if (res.docs) setDocs(res.docs);
    setStatusBanner(res.ok ? 'Wiki rebuilt.' : 'Wiki build failed — see the output in the Wiki tab.');
  };


  // The guide opens in front when it takes over the Wiki tab.
  useEffect(() => {
    if (showingGuide) setActiveTab('wiki');
  }, [showingGuide]);

  const navigateWiki = (url: string) => {
    const frame = wikiFrameRef.current;
    if (!frame) return;
    wikiExpectedRef.current = url;
    frame.src = url;
  };

  const wikiGo = (delta: number) => {
    const nextIdx = wikiStack.idx + delta;
    if (nextIdx < 0 || nextIdx >= wikiStack.list.length) return;
    setWikiStack({ list: wikiStack.list, idx: nextIdx });
    navigateWiki(wikiStack.list[nextIdx]);
  };

  // The wiki page follows OmniTool's theme: it posts {type:"omnitool-wiki-ready"} when it loads
  // and gets the theme's colours back; they are sent again whenever the theme changes.
  const wikiThemeName = config ? ((config.theme as string) === 'steam' ? 'antigravity' : config.theme) : 'antigravity';
  const wikiThemeRef = useRef(wikiThemeName);
  wikiThemeRef.current = wikiThemeName;
  const sendWikiTheme = () => {
    const win = wikiFrameRef.current?.contentWindow;
    if (!win) return;
    const theme = wikiThemeRef.current;
    win.postMessage({ type: 'omnitool-theme', theme, vars: wikiThemeVars(theme) }, '*');
  };
  useEffect(() => { sendWikiTheme(); }, [wikiThemeName]);

  // Messages from the wiki frame's injected bridge (location reports + links to open natively)
  useEffect(() => {
    const onWikiMessage = async (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || !wikiFrameRef.current || ev.source !== wikiFrameRef.current.contentWindow) return;
      if (data.type === 'omnitool-wiki-ready') { sendWikiTheme(); return; }
      if (data.__omnitoolWiki !== true) return;
      if (data.type === 'location' && typeof data.href === 'string') {
        const current = currentWiki.current;
        if (current) {
          if (!data.href.startsWith(new URL('.', current.index).href)) return;
          currentWiki.current = { ...current, href: data.href };
          try { localStorage.setItem('wiki:last:' + current.id, data.href); } catch {}
        }
        setWikiTitle(typeof data.title === 'string' ? data.title : '');
        setWikiEditable(data.editable === true);
        const expected = wikiExpectedRef.current;
        wikiExpectedRef.current = null;
        if (expected && expected.split('#')[0] === String(data.href).split('#')[0]) return;
        setWikiStack((prev) => {
          if (prev.list[prev.idx] === data.href) return prev;
          const list = [...prev.list.slice(0, prev.idx + 1), data.href as string];
          return { list, idx: list.length - 1 };
        });
        return;
      }
      if ((data.type === 'open-native' || data.type === 'open-external') && typeof data.href === 'string') {
        const res = await window.omniTool.openWikiLink(data.href);
        setStatusBanner(res.message);
      }
    };
    window.addEventListener('message', onWikiMessage);
    return () => window.removeEventListener('message', onWikiMessage);
  }, []);

  const handleSelectProject = async (projectId: string) => {
    setSelectedSessionKey(null);
    setRulesSource(null);
    await updateConfig({ activeProjectId: projectId });
    const nextDocs = await window.omniTool.readDocs(projectId);
    setDocs(nextDocs);
    setRulesSource(null);
    const syncRes = await window.omniTool.syncDockedProject(projectId).catch(() => null);
    if (syncRes?.switched && syncRes.message) {
      setStatusBanner(syncRes.message);
    }
  };

  const handleLaunch = async (vendor: VendorId, sessionId?: string, reviewMode?: boolean, sessionTitle?: string) => {
    if (!activeProject) {
      setShowNewProjectModal(true);
      return;
    }
    if (sessionId) {
      setSelectedSessionKey(`${vendor}:${sessionId}`);
    }
    if (layoutMode === 'workspace') {
      setLayoutMode('split');
    }
    const workDir = projectWorkDir(activeProject);
    setStatusBanner(
      sessionTitle
        ? `Opening "${sessionTitle}" in ${vendor.toUpperCase()} Desktop...`
        : `Opening ${vendor.toUpperCase()} Desktop in ${workDir}...`
    );
    const res = await window.omniTool.launchAgent({
      vendor,
      // Chats always start in the work folder (defaults to the project folder)
      projectPath: workDir,
      sessionId,
      sessionTitle,
      reviewMode
    });
    setStatusBanner(res.message);
  };

  // Handle clicking a Windows toast notification to jump directly to that chat
  const launchRef = useRef(handleLaunch);
  launchRef.current = handleLaunch;
  useEffect(() => {
    return window.omniTool.onAlertOpen((ev) => {
      void launchRef.current(ev.vendor, ev.sessionId, false, ev.title);
    });
  }, []);

  // After the agent apps were started (all parked behind OmniTool), dock only the agent of the
  // selected chat, and only when a dock slot is showing.
  const dockAfterStartRef = useRef<() => void>(() => {});
  dockAfterStartRef.current = () => {
    if (!selectedSessionKey || layoutMode === 'workspace') return;
    const vendor = selectedSessionKey.split(':')[0] as VendorId;
    void window.omniTool.dockDesktopApp(vendor).then(setDockStatus);
  };
  useEffect(() => {
    window.omniTool.agentStartReport().then((r) => r.at && setAgentStart(r), () => {});
    return window.omniTool.onAgentsStarted((r) => {
      setAgentStart(r);
      if (r.entries.some((e) => e.state === 'started')) dockAfterStartRef.current();
    });
  }, []);

  const handleDockVendorOnly = async (vendor: VendorId) => {
    if (layoutMode === 'workspace') {
      setLayoutMode('split');
    }
    setStatusBanner(`Docking installed ${vendor.toUpperCase()} Desktop app...`);
    const status = await window.omniTool.dockDesktopApp(vendor);
    setDockStatus(status);
    setStatusBanner(status.message);
  };

  const handleStartRename = (vendor: VendorId, sessionId: string, currentTitle: string) => {
    setRenamingKey(`${vendor}:${sessionId}`);
    setRenameDraft(currentTitle);
  };

  const handleCommitRename = async (vendor: VendorId, sessionId: string) => {
    const key = `${vendor}:${sessionId}`;
    const trimmed = renameDraft.trim();
    setRenamingKey(null);
    if (!config) return;
    const nextTitles = { ...(config.sessionTitles || {}) };
    if (trimmed) {
      nextTitles[key] = trimmed;
    } else {
      delete nextTitles[key];
    }
    await updateConfig({ sessionTitles: nextTitles });
    setStatusBanner(trimmed ? `Renamed chat to "${trimmed}"` : 'Reset chat title');
  };

  const handleRemoveChat = async (vendor: VendorId, sessionId: string, title: string) => {
    if (!config) return;
    const key = `${vendor}:${sessionId}`;
    const current = new Set(config.hiddenSessionIds || []);
    current.add(key);
    await updateConfig({ hiddenSessionIds: Array.from(current) });
    setStatusBanner(`Removed "${title}" from sidebar (click Restore in sidebar footer to undo)`);
  };

  const handleRestoreHiddenChats = async () => {
    if (!config) return;
    await updateConfig({ hiddenSessionIds: [] });
    setStatusBanner('Restored all hidden chats');
  };

  const handleOpenHandoffModal = (s: {
    vendor: VendorId;
    id: string;
    title: string;
    model: string;
    lastActivity: string;
  }) => {
    const defaultTarget: VendorId =
      s.vendor === 'claude' ? 'codex' : s.vendor === 'codex' ? 'antigravity' : 'claude';
    setHandoffSource({
      vendor: s.vendor,
      id: s.id,
      title: s.title,
      model: s.model,
      activity: s.lastActivity
    });
    setHandoffTarget(defaultTarget);
    setHandoffNote('');
  };

  const handleConfirmHandoff = async () => {
    if (!activeProject || !handoffSource) return;
    const matchingWorker = (telemetry?.workers || []).find(
      (w) => w.vendor === handoffSource.vendor && w.id === handoffSource.id
    );
    const req = {
      projectId: activeProject.id,
      sourceVendor: handoffSource.vendor,
      sourceSessionId: handoffSource.id,
      sourceTitle: handoffSource.title,
      sourceModel: handoffSource.model,
      sourceActivity: handoffSource.activity,
      sourceThinking: matchingWorker?.thinkingText,
      targetVendor: handoffTarget,
      extraNote: handoffNote
    };
    setHandoffSource(null);
    if (layoutMode === 'workspace') {
      setLayoutMode('split');
    }
    setStatusBanner(`Handing off "${req.sourceTitle}" to ${handoffTarget.toUpperCase()}...`);
    const res = await window.omniTool.handoffSession(req);
    setStatusBanner(res.message);
  };

  const handleUndockAndClose = async (closePane: boolean) => {
    const status = await window.omniTool.undockDesktopApp(true);
    setDockStatus(status);
    setStatusBanner(status.message);
    if (closePane) {
      setLayoutMode('workspace');
    }
  };

  const handleCreateNamedProject = async () => {
    const name = newProjName.trim();
    if (!name) {
      setStatusBanner('Type a project name first.');
      return;
    }
    const res = await window.omniTool.createProject({
      name,
      scaffoldDocs: newProjScaffold,
      projectsRoot: newProjRoot.trim() || undefined
    });
    if (res.ok === false) {
      setStatusBanner(`Could not create project: ${res.error || 'Invalid name'}`);
      return;
    }
    setConfig(res.config);
    setDocs(res.docs);
    setTelemetry(res.telemetry);
    setSelectedSessionKey(null);
    setRulesSource(null);
    setShowNewProjectModal(false);
    setNewProjName('');
    setStatusBanner(`Created project "${name}" in ${res.docs?.rootPath || 'the projects root'}.`);
  };

  const handleSaveProjectSettings = async () => {
    if (!config || !projSettingsDraft) return;
    const d = projSettingsDraft;
    const wd = (d.workDir || '').trim();
    const cleaned: ProjectItem = {
      ...d,
      name: d.name.trim() || d.rootPath.split(/[\\/]/).filter(Boolean).pop() || 'Project',
      icon: (d.icon || '').trim().slice(0, 8) || undefined,
      workDir: wd && !samePathLoose(wd, d.rootPath) ? wd : undefined,
      linkedFolders: (d.linkedFolders || [])
        .filter((lf) => lf.path.trim())
        .map((lf) => ({ label: lf.label.trim() || lf.path.trim().split(/[\\/]/).filter(Boolean).pop() || 'Folder', path: lf.path.trim() }))
    };
    const projects = config.projects.map((p) => (p.id === cleaned.id ? cleaned : p));
    await updateConfig({ projects });
    setProjSettingsDraft(null);
    const refreshed = await window.omniTool.readDocs(cleaned.id);
    if (refreshed && cleaned.id === activeProject?.id) {
      setDocs(refreshed);
      void window.omniTool.syncDockedProject(cleaned.id).catch(() => null);
    }
    setStatusBanner(`Saved settings for "${cleaned.name}".`);
  };

  const updateDraftLinked = (idx: number, patch: Partial<LinkedFolder>) => {
    if (!projSettingsDraft) return;
    const list = [...(projSettingsDraft.linkedFolders || [])];
    list[idx] = { ...list[idx], ...patch };
    setProjSettingsDraft({ ...projSettingsDraft, linkedFolders: list });
  };

  const handleLinkGlobalSkills = async (repoint: boolean) => {
    if (!config) return;
    const res = await window.omniTool.linkGlobalSkills({
      globalSkillsDir: config.globalSkillsDir,
      projectsRoot: config.projectsRoot,
      repoint
    });
    setSkillsReport(res);
    setStatusBanner(res.details[0] || (res.ok ? 'Global skills linked' : 'Global skills: see Setup & Paths'));
    const refreshed = await window.omniTool.discoverEnvironment();
    setEnv(refreshed);
  };

  const handleCreateOrImportProject = async (rootPath: string, name?: string, scaffold = true) => {
    if (!rootPath.trim()) return;
    const res = await window.omniTool.addProject({
      name: name?.trim() || rootPath.split(/[\\/]/).filter(Boolean).pop() || 'Project',
      rootPath: rootPath.trim(),
      scaffoldDocs: scaffold
    });
    if (res.ok === false) {
      setStatusBanner(`Could not add project: ${res.error || 'Invalid path'}`);
      return;
    }
    setConfig(res.config);
    setDocs(res.docs);
    setTelemetry(res.telemetry);
    setSelectedSessionKey(null);
    setRulesSource(null);
    setShowNewProjectModal(false);
    setNewProjName('');
    setNewProjPath('');
    setStatusBanner(`Switched to project "${name?.trim() || rootPath}" (registering Antigravity workspace in background...)`);
  };

  // Remove button beside the project picker: the first click arms it ("Click again to remove"),
  // the second removes. It disarms after 4 s or when another project is picked, so one stray
  // click never drops a project. Only the list entry goes; files on disk stay.
  const [removeArmedId, setRemoveArmedId] = useState<string | null>(null);
  useEffect(() => {
    if (!removeArmedId) return;
    const t = window.setTimeout(() => setRemoveArmedId(null), 4000);
    return () => window.clearTimeout(t);
  }, [removeArmedId]);

  const handleRemoveProject = async (projectId: string, projectName: string) => {
    setRemoveArmedId(null);
    const res = await window.omniTool.removeProject(projectId);
    setConfig(res.config);
    setDocs(res.docs);
    setTelemetry(res.telemetry);
    setSelectedSessionKey(null);
    setRulesSource(null);
    setStatusBanner(`Removed "${projectName}" from OmniTool switcher (files on disk untouched).`);
    if (res.config.activeProjectId) {
      void window.omniTool.syncDockedProject(res.config.activeProjectId).catch(() => null);
    }
  };

  const orderKey = activeProject?.id || '';
  useEffect(() => {
    setHandoffSource(null);
    setRenamingKey(null);
    setSelectedSessionKey(key => key?.startsWith('claude:') ? null : key);
  }, [telemetry?.profileKey]);
  useEffect(() => {
    const active = telemetry?.usageAlerts || [];
    setHiddenUsageAlerts(keys => keys.some(key => !active.some(a => a.key === key))
      ? keys.filter(key => active.some(a => a.key === key)) : keys);
  }, [telemetry]);
  const [sortRevision, setSortRevision] = useState(0);
  const order = useMemo(() => readChatOrder(orderKey), [orderKey, sortRevision]);
  const saveOrder = (next: ChatOrder) => {
    try {
      localStorage.setItem('chat-order:' + orderKey, JSON.stringify(next));
      setSortRevision(n => n + 1);
    } catch { setStatusBanner('Could not save chat order.'); }
  };
  useEffect(() => {
    if (!orderKey || !telemetry || telemetry.isDemoData || telemetry.activeProjectPath !== activeProject?.rootPath) return;
    const known = new Set(order.rows);
    const fresh = telemetry.sessions
      .filter((s) => !s.isSubagent && s.workerRole !== 'subagent' && s.workerRole !== 'guardian')
      .map(chatKey)
      .filter(key => !known.has(key));
    if (fresh.length) saveOrder({ ...order, rows: [...order.rows, ...fresh] });
  }, [order, orderKey, telemetry, activeProject?.rootPath]);
  const filteredSessions = useMemo(() => {
    if (telemetry && !telemetry.isDemoData && telemetry.activeProjectPath !== (activeProject?.rootPath || null)) return [];
    const list = orderedChats(telemetry?.sessions || [], order);
    return list.filter((s) => {
      // Spawned subagents/child workflows and Codex "Guardian review" threads are helpers,
      // not top-level chats: keep them out of the sidebar chat list while Project Mind shows them.
      if (s.isSubagent || s.workerRole === 'subagent' || s.workerRole === 'guardian') return false;
      if (vendorFilter !== 'all' && s.vendor !== vendorFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          s.title.toLowerCase().includes(q) ||
          s.model.toLowerCase().includes(q) ||
          s.lastActivity.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [telemetry, vendorFilter, searchQuery, order, activeProject?.rootPath]);

  if (!config) {
    return <div style={{ padding: 32 }}>Loading OmniTool...</div>;
  }

  const q = telemetry?.quotas;

  return (
    <div className="hub-shell" data-theme={(config.theme as string) === 'steam' ? 'antigravity' : config.theme}>
      {/* Top Skin & Mode Strip */}
      <div className="hub-subbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong>OMNITOOL</strong>
          <button className="skin-pill" onClick={() => setUpdatesOpen(true)} title="Check for OmniTool updates">
            v{__APP_VERSION__} · {update?.version ? 'Update to ' + update.version : update?.error ? 'Updates ⚠' : 'Updates'}
          </button>
          {telemetry?.isDemoData && (
            <span style={{ color: '#ffad42', fontWeight: 700 }}>
              [DEMO TELEMETRY PREVIEW — Toggle off in Settings or add an active project]
            </span>
          )}
        </div>

        <div className="skin-pills">
          <span>Theme:</span>
          {(
            [
              ['antigravity', 'Antigravity'],
              ['vista', 'Windows Vista'],
              ['y2k-chrome', 'Y2K Chrome'],
              ['dark-slate', 'Dark Slate'],
              ['y2k-ice', 'Y2K Ice']
            ] as Array<[ThemeId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              className={`skin-pill ${config.theme === id ? 'active' : ''}`}
              onClick={() => updateConfig({ theme: id })}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            className={`skin-pill ${config.notificationsEnabled !== false ? 'active' : ''}`}
            onClick={() => updateConfig({ notificationsEnabled: config.notificationsEnabled === false })}
            title="Toggle Windows notifications & taskbar color alerts when agents ask questions or finish replies"
          >
            {config.notificationsEnabled !== false ? '🔔 Alerts: ON' : '🔕 Alerts: OFF'}
          </button>
          <button
            className="skin-pill"
            onClick={() => window.omniTool.testNotification()}
            title="Send a test Windows notification and flash the taskbar icon"
          >
            Test Alert
          </button>
          <button
            className="skin-pill"
            onClick={() => updateConfig({ demoTelemetry: !config.demoTelemetry })}
            title="Toggle simulated workers when local agents are idle"
          >
            {config.demoTelemetry ? 'Demo: ON' : 'Demo: OFF'}
            {config.demoTelemetry && telemetry?.isDemoData && <span className="demo-badge" style={{ marginLeft: 6 }}>DEMO DATA</span>}
          </button>
          <button className="skin-pill" onClick={() => setShowSetupCheck(true)} title="What OmniTool found on this computer, with install guides for what is missing">
            Setup check{healthError || checks.some(c => c.changed || c.issues.length) ? ' ⚠' : ''}
          </button>
          <button className="skin-pill" onClick={() => setShowSetupModal(true)}>
            Setup &amp; Paths
          </button>
        </div>
      </div>

      {/* Brushed Metallic Launcher Deck */}
      <header className="launcher-deck">
        <div className="deck-left">
          <div className="brand-badge">
            <span className="brand-dot" />
            <span>OMNITOOL</span>
          </div>

          <select
            className="project-select"
            value={activeProject?.id || ''}
            onChange={(e) => handleSelectProject(e.target.value)}
          >
            {config.projects.length === 0 && <option value="">No project selected — click + New / Add Project</option>}
            {config.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.icon ? `${p.icon} ` : ''}{p.name} — {projectWorkDir(p)}
              </option>
            ))}
          </select>

          <button
            className="deck-btn"
            onClick={() => {
              setNewProjMode('new');
              setNewProjRoot(config.projectsRoot || env?.projectsRootSuggested || '');
              setShowNewProjectModal(true);
            }}
          >
            + New / Add Project
          </button>

          {activeProject && (
            <button
              className="deck-btn"
              onClick={() => setProjSettingsDraft({ ...activeProject, linkedFolders: [...(activeProject.linkedFolders || [])] })}
              title="Project settings: name, work folder (where chats start) and linked folders"
            >
              ⚙ Project
            </button>
          )}

          {activeProject && (
            <button
              className={`deck-btn${removeArmedId === activeProject.id ? ' danger' : ''}`}
              onClick={() => {
                if (removeArmedId === activeProject.id) void handleRemoveProject(activeProject.id, activeProject.name);
                else setRemoveArmedId(activeProject.id);
              }}
              title="Remove this project from OmniTool's list (its files on disk are not touched)"
            >
              {removeArmedId === activeProject.id ? 'Click again to remove' : '✕ Remove'}
            </button>
          )}
        </div>

        <div className="deck-right">
          <div className="layout-segmented">
            <button className={layoutMode === 'workspace' ? 'active' : ''} onClick={() => setLayoutMode('workspace')}>
              Workspace
            </button>
            <button className={layoutMode === 'split' ? 'active' : ''} onClick={() => setLayoutMode('split')}>
              Split + Desktop App
            </button>
            <button className={layoutMode === 'chat' ? 'active' : ''} onClick={() => setLayoutMode('chat')}>
              Full Desktop App
            </button>
          </div>

          <button className={`gel-btn gel-claude${launchInfo('claude').className}`} onClick={launchInfo('claude').onClick} title={launchInfo('claude').title} aria-disabled={!launchInfo('claude').ok}>
            <span>+ Claude ◫</span>
            <span className="gel-quota-pill">
              {q?.claude.fiveHour.available ? `${q.claude.fiveHour.usedPercent}%` : 'Desktop'}
            </span>
          </button>

          <button className={`gel-btn gel-codex${launchInfo('codex').className}`} onClick={launchInfo('codex').onClick} title={launchInfo('codex').title} aria-disabled={!launchInfo('codex').ok}>
            <span>+ Codex ◫</span>
            <span className="gel-quota-pill">
              {q?.codex.fiveHour.available ? `${q.codex.fiveHour.usedPercent}%` : 'Desktop'}
            </span>
          </button>

          <button className={`gel-btn gel-agy${launchInfo('antigravity').className}`} onClick={launchInfo('antigravity').onClick} title={launchInfo('antigravity').title} aria-disabled={!launchInfo('antigravity').ok}>
            <span>+ Antigravity ◫</span>
            <span className="gel-quota-pill">
              {q?.antigravity.geminiFiveHour.available ? `${q.antigravity.geminiFiveHour.usedPercent}%` : 'Desktop'}
            </span>
          </button>
        </div>
      </header>

      {/* Always-On Live Fleet Telemetry Strip */}
      <div className="lcd-strip">
        <div className="tally-list">
          <span className="tally-chip">ACTIVE MODELS</span>
          {(telemetry?.modelTallies || []).length === 0 && (
            <span style={{ color: 'var(--text-muted)' }}>0 active workers in current folder</span>
          )}
          {(telemetry?.modelTallies || []).map((t) => (
            <span key={`${t.vendor}-${t.modelLabel}`} className={`tally-chip ${t.vendor}`}>
              {t.totalCount}× {t.modelLabel} ({t.workingCount}/{t.totalCount} working)
            </span>
          ))}
        </div>

        <div className="lcd-ticker" title={telemetry?.tickerLine}>
          {statusBanner || telemetry?.tickerLine}
        </div>

        <div className="lcd-speed">
          <div>
            <strong>{telemetry?.totalTokPerSec ?? 0} tok/s</strong>
            <span style={{ color: 'var(--text-secondary)', marginLeft: 8 }}>{telemetry?.totalTpm ?? 0} TPM</span>
          </div>
          <Sparkline values={telemetry?.sparklineHistory || []} />
        </div>
      </div>

      {/* Main Split Content */}
      <div className="hub-body">
        {/* Left Project-Filtered Chats Sidebar */}
        <aside className="hub-sidebar">
          <div className="sidebar-header">
            <div className="sidebar-title-row">
              <span>PROJECT CHATS (FILTERED)</span>
              <span>{filteredSessions.length} threads</span>
            </div>
            <input
              className="sidebar-search"
              placeholder="Search sessions, models, files..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <div className="filter-pills">
              {(['all', 'claude', 'codex', 'antigravity'] as const).map((v) => (
                <button
                  key={v}
                  className={vendorFilter === v ? 'active' : ''}
                  onClick={() => setVendorFilter(v)}
                >
                  {v === 'all' ? 'All' : v[0].toUpperCase() + v.slice(1)}
                </button>
              ))}
            </div>
            {activeProject && (
              <div className="sidebar-new-chat-row">
                <button
                  className={`sidebar-new-btn claude${launchInfo('claude').className}`}
                  onClick={launchInfo('claude').onClick}
                  title={launchInfo('claude').title}
                  aria-disabled={!launchInfo('claude').ok}
                >
                  <span className="mind-vendor-dot claude" /> + Claude
                </button>
                <button
                  className={`sidebar-new-btn codex${launchInfo('codex').className}`}
                  onClick={launchInfo('codex').onClick}
                  title={launchInfo('codex').title}
                  aria-disabled={!launchInfo('codex').ok}
                >
                  <span className="mind-vendor-dot codex" /> + Codex
                </button>
                <button
                  className={`sidebar-new-btn antigravity${launchInfo('antigravity').className}`}
                  onClick={launchInfo('antigravity').onClick}
                  title={launchInfo('antigravity').title}
                  aria-disabled={!launchInfo('antigravity').ok}
                >
                  <span className="mind-vendor-dot antigravity" /> + Agy
                </button>
              </div>
            )}
          </div>

          {config.demoTelemetry && telemetry?.isDemoData && (
            <div className="demo-banner" title="Demo: ON shows made-up agents. Turn it off with the Demo button at the top.">
              <span className="demo-badge">DEMO DATA</span> These chats and agents are made up.
            </div>
          )}
          <div className="session-list">
            {filteredSessions.length === 0 && (
              <div className="empty-chats-box">
                <div className="empty-chats-title">
                  {activeProject ? `No chats in ${activeProject.name} yet` : 'No project selected'}
                </div>
                <div className="empty-chats-sub">
                  {activeProject
                    ? `Start a new chat in ${projectWorkDir(activeProject)}:`
                    : 'Add or select a project folder above to start chatting.'}
                </div>
                {activeProject && (
                  <div className="empty-chats-actions">
                    <button
                      className={`empty-chat-launch-btn${launchInfo('claude').className}`}
                      onClick={launchInfo('claude').onClick}
                      title={launchInfo('claude').title}
                      aria-disabled={!launchInfo('claude').ok}
                    >
                      <span className="mind-vendor-dot claude" />
                      <span>New Claude Chat</span>
                    </button>
                    <button
                      className={`empty-chat-launch-btn${launchInfo('codex').className}`}
                      onClick={launchInfo('codex').onClick}
                      title={launchInfo('codex').title}
                      aria-disabled={!launchInfo('codex').ok}
                    >
                      <span className="mind-vendor-dot codex" />
                      <span>New Codex Chat</span>
                    </button>
                    <button
                      className={`empty-chat-launch-btn${launchInfo('antigravity').className}`}
                      onClick={launchInfo('antigravity').onClick}
                      title={launchInfo('antigravity').title}
                      aria-disabled={!launchInfo('antigravity').ok}
                    >
                      <span className="mind-vendor-dot antigravity" />
                      <span>New Antigravity Chat</span>
                    </button>
                  </div>
                )}
              </div>
            )}
            {filteredSessions.map((s) => {
              const cardKey = `${s.vendor}:${s.id}`;
              const storageKey = `${s.vendor}:${s.id}`;
              const isRenaming = renamingKey === storageKey;
              const isUnread = (telemetry?.unreadSessionKeys || []).includes(storageKey);
              const matchTitle = s.rawTitle || s.title;
              return (
                <div
                  key={cardKey}
                  draggable={!isRenaming}
                  onDragStart={e => e.dataTransfer.setData('application/x-omnitool-chat', storageKey)}
                  onDragOver={e => { if (e.dataTransfer.types.includes('application/x-omnitool-chat')) e.preventDefault(); }}
                  onDrop={e => {
                    e.preventDefault();
                    saveOrder(moveChat(order, e.dataTransfer.getData('application/x-omnitool-chat'), storageKey));
                  }}
                  className={`session-card clickable ${selectedSessionKey === cardKey ? 'selected' : ''} ${s.status === 'waiting' ? 'asking' : isUnread ? 'unread' : ''}`}
                  onClick={() => {
                    if (!isRenaming) handleLaunch(s.vendor, s.id, false, matchTitle);
                  }}
                  title={`Open & dock "${s.title}" in ${s.vendor} desktop app`}
                >
                  <div className="session-card-title">
                    {isRenaming ? (
                      <input
                        className="rename-input"
                        autoFocus
                        value={renameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => handleCommitRename(s.vendor, s.id)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') handleCommitRename(s.vendor, s.id);
                          if (e.key === 'Escape') setRenamingKey(null);
                        }}
                      />
                    ) : (
                      <span>{s.title}</span>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                      <button className="icon-mini-btn" title={order.pins.includes(storageKey) ? 'Unpin chat' : 'Pin chat. Drag a chat above another to reorder.'}
                        aria-pressed={order.pins.includes(storageKey)}
                        onClick={e => {
                          e.stopPropagation();
                          const pins = order.pins.includes(storageKey) ? order.pins.filter(k => k !== storageKey) : [...order.pins, storageKey];
                          saveOrder({ ...order, pins });
                        }}>{order.pins.includes(storageKey) ? '\u2605' : '\u2606'}</button>
                      <button
                        className="icon-mini-btn"
                        title="Handoff this chat to Claude, Codex, or Antigravity"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenHandoffModal(s);
                        }}
                      >
                        ⇄
                      </button>
                      <button
                        className="icon-mini-btn"
                        title="Rename chat"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStartRename(s.vendor, s.id, s.title);
                        }}
                      >
                        ✎
                      </button>
                      <button
                        className="icon-mini-btn danger"
                        title="Remove chat from sidebar"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveChat(s.vendor, s.id, s.title);
                        }}
                      >
                        ✕
                      </button>
                      <span
                        style={{
                          color:
                            s.status === 'waiting'
                              ? '#ff526c'
                              : s.status === 'working'
                                ? '#f5982e'
                                : isUnread
                                  ? '#2ae0a5'
                                  : 'var(--text-muted)',
                          marginLeft: 2
                        }}
                        title={
                          s.status === 'waiting'
                            ? 'Needs your input'
                            : s.status === 'working'
                              ? 'Working'
                              : isUnread
                                ? 'New reply'
                                : 'Idle'
                        }
                      >
                        ●
                      </span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={`vendor-tag ${s.vendor}`}>{s.vendor}</span>
                    {s.status === 'waiting' && <span className="alert-badge asking">Needs input</span>}
                    {s.status !== 'waiting' && isUnread && <span className="alert-badge reply">New reply</span>}
                    <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{s.model}</span>
                    {s.tokPerSec > 0 && (
                      <span style={{ fontSize: 11, color: 'var(--accent-cyan)', fontFamily: 'Consolas, monospace' }}>
                        {s.tokPerSec} tok/s ({s.speedKind})
                      </span>
                    )}
                  </div>
                  <div className="session-activity">{s.lastActivity}</div>
                  <div className="session-footer">
                    <span>{new Date(s.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    <div style={{ display: 'flex', gap: 5 }}>
                      {s.vendor === 'codex' && (
                        <button
                          className="mini-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleLaunch('codex', s.id, true, matchTitle);
                          }}
                          title="Open Codex Desktop directly in Last-Turn Diff Review mode"
                        >
                          Diff ↗
                        </button>
                      )}
                      <button
                        className="mini-btn session-open-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleLaunch(s.vendor, s.id, false, matchTitle);
                        }}
                      >
                        Open &amp; Dock ◫
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="sidebar-footer">
            <button
              className="restore-hidden-btn"
              style={{ textDecoration: 'none', color: 'var(--text-secondary)' }}
              onClick={() => setShowSetupModal(true)}
              title="Click to configure or change your shared Global Skills folder"
            >
              ● Global Skills:{' '}
              {env?.globalSkillsLinked.claudeLinked && env?.globalSkillsLinked.agentsLinked
                ? `${env.globalSkillsLinked.skillCount || 0} linked ✓`
                : env?.globalSkillsLinked.issues
                  ? `${env.globalSkillsLinked.issues} to check…`
                  : 'Configure…'}
            </button>
            {(config.hiddenSessionIds?.length || 0) > 0 ? (
              <button className="restore-hidden-btn" onClick={handleRestoreHiddenChats}>
                Restore {config.hiddenSessionIds!.length} hidden
              </button>
            ) : (
              <span>● Desktop Dock</span>
            )}
          </div>
        </aside>

        {/* Main Workspace + Optional Split WebContentsView */}
        <div className="workspace-column">
          {layoutMode !== 'chat' && (
            <main className="docs-pane">
              <nav className="tab-bar">
                {/* The wiki replaced the old Workspace Board tab (2026-12-14): one place for a project's docs. */}
                <button className={`tab-btn ${activeTab === 'wiki' ? 'active' : ''}`} onClick={() => setActiveTab('wiki')}>
                  📖 {showingGuide ? 'Getting started' : 'Wiki'}
                </button>
                <button className={`tab-btn ${activeTab === 'thinking' ? 'active' : ''}`} onClick={() => setActiveTab('thinking')}>
                  ✦ Project Mind ({telemetry?.workers.length || 0})
                </button>
                <button className={`tab-btn ${activeTab === 'quotas' ? 'active' : ''}`} onClick={() => setActiveTab('quotas')}>
                  ⚡ Usage &amp; Quotas
                </button>
                <button className={`tab-btn ${activeTab === 'agents' ? 'active' : ''}`} onClick={() => setActiveTab('agents')}>
                  ⚙️ AGENTS.md
                </button>
              </nav>

              <div className="breadcrumb-bar">
                {activeProject ? (
                  <div className="folder-quick-row">
                    <button
                      className="mini-btn folder-chip"
                      onClick={() => window.omniTool.openPathInExplorer(activeProject.rootPath)}
                      title={`Project folder: ${activeProject.rootPath}`}
                    >
                      📁 Project
                    </button>
                    {!samePathLoose(projectWorkDir(activeProject), activeProject.rootPath) && (
                      <button
                        className="mini-btn folder-chip"
                        onClick={() => window.omniTool.openPathInExplorer(projectWorkDir(activeProject))}
                        title={`Work folder (chats start here): ${projectWorkDir(activeProject)}`}
                      >
                        📁 Work
                      </button>
                    )}
                    {(activeProject.linkedFolders || []).map((lf, idx) => (
                      <button
                        key={`${lf.path}-${idx}`}
                        className="mini-btn folder-chip"
                        onClick={() => window.omniTool.openPathInExplorer(lf.path)}
                        title={lf.path}
                      >
                        📁 {lf.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span>Select or create a project</span>
                )}
                {activeProject && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {docs?.projectSkills?.needsSync ? (
                      <button
                        className="mini-btn"
                        style={{ borderColor: 'var(--accent-claude)', color: 'var(--accent-claude)' }}
                        title={docs.projectSkills.summary}
                        onClick={async () => {
                          const res = await window.omniTool.syncProjectSkills(activeProject.id);
                          if (res.docs) setDocs(res.docs);
                          setStatusBanner(res.message);
                        }}
                      >
                        ⚠ Sync Project Skills
                      </button>
                    ) : docs?.projectSkills && docs.projectSkills.skillCount > 0 ? (
                      <span
                        style={{ fontSize: 11, color: 'var(--accent-codex)' }}
                        title={docs.projectSkills.summary}
                      >
                        ✓ {docs.projectSkills.skillCount} skills synced
                      </span>
                    ) : null}
                    <button
                      className="mini-btn"
                      onClick={async () => {
                        const updated = await window.omniTool.scaffoldProjectDocs(activeProject.id);
                        if (updated) setDocs(updated);
                      }}
                    >
                      Scaffold Missing Docs
                    </button>
                    <button
                      className="mini-btn"
                      onClick={async () => {
                        const refreshed = await window.omniTool.readDocs(activeProject.id);
                        if (refreshed) setDocs(refreshed);
                      }}
                    >
                      ↻ Reload Disk
                    </button>
                  </div>
                )}
              </div>

              <div className="tab-content">
                <UsageAlertBanner
                  alerts={(telemetry?.usageAlerts || []).filter((a) => !hiddenUsageAlerts.includes(a.key))}
                  onDismiss={(key) => setHiddenUsageAlerts((prev) => [...prev, key])}
                />
                {activeTab === 'wiki' && !showingGuide && docs && activeProject && docs.projectId === activeProject.id && (
                  <UnfinishedNotices
                    notes={docs.unfinishedNotes || []}
                    hasWikiConfig={Boolean(docs.wikiConfigPath)}
                    onDone={(note) => void handleNoteDone(note.fileName)}
                    onOpen={(note) => {
                      if (note.wikiUrl && wikiIndexUrl) {
                        const url = note.wikiUrl;
                        setWikiStack((prev) => {
                          if (prev.list[prev.idx] === url) return prev;
                          const list = [...prev.list.slice(0, prev.idx + 1), url];
                          return { list, idx: list.length - 1 };
                        });
                        navigateWiki(url);
                      } else {
                        void window.omniTool.openPathInExplorer(note.fullPath);
                      }
                    }}
                  />
                )}
                {/* TAB 0: PROJECT WIKI (<rootPath>/wiki/index.html via omnitool-file:). Kept mounted so the page survives tab switches. */}
                {wikiIndexUrl && wikiMountSrc && (
                  <div
                    className="y2k-card"
                    style={{
                      height: 'calc(100vh - 215px)',
                      display: activeTab === 'wiki' ? 'flex' : 'none',
                      flexDirection: 'column',
                      marginBottom: 0
                    }}
                  >
                    <div className="wiki-toolbar">
                      <button className="mini-btn" disabled={wikiStack.idx <= 0} onClick={() => wikiGo(-1)} title="Back">
                        ◀
                      </button>
                      <button
                        className="mini-btn"
                        disabled={wikiStack.idx >= wikiStack.list.length - 1}
                        onClick={() => wikiGo(1)}
                        title="Forward"
                      >
                        ▶
                      </button>
                      <button
                        className="mini-btn"
                        title="Wiki home (wiki/index.html)"
                        onClick={() => {
                          if (!wikiIndexUrl) return;
                          const home = wikiIndexUrl;
                          setWikiStack((prev) => {
                            if (prev.list[prev.idx] === home) return prev;
                            const list = [...prev.list.slice(0, prev.idx + 1), home];
                            return { list, idx: list.length - 1 };
                          });
                          navigateWiki(home);
                        }}
                      >
                        ⌂ Home
                      </button>
                      <button
                        className="mini-btn"
                        title="Reload this page"
                        onClick={() => wikiFrameRef.current?.contentWindow?.postMessage({ __omnitoolWikiCmd: 'reload' }, '*')}
                      >
                        ↻
                      </button>
                      <span className="wiki-location" title={wikiStack.list[wikiStack.idx] || ''}>
                        {wikiTitle ? `${wikiTitle} — ` : ''}
                        {(() => {
                          try {
                            if (showingGuide) return 'Getting started';
                            return decodeURIComponent(new URL(wikiStack.list[wikiStack.idx] || wikiIndexUrl).pathname).replace(/^\/(?=[A-Za-z]:)/, '');
                          } catch {
                            return '';
                          }
                        })()}
                      </span>
                      {guideForced && docs?.wikiIndexUrl && (
                        <button className="mini-btn" title="Back to this project's own wiki" onClick={() => setGuideForced(false)}>
                          Project wiki
                        </button>
                      )}
                      {!showingGuide && docs?.wikiConfigPath && (
                        <button className="mini-btn"
                          disabled={!docs.wikiBuildAvailable || Boolean(wikiBuild?.running) || !wikiEditable}
                          title={wikiEditable ? 'Review this article with Claude Sonnet before saving' : 'Open a Markdown article to update it'}
                          onClick={() => {
                            const page = currentWiki.current;
                            if (page && page.id === docs.projectId) setReviewPage({ projectId: page.id, href: page.href });
                          }}>
                          Update wiki page
                        </button>
                      )}
                      {!showingGuide && docs?.wikiConfigPath && (
                        <button
                          className="mini-btn"
                          disabled={Boolean(wikiBuild?.running) || !docs.wikiBuildAvailable}
                          title={
                            docs.wikiBuildAvailable
                              ? `Run the workspace-wiki builder with ${docs.wikiConfigPath}`
                              : 'The workspace-wiki skill was not found in the OmniTool repo'
                          }
                          onClick={() => void handleRebuildWiki()}
                        >
                          {wikiBuild?.running ? 'Building…' : '⟳ Rebuild wiki'}
                        </button>
                      )}
                      <button
                        className="mini-btn"
                        title="Open this page in the default web browser"
                        onClick={async () => {
                          const res = await window.omniTool.openWikiInBrowser(wikiStack.list[wikiStack.idx] || wikiIndexUrl!);
                          setStatusBanner(res.message);
                        }}
                      >
                        Open in browser ↗
                      </button>
                    </div>
                    {wikiBuild && !wikiBuild.running && (
                      <WikiBuildOutput build={wikiBuild} onClose={() => setWikiBuild(null)} />
                    )}
                    <iframe
                      key={showingGuide ? 'guide' : docs?.projectId || 'none'}
                      ref={wikiFrameRef}
                      title="Project Wiki"
                      // Own origin (omnitool-file://local), so allow-same-origin only lets the wiki's JS use
                      // localStorage/fetch for its own files; it cannot reach the OmniTool window.
                      sandbox="allow-scripts allow-same-origin allow-forms"
                      src={wikiMountSrc}
                      style={{
                        flex: 1,
                        width: '100%',
                        border: '1px solid var(--border-bevel)',
                        borderRadius: 8,
                        background: 'var(--bg-main)'
                      }}
                    />
                  </div>
                )}

                {activeTab === 'wiki' && !showingGuide && docs && !docs.wikiIndexUrl && docs.wikiConfigPath && (
                  <div className="y2k-card">
                    <div className="y2k-card-header">
                      <h3>No wiki built yet</h3>
                      <button
                        className="mini-btn"
                        disabled={Boolean(wikiBuild?.running) || !docs.wikiBuildAvailable}
                        onClick={() => void handleRebuildWiki()}
                      >
                        {wikiBuild?.running ? 'Building…' : '⟳ Build wiki'}
                      </button>
                    </div>
                    <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      This project has <code>{docs.wikiConfigPath}</code> but no <code>wiki/index.html</code> yet.
                      {docs.wikiBuildAvailable
                        ? ' Build it with the workspace-wiki skill.'
                        : ' The workspace-wiki skill was not found in the OmniTool repo, so it cannot be built from here.'}
                    </p>
                    {wikiBuild && !wikiBuild.running && (
                      <WikiBuildOutput build={wikiBuild} onClose={() => setWikiBuild(null)} />
                    )}
                  </div>
                )}

                {activeTab === 'wiki' && !showingGuide && !hasWikiTab && (
                  <div className="y2k-card">
                    <div className="y2k-card-header">
                      <h3>No wiki yet</h3>
                    </div>
                    <p style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {activeProject ? `${activeProject.name} has` : 'This project has'} no <code>wiki.config.json</code> yet.
                      Ask an agent in this project to make the wiki (the workspace-wiki skill); it builds it from the
                      project's Markdown pages and it shows up here.
                    </p>
                  </div>
                )}

                {/* TAB 3: PROJECT MIND & LIVE THINKING */}
                {activeTab === 'thinking' && thinkingViewMode === 'mind' && (
                  <ProjectMindView key={orderKey + (telemetry?.profileKey || "")}
                    projectName={activeProject?.name || 'OmniTool Project'}
                    projectRoot={activeProject?.workDir || activeProject?.rootPath || ''}
                    theme={(config.theme as string) === 'steam' ? 'antigravity' : config.theme}
                    settings={config.mind}
                    onSettings={(mind) => void updateConfig({ mind })}
                    onOpenChat={(vendor, sessionId, title) => handleLaunch(vendor, sessionId, false, title)}
                    onSwitchToCards={() => setThinkingViewMode('cards')}
                  />
                )}

                {activeTab === 'thinking' && thinkingViewMode === 'cards' && (
                  <>
                    <div className="y2k-card">
                      <div className="y2k-card-header">
                        <h3>Real-Time Fleet Throughput &amp; Active Model Breakdown</h3>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span className="vent-slits">
                            {telemetry?.totalTokPerSec ?? 0} tok/s • {telemetry?.totalTpm ?? 0} TPM
                          </span>
                          <button className="mini-btn" onClick={() => setThinkingViewMode('mind')}>
                            ✦ Mind View
                          </button>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                        {(telemetry?.modelTallies || []).map((m) => (
                          <span key={`${m.vendor}-${m.modelLabel}`} className={`tally-chip ${m.vendor}`}>
                            {m.totalCount}× {m.modelLabel} • {m.workingCount} working
                          </span>
                        ))}
                      </div>
                      <Oscilloscope values={telemetry?.sparklineHistory || []} />
                    </div>

                    <div className="grid-2">
                      {(telemetry?.workers || []).map((w) => (
                        <div key={`${w.vendor}-${w.id}`} className="y2k-card">
                          <div className="y2k-card-header">
                            <div style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
                              <span className={`vendor-tag ${w.vendor}`}>{w.vendor}</span>
                              <strong>{w.modelLabel}</strong>
                              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>({w.role} • {w.effort})</span>
                            </div>
                            <span style={{ fontFamily: 'Consolas, monospace', color: 'var(--accent-cyan)', fontWeight: 700 }}>
                              {w.tokPerSec} tok/s ({w.speedKind})
                            </span>
                          </div>

                          <div style={{ fontWeight: 700, marginBottom: 5 }}>{w.name}</div>
                          <div style={{ fontSize: 11.5, fontFamily: 'Consolas, monospace', color: 'var(--text-secondary)' }}>
                            Active step: {w.currentToolOrFile}
                          </div>

                          <div className="thinking-box">
                            <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 3 }}>
                              REASONING SOURCE: {w.thinkingSource.toUpperCase()}
                              {w.ttftMs ? ` • TTFT ${w.ttftMs}ms` : ''}
                            </div>
                            {w.thinkingText}
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              marginTop: 8,
                              fontSize: 11,
                              color: 'var(--text-muted)',
                              fontFamily: 'Consolas, monospace'
                            }}
                          >
                            <span>
                              In: {w.inputTokens.toLocaleString()} • Out: {w.outputTokens.toLocaleString()} • Think:{' '}
                              {w.thinkingTokens.toLocaleString()}
                            </span>
                            {w.contextUsed && w.contextMax ? (
                              <span>
                                Ctx: {Math.round((w.contextUsed / w.contextMax) * 100)}% ({Math.round(w.contextUsed / 1000)}k/
                                {Math.round(w.contextMax / 1000)}k)
                              </span>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {/* TAB 4: USAGE & QUOTAS */}
                {activeTab === 'quotas' && q && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                      <h2 style={{ fontSize: 16 }}>Multi-Agent 5-Hour &amp; Weekly Usage Limits</h2>
                      <button
                        className="deck-btn"
                        disabled={quotaRefreshing}
                        title="Refresh local readings and CLI usage. With no Claude Desktop profile this uses a small Claude CLI request."
                        onClick={async () => {
                          setQuotaRefreshing(true);
                          try {
                            setTelemetry(await window.omniTool.refreshQuotas());
                          } finally {
                            setQuotaRefreshing(false);
                          }
                        }}
                      >
                        {quotaRefreshing ? '↻ Refreshing…' : '↻ Refresh Quotas Now'}
                      </button>
                    </div>

                    <div className="grid-3">
                      <div className="y2k-card">
                        <div className="y2k-card-header">
                          <h3>Claude Code</h3>
                          <span className="vendor-tag claude">{q.claude.sourceNote.startsWith('Claude Desktop') ? 'Desktop' : 'CLI'}</span>
                        </div>
                        <QuotaBar window={q.claude.fiveHour} color="#f59e42" />
                        <QuotaBar window={q.claude.sevenDay} color="#f59e42" />
                        <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>{q.claude.sourceNote}</p>
                        <QuotaAge
                          at={q.claude.updatedAt}
                          staleAfterMin={15}
                          staleHint="This reading may be stale. Check usage in the signed-in app."
                        />
                      </div>

                      <div className="y2k-card">
                        <div className="y2k-card-header">
                          <h3>OpenAI Codex {q.codex.planType ? `(${q.codex.planType.toUpperCase()})` : ''}</h3>
                          <span className="vendor-tag codex">{q.codex.sourceNote.includes('CLI') ? 'CLI' : 'Chat log'}</span>
                        </div>
                        <QuotaBar window={q.codex.fiveHour} color="#22d3a6" />
                        <QuotaBar window={q.codex.weekly} color="#22d3a6" />
                        <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>{q.codex.sourceNote}</p>
                        <QuotaAge
                          at={q.codex.updatedAt}
                          staleAfterMin={15}
                          staleHint="It may be out of date: the Codex CLI has not answered lately; press Refresh Quotas Now."
                        />
                      </div>

                      <div className="y2k-card">
                        <div className="y2k-card-header">
                          <h3>Google Antigravity (Dual Pool)</h3>
                          <span className="vendor-tag antigravity">agy usage --json</span>
                        </div>
                        <QuotaBar window={q.antigravity.geminiFiveHour} color="#a970ff" />
                        <QuotaBar window={q.antigravity.geminiWeekly} color="#a970ff" />
                        <QuotaBar window={q.antigravity.externalFiveHour} color="#38e8ff" />
                        <QuotaBar window={q.antigravity.externalWeekly} color="#38e8ff" />
                        <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>{q.antigravity.sourceNote}</p>
                        <QuotaAge
                          at={q.antigravity.updatedAt}
                          staleAfterMin={5}
                          staleHint="agy has not answered lately; press Refresh Quotas Now."
                        />
                      </div>
                    </div>
                  </>
                )}

                {/* TAB 5: AGENTS.MD */}
                {activeTab === 'agents' && (
                  <div className="y2k-card">
                    <div className="y2k-card-header">
                      <h3>
                        {docs?.agentsMdPath || 'AGENTS.md'}{' '}
                        <span style={{ fontWeight: 400, fontSize: 11, color: 'var(--text-muted)' }}>
                          {docs?.agentsMdSource === 'workDir'
                            ? '(from the work folder — the project folder has no AGENTS.md)'
                            : docs?.agentsMdSource === 'root'
                              ? '(project folder)'
                              : '(not created yet)'}
                        </span>
                      </h3>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {!editingAgentsMd ? (
                          <button
                            className="mini-btn"
                            onClick={() => {
                              if (!docs || docs.projectId !== activeProject?.id) return;
                              setAgentsMdDraft(docs?.agentsMarkdown || '');
                              setRulesSource(docs);
                            }}
                          >
                            Edit AGENTS.md
                          </button>
                        ) : (
                          <>
                            <button
                              className="mini-btn"
                              onClick={async () => {
                                if (!rulesSource || activeProject?.id !== rulesSource.projectId) return;
                                try {
                                  const next = await window.omniTool.saveDocFile({
                                    projectId: rulesSource.projectId, file: rulesSource.agentsMdPath,
                                    original: rulesSource.agentsMarkdown, content: agentsMdDraft
                                  });
                                  setDocs(next);
                                  setRulesSource(null);
                                } catch (err) { setStatusBanner(String(err)); }
                              }}
                            >
                              Save AGENTS.md
                            </button>
                            <button className="mini-btn" onClick={() => setRulesSource(null)}>
                              Cancel
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {editingAgentsMd ? (
                      <textarea
                        className="editor-textarea"
                        value={agentsMdDraft}
                        onChange={(e) => setAgentsMdDraft(e.target.value)}
                      />
                    ) : (
                      <div
                        className="md-body"
                        onClick={async (e) => {
                          const a = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null;
                          if (!a) return;
                          // Never let a doc link navigate the OmniTool window itself
                          e.preventDefault();
                          const href = a.getAttribute('href') || '';
                          if (href.startsWith('#')) {
                            const target = e.currentTarget.querySelector(`[id="${CSS.escape(href.slice(1))}"]`);
                            target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            return;
                          }
                          const res = await window.omniTool.openWikiLink(href);
                          setStatusBanner(res.message);
                        }}
                        dangerouslySetInnerHTML={{
                          __html: renderMarkdownToHtml(docs?.agentsMarkdown || '# No AGENTS.md yet', {
                            baseUrl: docs?.agentsMdUrl
                          })
                        }}
                      />
                    )}
                  </div>
                )}
              </div>
            </main>
          )}

          {/* Native Installed Desktop App Dock Pane */}
          {(layoutMode === 'split' || layoutMode === 'chat') && (
            <section className={`embed-pane ${layoutMode === 'chat' ? 'full' : ''}`}>
              <div className="embed-toolbar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="tally-chip">Desktop Dock</span>
                  {(['claude', 'codex', 'antigravity'] as const).map((v) => (
                    <button
                      key={v}
                      className={`mini-btn ${dockStatus.vendor === v ? 'dock-active' : ''}`}
                      onClick={() => handleDockVendorOnly(v)}
                      title={`Dock installed ${v} desktop app window into this split pane`}
                    >
                      {v === 'claude' ? 'Claude' : v === 'codex' ? 'Codex' : 'Antigravity'}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  {dockStatus.vendor === 'antigravity' && activeProject && (
                    <button
                      className="mini-btn"
                      title={`Antigravity workspace guard: make sure Antigravity is set to ${projectWorkDir(activeProject)}. Click to copy path.`}
                      onClick={() => {
                        navigator.clipboard.writeText(projectWorkDir(activeProject));
                        setStatusBanner(`Copied work folder path (${projectWorkDir(activeProject)}) for Antigravity workspace.`);
                      }}
                    >
                      📋 {activeProject.name}
                    </button>
                  )}
                  {dockStatus.vendor && (
                    <button
                      className="mini-btn"
                      onClick={() => handleDockVendorOnly(dockStatus.vendor!)}
                      title="Re-align docked desktop window to this slot"
                    >
                      ↻ Sync
                    </button>
                  )}
                  <button
                    className="mini-btn"
                    onClick={() => handleUndockAndClose(false)}
                    title="Pop desktop app back out to its own independent window"
                  >
                    Pop Out ↗
                  </button>
                  <button
                    className="mini-btn"
                    onClick={() => handleUndockAndClose(true)}
                    title="Close split view and release docked window"
                  >
                    ✕
                  </button>
                </div>
              </div>
              <div ref={embedSlotRef} className="embed-slot">
                <div className="dock-placeholder">
                  <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-primary)', marginBottom: 6 }}>
                    Native Installed Desktop App Dock
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 14, maxWidth: 360 }}>
                    {dockStatus.message}
                  </div>
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                    <button className={`gel-btn gel-claude${launchInfo('claude').className}`} onClick={launchInfo('claude').onClick} title={launchInfo('claude').title}>
                      Launch &amp; Dock Claude
                    </button>
                    <button className={`gel-btn gel-codex${launchInfo('codex').className}`} onClick={launchInfo('codex').onClick} title={launchInfo('codex').title}>
                      Launch &amp; Dock Codex
                    </button>
                    <button className={`gel-btn gel-agy${launchInfo('antigravity').className}`} onClick={launchInfo('antigravity').onClick} title={launchInfo('antigravity').title}>
                      Launch &amp; Dock Antigravity
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      {reviewPage && activeProject?.id === reviewPage.projectId && (
        <WikiReview {...reviewPage} onClose={() => setReviewPage(null)} onSaved={(result) => {
          setReviewPage(null);
          setWikiBuild({ running: false, ...result });
          setStatusBanner(result.ok ? 'Page saved and wiki rebuilt.' : 'Markdown saved. Wiki rebuild failed. See the wiki output.');
        }} />
      )}
      {/* Cross-Agent Handoff Modal (Claude <-> Codex <-> Antigravity) */}
      {handoffSource && activeProject && (
        <div className="modal-backdrop" onClick={() => setHandoffSource(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: 6 }}>Cross-Agent Handoff</h2>
            <p style={{ color: 'var(--text-secondary)', marginBottom: 14, fontSize: 12 }}>
              Saves a handoff brief in the project folder (<code>.hub/handoffs/</code>, never the work folder)
              pointing at the rules, project plan and wiki, then opens a fresh chat in your
              target agent in <code>{projectWorkDir(activeProject)}</code>.
            </p>

            <div className="form-row">
              <label>Source Chat</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <span className={`vendor-tag ${handoffSource.vendor}`}>{handoffSource.vendor}</span>
                <strong>{handoffSource.title}</strong>
              </div>
            </div>

            <div className="form-row">
              <label>Hand off to</label>
              <div style={{ display: 'flex', gap: 8 }}>
                {(['claude', 'codex', 'antigravity'] as const).map((v) => (
                  <button
                    key={v}
                    className={`mini-btn ${handoffTarget === v ? 'dock-active' : ''}`}
                    style={{ flex: 1, padding: '7px 10px' }}
                    onClick={() => setHandoffTarget(v)}
                  >
                    {v === 'claude' ? 'Claude Desktop' : v === 'codex' ? 'Codex Desktop' : 'Antigravity Desktop'}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-row">
              <label>Optional Handoff Note (what should the next agent focus on?)</label>
              <textarea
                className="form-input"
                rows={3}
                placeholder="e.g. Review the latest changes and fix the remaining edge case..."
                value={handoffNote}
                onChange={(e) => setHandoffNote(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button className="mini-btn" onClick={() => setHandoffSource(null)}>
                Cancel
              </button>
              <button className="gel-btn gel-codex" onClick={handleConfirmHandoff}>
                Handoff &amp; Open {handoffTarget[0].toUpperCase() + handoffTarget.slice(1)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Project / Add Existing Folder Modal */}
      {showNewProjectModal && (
        <div className="modal-backdrop" onClick={() => setShowNewProjectModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: 12 }}>New Project or Existing Folder</h2>
            <div className="seg-row">
              <button
                className={`mini-btn ${newProjMode === 'new' ? 'dock-active' : ''}`}
                style={{ flex: 1, padding: '7px 10px' }}
                onClick={() => setNewProjMode('new')}
              >
                New project (folder under projects root)
              </button>
              <button
                className={`mini-btn ${newProjMode === 'existing' ? 'dock-active' : ''}`}
                style={{ flex: 1, padding: '7px 10px' }}
                onClick={() => setNewProjMode('existing')}
              >
                Add existing folder
              </button>
            </div>

            {newProjMode === 'new' ? (
              <>
                <div className="form-row">
                  <label>Project Name (becomes the folder name)</label>
                  <input
                    className="form-input"
                    autoFocus
                    placeholder="MyGame"
                    value={newProjName}
                    onChange={(e) => setNewProjName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleCreateNamedProject();
                    }}
                  />
                </div>
                <div className="form-row">
                  <label>Projects Root</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="form-input"
                      placeholder="Pick the folder that holds all your OmniTool projects"
                      value={newProjRoot}
                      onChange={(e) => setNewProjRoot(e.target.value)}
                    />
                    <button
                      className="deck-btn"
                      onClick={async () => {
                        const picked = await window.omniTool.pickFolder('Select Projects Root Folder');
                        if (picked) setNewProjRoot(picked);
                      }}
                    >
                      Browse…
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, fontFamily: 'Consolas, monospace' }}>
                    {newProjRoot.trim() && newProjName.trim()
                      ? `Creates ${joinPath(newProjRoot.trim(), newProjName.trim())}`
                      : 'The new folder is created inside the projects root.'}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="form-row">
                  <label>Project Folder (stored in the local config only)</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="form-input"
                      placeholder="Select or paste folder path..."
                      value={newProjPath}
                      onChange={(e) => setNewProjPath(e.target.value)}
                    />
                    <button
                      className="deck-btn"
                      onClick={async () => {
                        const picked = await window.omniTool.pickFolder('Select Project Folder');
                        if (picked) {
                          setNewProjPath(picked);
                          if (!newProjName) {
                            setNewProjName(picked.split(/[\\/]/).filter(Boolean).pop() || '');
                          }
                        }
                      }}
                    >
                      Browse…
                    </button>
                  </div>
                </div>
                <div className="form-row">
                  <label>Display Name</label>
                  <input
                    className="form-input"
                    placeholder="My Game / SaaS Backend"
                    value={newProjName}
                    onChange={(e) => setNewProjName(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="form-row">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={newProjScaffold}
                  onChange={(e) => setNewProjScaffold(e.target.checked)}
                />
                <span>
                  Create missing <code>docs/Workspace Board.html</code>, <code>AGENTS.md</code> and <code>CLAUDE.md</code>{' '}
                  in the project folder (never overwrites existing files)
                </span>
              </label>
            </div>
            <p style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Chats start in the project folder. If the real work happens in another folder (its own git repo), set
              a work folder and linked folders afterwards with <b>⚙ Project</b>.
            </p>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="mini-btn" onClick={() => setShowNewProjectModal(false)}>
                Cancel
              </button>
              {newProjMode === 'new' ? (
                <button className="gel-btn gel-codex" onClick={() => void handleCreateNamedProject()}>
                  Create &amp; Switch to Project
                </button>
              ) : (
                <button
                  className="gel-btn gel-codex"
                  onClick={() => handleCreateOrImportProject(newProjPath, newProjName, newProjScaffold)}
                >
                  Add &amp; Switch to Project
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Project Settings Modal: name, work folder, linked folders */}
      {projSettingsDraft && (
        <div className="modal-backdrop" onClick={() => setProjSettingsDraft(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: 12 }}>Project Settings — {projSettingsDraft.name}</h2>
            <div className="form-row">
              <label>Display Name</label>
              <input
                className="form-input"
                value={projSettingsDraft.name}
                onChange={(e) => setProjSettingsDraft({ ...projSettingsDraft, name: e.target.value })}
              />
            </div>
            <div className="form-row">
              <label>Icon (shown before the name in the project picker)</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
                {PROJECT_ICONS.map((ic) => (
                  <button
                    key={ic}
                    className={`mini-btn${projSettingsDraft.icon === ic ? ' active' : ''}`}
                    style={{ fontSize: 16, minWidth: 32, outline: projSettingsDraft.icon === ic ? '2px solid var(--accent)' : undefined }}
                    onClick={() => setProjSettingsDraft({ ...projSettingsDraft, icon: ic })}
                    title={ic}
                  >
                    {ic}
                  </button>
                ))}
                <input
                  className="form-input"
                  style={{ width: 90 }}
                  placeholder="any emoji"
                  value={projSettingsDraft.icon || ''}
                  onChange={(e) => setProjSettingsDraft({ ...projSettingsDraft, icon: e.target.value })}
                  title="Type or paste any emoji (Win + . opens the emoji panel)"
                />
                {projSettingsDraft.icon && (
                  <button className="mini-btn" onClick={() => setProjSettingsDraft({ ...projSettingsDraft, icon: '' })}>
                    No icon
                  </button>
                )}
              </div>
            </div>
            <div className="form-row">
              <label>Project Folder (docs, wiki/, handoffs, starter files)</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="form-input"
                  value={projSettingsDraft.rootPath}
                  onChange={(e) => setProjSettingsDraft({ ...projSettingsDraft, rootPath: e.target.value })}
                />
                <button
                  className="deck-btn"
                  onClick={async () => {
                    const picked = await window.omniTool.pickFolder('Select Project Folder');
                    if (picked) setProjSettingsDraft({ ...projSettingsDraft, rootPath: picked });
                  }}
                >
                  Browse…
                </button>
              </div>
            </div>
            <div className="form-row">
              <label>Work Folder (where chats start; leave empty = project folder)</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="form-input"
                  placeholder={projSettingsDraft.rootPath}
                  value={projSettingsDraft.workDir || ''}
                  onChange={(e) => setProjSettingsDraft({ ...projSettingsDraft, workDir: e.target.value })}
                />
                <button
                  className="deck-btn"
                  onClick={async () => {
                    const picked = await window.omniTool.pickFolder('Select Work Folder (chats start here)');
                    if (picked) setProjSettingsDraft({ ...projSettingsDraft, workDir: picked });
                  }}
                >
                  Browse…
                </button>
                {(projSettingsDraft.workDir || '').trim() && (
                  <button className="mini-btn" onClick={() => setProjSettingsDraft({ ...projSettingsDraft, workDir: '' })}>
                    Clear
                  </button>
                )}
              </div>
            </div>
            <div className="form-row">
              <label>Linked Folders (quick "open in Explorer" buttons; wiki links may open files inside them)</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(projSettingsDraft.linkedFolders || []).map((lf, idx) => (
                  <div key={idx} style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="form-input"
                      style={{ maxWidth: 140 }}
                      placeholder="Label"
                      value={lf.label}
                      onChange={(e) => updateDraftLinked(idx, { label: e.target.value })}
                    />
                    <input
                      className="form-input"
                      placeholder="Folder path"
                      value={lf.path}
                      onChange={(e) => updateDraftLinked(idx, { path: e.target.value })}
                    />
                    <button
                      className="deck-btn"
                      onClick={async () => {
                        const picked = await window.omniTool.pickFolder('Select Linked Folder');
                        if (picked) {
                          updateDraftLinked(idx, {
                            path: picked,
                            label: lf.label || picked.split(/[\\/]/).filter(Boolean).pop() || ''
                          });
                        }
                      }}
                    >
                      Browse…
                    </button>
                    <button
                      className="icon-mini-btn danger"
                      title="Remove this link (the folder itself is untouched)"
                      onClick={() =>
                        setProjSettingsDraft({
                          ...projSettingsDraft,
                          linkedFolders: (projSettingsDraft.linkedFolders || []).filter((_x, k) => k !== idx)
                        })
                      }
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <div>
                  <button
                    className="mini-btn"
                    onClick={() =>
                      setProjSettingsDraft({
                        ...projSettingsDraft,
                        linkedFolders: [...(projSettingsDraft.linkedFolders || []), { label: '', path: '' }]
                      })
                    }
                  >
                    + Add linked folder
                  </button>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="mini-btn" onClick={() => setProjSettingsDraft(null)}>
                Cancel
              </button>
              <button className="gel-btn gel-codex" onClick={() => void handleSaveProjectSettings()}>
                Save Project Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* First-Run / SETUP.md & Dynamic Paths Modal */}
      {updatesOpen && (
        <div className="modal-backdrop">
          <div className="modal-panel setup-check" role="dialog" aria-modal="true" aria-label="OmniTool updates">
            <div className="setup-check-head">
              <h2>OmniTool updates</h2>
              <button className="icon-mini-btn" aria-label="Close updates" disabled={updateBusy.startsWith('Waiting')} onClick={() => setUpdatesOpen(false)}>✕</button>
            </div>
            <p>Current version · {__APP_VERSION__}</p>
            <p role="status">{updateBusy || update?.error || (update?.version ? 'Available · ' + update.version : 'You’re up to date.')}</p>
            {update?.version && <pre className="update-notes">{update.notes || 'No release notes.'}</pre>}
            {update?.version && !update.installed && <p>Open Releases to download a portable copy or the Windows installer.</p>}
            <div className="setup-check-actions">
              <button className="mini-btn" onClick={() => void window.omniTool.openReleases()}>Open Releases</button>
              <button className="mini-btn" disabled={!!updateBusy} onClick={() => void checkUpdate()}>Check for updates</button>
              {update?.installed && update.version &&
                <button className="gel-btn gel-codex" disabled={!!updateBusy} onClick={() => void installUpdate(update)}>Update and restart</button>}
            </div>
          </div>
        </div>
      )}
      {showSetupCheck && (
        <SetupCheck
          checks={checks}
          healthError={healthError}
          onVerify={checkHealth}
          env={env}
          guide={guide}
          agentStart={agentStart}
          projectsRoot={config.projectsRoot || ''}
          projectCount={config.projects.length}
          demo={Boolean(config.demoTelemetry)}
          onOpenGuide={openGuidePage}
          onRefresh={() => { void checkHealth(); setEnv(null); window.omniTool.discoverEnvironment().then(setEnv); }}
          onSetupPaths={() => { setShowSetupCheck(false); setShowSetupModal(true); }}
          onClose={() => { setShowSetupCheck(false); if (!config.projects.length) setShowSetupModal(true); }}
        />
      )}

      {showSetupModal && (
        <div className="modal-backdrop" onClick={() => setShowSetupModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: 6 }}>OmniTool — Dynamic Environment &amp; SETUP.md Bootstrap</h2>
            <p style={{ color: 'var(--text-secondary)', marginBottom: 14, fontSize: 12 }}>
              Zero paths are hardcoded. Either run <code>Read SETUP.md and initialize OmniTool</code> in Claude,
              Codex, or Antigravity, or review auto-detected paths and one-click import your recent workspaces below.
            </p>

            <div className="y2k-card">
              <div className="y2k-card-header">
                <h3>Auto-Discovered Local Agents</h3>
                <button
                  className="mini-btn"
                  onClick={async () => {
                    const refreshed = await window.omniTool.discoverEnvironment();
                    setEnv(refreshed);
                  }}
                >
                  ↻ Re-Scan OS
                </button>
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.7, fontFamily: 'Consolas, monospace' }}>
                <div>
                  <b>Claude:</b> {env?.claude.protocolRegistered ? 'claude:// Deep Link Ready' : 'No claude://'}{' '}
                  • CLI: {env?.claude.binary || 'not found'}
                </div>
                <div>
                  <b>Codex:</b> {env?.codex.protocolRegistered ? 'codex:// Deep Link Ready' : 'No codex://'}{' '}
                  • DB: {env?.codex.stateDb || 'not found'}
                </div>
                <div>
                  <b>Antigravity:</b>{' '}
                  {env?.antigravity.protocolRegistered ? 'antigravity:// Desktop Ready' : 'No antigravity://'}{' '}
                  • CLI: {env?.antigravity.binary || 'not found'}
                </div>
              </div>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, fontSize: 12.5, color: 'var(--text-primary)' }}>
                <input
                  type="checkbox"
                  checked={config.launchAgentsOnStart !== false}
                  onChange={(e) => setConfig({ ...config, launchAgentsOnStart: e.target.checked })}
                />
                Start agent apps with OmniTool
                <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                  (desktop apps only; one already running is left alone; parked behind OmniTool)
                </span>
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, fontSize: 12.5, color: 'var(--text-primary)' }}>
                <input
                  type="checkbox"
                  checked={Boolean(config.antigravityTurboPermissions)}
                  onChange={(e) => setConfig({ ...config, antigravityTurboPermissions: e.target.checked })}
                />
                Force Antigravity full command permissions (Turbo)
                <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                  (sets docked Antigravity preset to Turbo — run all commands without restrictions, and passes --dangerously-skip-permissions to agy CLI)
                </span>
              </label>
            </div>

            <div className="y2k-card">
              <div className="y2k-card-header">
                <h3>Projects Root (one folder per project)</h3>
                {config.projectsRoot && (
                  <button className="mini-btn" onClick={() => window.omniTool.openPathInExplorer(config.projectsRoot!)}>
                    Open Folder ↗
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="form-input"
                  placeholder={env?.projectsRootSuggested || 'Pick the folder that holds all your OmniTool projects'}
                  value={config.projectsRoot || ''}
                  onChange={(e) => setConfig({ ...config, projectsRoot: e.target.value })}
                />
                <button
                  className="deck-btn"
                  onClick={async () => {
                    const picked = await window.omniTool.pickFolder('Select Projects Root Folder');
                    if (picked) setConfig({ ...config, projectsRoot: picked });
                  }}
                >
                  Browse…
                </button>
              </div>
              {!config.projectsRoot && env?.projectsRootSuggested && (
                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-secondary)' }}>
                  Suggested (folder that holds OmniTool): <code>{env.projectsRootSuggested}</code>{' '}
                  <button className="mini-btn" onClick={() => setConfig({ ...config, projectsRoot: env.projectsRootSuggested! })}>
                    Use
                  </button>
                </div>
              )}
            </div>

            <div className="y2k-card">
              <div className="y2k-card-header">
                <h3>OmniTool &amp; Global Skills (one link per skill in ~/.claude/skills &amp; ~/.agents/skills)</h3>
                <button
                  className="mini-btn"
                  onClick={() => {
                    const dir = config.globalSkillsDir || env?.globalSkillsSuggested || '';
                    if (dir) window.omniTool.openPathInExplorer(dir);
                  }}
                  title="Open the shared global skills folder in Explorer"
                >
                  Open Folder ↗
                </button>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 8, lineHeight: 1.6 }}>
                Every skill folder (with a <code>SKILL.md</code>) in OmniTool's own <code>.claude/skills</code> and in the
                global folder gets its own link in Claude's and Codex/Antigravity's skills folders, so every project's
                chats see them. Your other skills there, Claude's <code>synced/</code> and{' '}
                <code>.trash/</code> are never touched. Leave the field empty to use{' '}
                <code>&lt;projects root&gt;\Global skills</code>.
                {env && (
                  <div style={{ fontFamily: 'Consolas, monospace' }}>
                    Status: {env.globalSkillsLinked.skillCount || 0} skill(s) (OmniTool + global; global folder:{' '}
                    {env.globalSkillsSuggested || 'not set'}) — Claude{' '}
                    {env.globalSkillsLinked.claudeLinked ? '✓' : '✗'}, Codex/Antigravity{' '}
                    {env.globalSkillsLinked.agentsLinked ? '✓' : '✗'}
                    {env.globalSkillsLinked.issues ? ` — ${env.globalSkillsLinked.issues} to check` : ''}
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="form-input"
                  placeholder={
                    config.projectsRoot ? joinPath(config.projectsRoot, 'Global skills') : env?.globalSkillsSuggested || ''
                  }
                  value={config.globalSkillsDir}
                  onChange={(e) => setConfig({ ...config, globalSkillsDir: e.target.value })}
                />
                <button
                  className="deck-btn"
                  onClick={async () => {
                    const picked = await window.omniTool.pickFolder('Select Global Shared Skills Folder');
                    if (picked) setConfig({ ...config, globalSkillsDir: picked });
                  }}
                >
                  Browse…
                </button>
                <button className="gel-btn gel-claude" onClick={() => void handleLinkGlobalSkills(false)}>
                  Save &amp; Link Skills
                </button>
              </div>
              {skillsReport && (
                <>
                  <div className="skills-result-list">
                    {skillsReport.details.map((d, k) => (
                      <div key={`d-${k}`}>{d}</div>
                    ))}
                    {(
                      [
                        ['omnitool', 'OmniTool skills', skillsReport.omnitoolSkillNames, skillsReport.omnitoolSkillsDir],
                        ['global', 'Global skills', skillsReport.skillNames, skillsReport.globalDir]
                      ] as const
                    ).map(([group, label, names, dir]) => (
                      <div key={group} style={{ marginTop: 6 }}>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                          {label} ({names.length}){dir ? ` — ${dir}` : ' — not found'}
                        </div>
                        {names.length > 0 && <div>{names.join(', ')}</div>}
                        {skillsReport.items
                          .filter((it) => it.group === group && it.status !== 'ok')
                          .map((it, k) => (
                            <div key={`${group}-${k}`} className={SKILL_STATUS_CLASS[it.status] || ''}>
                              [{it.location === 'claude' ? 'Claude' : 'Codex/Agy'}] {it.skill}: {it.status} — {it.detail}
                            </div>
                          ))}
                      </div>
                    ))}
                    {skillsReport.items.length > 0 && skillsReport.items.every((it) => it.status === 'ok') && (
                      <div className="st-ok">All links already correct.</div>
                    )}
                  </div>
                  {skillsReport.conflicts > 0 && (
                    <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
                      <span style={{ color: 'var(--accent-claude)' }}>
                        {skillsReport.conflicts} same-named link(s) point to another folder.
                      </span>
                      <button className="mini-btn" onClick={() => void handleLinkGlobalSkills(true)}>
                        Repoint them to the global folder
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {config.projects.length > 0 && (
              <div className="y2k-card">
                <div className="y2k-card-header">
                  <h3>Configured Projects ({config.projects.length})</h3>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
                  {config.projects.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 11.5,
                        fontFamily: 'Consolas, monospace',
                        background: 'var(--bg-card-inner)',
                        padding: '5px 9px',
                        borderRadius: 6
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        <b>{p.name}</b> — {p.rootPath}
                        {p.workDir && !samePathLoose(p.workDir, p.rootPath) ? ` (work: ${p.workDir})` : ''}
                      </span>
                      <button
                        className="icon-mini-btn danger"
                        title="Remove project from OmniTool list (does not delete files)"
                        onClick={() => handleRemoveProject(p.id, p.name)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(env?.candidateProjectPaths || []).length > 0 && (
              <div className="y2k-card">
                <div className="y2k-card-header">
                  <h3>Discovered Recent Workspaces (One-Click Import)</h3>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 170, overflowY: 'auto' }}>
                  {env!.candidateProjectPaths.map((p) => {
                    const already = config.projects.some(
                      (x) => samePathLoose(x.rootPath, p) || samePathLoose(projectWorkDir(x), p)
                    );
                    return (
                      <div
                        key={p}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: 11.5,
                          fontFamily: 'Consolas, monospace',
                          background: 'var(--bg-card-inner)',
                          padding: '5px 9px',
                          borderRadius: 6
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p}</span>
                        <button
                          className="mini-btn"
                          disabled={already}
                          onClick={() => handleCreateOrImportProject(p, undefined, true)}
                        >
                          {already ? 'Added ✓' : '+ Import'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14 }}>
              <button
                className="deck-btn"
                onClick={() => {
                  navigator.clipboard.writeText('Read SETUP.md and initialize OmniTool on this machine.');
                  setStatusBanner('Copied SETUP.md bootstrap prompt to clipboard!');
                }}
              >
                Copy SETUP.md Agent Prompt
              </button>
              <button
                className="gel-btn gel-codex"
                onClick={async () => {
                  await updateConfig(config);
                  setShowSetupModal(false);
                }}
              >
                Done &amp; Save Config
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function WikiBuildOutput({
  build,
  onClose
}: {
  build: { ok?: boolean; output: string };
  onClose: () => void;
}) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
        <strong style={{ color: build.ok ? 'var(--accent-codex)' : '#ff5c77' }}>
          {build.ok ? 'Wiki build finished' : 'Wiki build failed'}
        </strong>
        <button className="mini-btn" onClick={onClose}>
          Hide output
        </button>
      </div>
      <pre className="skills-result-list" style={{ whiteSpace: 'pre-wrap', maxHeight: 160 }}>
        {build.output || '(no output)'}
      </pre>
    </div>
  );
}

function QuotaBar({
  window: w,
  color
}: {
  window: { label: string; usedPercent: number; resetsAtIso: string | null; available: boolean; resetPassed?: boolean };
  color: string;
}) {
  const pct = Math.max(0, Math.min(100, w.usedPercent));
  const barColor = pct >= 85 ? '#ff5c77' : color;
  return (
    <div className="quota-meter">
      <div className="quota-meter-top">
        <span>{w.label}</span>
        <strong style={{ fontFamily: 'Consolas, monospace' }}>
          {w.resetPassed ? 'Awaiting update' : !w.available ? 'N/A' : `${pct}% used`}
        </strong>
      </div>
      <div className="quota-track">
        <div className="quota-fill" style={{ width: `${pct}%`, background: barColor }} />
      </div>
      {w.resetsAtIso && (
        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
          {w.resetPassed
            ? `Reset at ${new Date(w.resetsAtIso).toLocaleString()}; no newer reading yet`
            : `Resets: ${new Date(w.resetsAtIso).toLocaleString()}`}
        </div>
      )}
    </div>
  );
}

/** When a vendor's usage reading was taken, and a warning when it is old. */
function QuotaAge({ at, staleAfterMin, staleHint }: { at: number | null; staleAfterMin: number; staleHint: string }) {
  if (!at) return <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>No reading yet.</p>;
  const mins = Math.max(0, Math.floor((Date.now() - at) / 60_000));
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ${mins % 60} min ago`;
  const stale = mins >= staleAfterMin;
  return (
    <p style={{ fontSize: 11, color: stale ? '#ffb347' : 'var(--text-muted)', marginTop: 4 }}>
      Reading taken {new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ({ago}).
      {stale ? ` ${staleHint}` : ''}
    </p>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(50, ...values);
  const w = 78;
  const h = 22;
  const pts = values
    .map((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * w;
      const y = h - (v / max) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg width={w} height={h} style={{ background: 'var(--bg-card-inner)', borderRadius: 4, border: '1px solid var(--border-bevel)' }}>
      <polyline fill="none" stroke="var(--accent-cyan)" strokeWidth="1.8" points={pts} />
    </svg>
  );
}

function Oscilloscope({ values }: { values: number[] }) {
  const max = Math.max(80, ...values);
  const w = 760;
  const h = 84;
  const pts = values
    .map((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * w;
      const y = h - (v / max) * (h - 14) - 7;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      style={{
        width: '100%',
        height: 84,
        background: 'var(--bg-card-inner)',
        border: '1px solid var(--border-bevel)',
        borderRadius: 8
      }}
    >
      <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="var(--border-bevel)" strokeDasharray="4 4" />
      <polyline fill="none" stroke="var(--accent-cyan)" strokeWidth="2.4" points={pts} />
    </svg>
  );
}
