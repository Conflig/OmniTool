import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  DiscoveredEnvironment,
  DockStatus,
  HubConfig,
  ProjectDocsPayload,
  TelemetrySnapshot,
  ThemeId,
  VendorId
} from '@shared/types';
import { renderMarkdownToHtml } from './utils/markdown';
import ProjectMindView from './components/ProjectMindView';

type ActiveTab = 'board' | 'thinking' | 'quotas' | 'agents';
type LayoutMode = 'workspace' | 'split' | 'chat';

function buildBoardThemeCss(theme: ThemeId): string {
  if (theme === 'antigravity') {
    return `
      :root {
        --bg: #0b0b0c !important; --surface: #121215 !important; --surface-2: #18181c !important;
        --card: #121215 !important; --card-2: #16161a !important; --border: #232329 !important;
        --cyan: #e4e4e7 !important; --accent: #e4e4e7 !important; --text: #ececef !important;
        --muted: #8e8e96 !important; --amber: #e89b54 !important; --emerald: #34c78a !important;
      }
      body { background: #0b0b0c !important; color: #ececef !important; font-family: 'Segoe UI', Inter, system-ui, sans-serif !important; }
      header { border-bottom: 1px solid #1f1f24 !important; }
      .badge { background: #18181c !important; border: 1px solid #2a2a31 !important; color: #a1a1aa !important; border-radius: 6px !important; }
      .card, section.card { background: #121215 !important; border: 1px solid #222227 !important; border-radius: 10px !important; box-shadow: none !important; }
      .card h2 { color: #ececef !important; text-transform: none !important; letter-spacing: 0 !important; font-weight: 600 !important; }
      .module, .link-item { background: #17171b !important; border: 1px solid #26262d !important; border-radius: 8px !important; }
      .thumb, figure.thumb { background: #141418 !important; border-color: #27272e !important; color: #8e8e96 !important; }
      code { background: #1a1a1f !important; color: #d4d4d8 !important; }
      a { color: #d4d4d8 !important; }
      ::-webkit-scrollbar { width: 6px; height: 6px; }
      ::-webkit-scrollbar-track { background: transparent; }
      ::-webkit-scrollbar-thumb { background: #27272e; border-radius: 999px; }
    `;
  }
  if (theme === 'vista') {
    return `
      :root {
        --bg: #eef7fc !important; --surface: #ffffff !important; --surface-2: #f2f8fc !important;
        --card: #ffffff !important; --card-2: #f5fafd !important; --border: #98b9ce !important;
        --cyan: #0b5d94 !important; --accent: #0b5d94 !important; --text: #142634 !important;
        --muted: #456275 !important; --amber: #d97514 !important; --emerald: #1c9665 !important;
      }
      body {
        background:
          radial-gradient(ellipse 90% 55% at 80% 90%, rgba(178, 245, 96, 0.35) 0%, transparent 68%),
          linear-gradient(155deg, #d7f0f7 0%, #eef9fc 48%, #e2f6ea 100%) !important;
        color: #142634 !important;
      }
      header {
        background: linear-gradient(90deg, #0b3c69 0%, #16658a 60%, #2a92a8 100%) !important;
        color: #ffffff !important;
        padding: 14px 18px !important;
        margin: -20px -20px 18px -20px !important;
        border-bottom: 3px solid #e88b1a !important;
      }
      header h1 { color: #ffffff !important; text-shadow: 0 1px 2px rgba(0,0,0,0.4) !important; }
      header p, header .subtitle { color: #d9f1fa !important; }
      .badge {
        background: linear-gradient(180deg, rgba(255,255,255,0.3) 0%, rgba(255,255,255,0.12) 50%, rgba(0,0,0,0.12) 100%) !important;
        border: 1px solid rgba(255,255,255,0.65) !important;
        color: #ffffff !important;
        border-radius: 4px !important;
      }
      .card, section.card {
        background: #ffffff !important;
        border: 1px solid #8eb3c9 !important;
        border-radius: 6px !important;
        box-shadow: 0 4px 14px rgba(10, 48, 68, 0.14), inset 0 1px 0 #ffffff !important;
      }
      .card h2 {
        color: #0b4a78 !important;
        border-bottom: 1px solid #d5e6f0 !important;
        padding-bottom: 6px !important;
        text-transform: none !important;
      }
      .module, .link-item {
        background: linear-gradient(180deg, #fafdff 0%, #eaf4fa 100%) !important;
        border: 1px solid #b4cfe0 !important;
        border-radius: 4px !important;
        color: #142634 !important;
      }
      .module strong, .link-item strong { color: #0b3c69 !important; }
      .module:hover, .link-item:hover {
        background: linear-gradient(180deg, #f0f9ff 0%, #d4ecff 50%, #c1e3fc 51%, #ddf1ff 100%) !important;
        border-color: #62a7dc !important;
      }
      .thumb, figure.thumb { background: #f4f9fc !important; border-color: #9ab9cc !important; color: #395568 !important; }
      code { background: #e6f2fa !important; color: #0b4a78 !important; }
      a { color: #0b66b2 !important; }
    `;
  }
  if (theme === 'y2k-ice') {
    return `
      :root {
        --bg: #e5edf7 !important; --surface: #ffffff !important; --surface-2: #edf3fb !important;
        --card: #ffffff !important; --card-2: #f4f8fd !important; --border: #9cb2cc !important;
        --cyan: #0077cc !important; --accent: #0077cc !important; --text: #102033 !important;
        --muted: #425a75 !important; --amber: #d97514 !important; --emerald: #0f9d78 !important;
      }
      body { background: linear-gradient(180deg, #eef4fb 0%, #dce6f2 100%) !important; color: #102033 !important; }
      .card, section.card { background: linear-gradient(180deg, #ffffff 0%, #edf3fb 100%) !important; border-color: #9cb2cc !important; box-shadow: inset 0 1px 0 #fff, 0 4px 12px rgba(25,52,84,0.12) !important; }
      .card h2 { color: #0066b3 !important; }
      .module, .link-item { background: #e8f0f9 !important; border-color: #aec2d9 !important; }
      .module strong, .link-item strong { color: #0f2136 !important; }
      .thumb, figure.thumb { background: #e3ecf6 !important; border-color: #9cb2cc !important; color: #374e68 !important; }
      code { background: #dce7f4 !important; color: #005fa3 !important; }
    `;
  }
  if (theme === 'dark-slate') {
    return `
      :root {
        --bg: #0d1017 !important; --surface: #151a24 !important; --surface-2: #10141d !important;
        --card: #151a24 !important; --card-2: #181e2a !important; --border: #263042 !important;
        --cyan: #4ea8ff !important; --accent: #4ea8ff !important; --text: #eef2f8 !important;
        --muted: #9aa7bd !important; --amber: #f0943e !important; --emerald: #24c89c !important;
      }
      body { background: #0d1017 !important; color: #eef2f8 !important; }
      .card, section.card { background: #151a24 !important; border-color: #263042 !important; box-shadow: 0 4px 14px rgba(0,0,0,0.32) !important; }
      .module, .link-item { background: #10141d !important; border-color: #253044 !important; }
      .thumb, figure.thumb { background: #10141d !important; border-color: #263042 !important; }
    `;
  }
  // y2k-chrome
  return `
    :root {
      --bg: #0c141f !important; --surface: #131f2f !important; --surface-2: #0b121c !important;
      --card: #131f2f !important; --card-2: #182638 !important; --border: #355070 !important;
      --cyan: #38e8ff !important; --accent: #38e8ff !important; --text: #ecf4ff !important;
      --muted: #9cb3ce !important; --amber: #f59e42 !important; --emerald: #22d3a6 !important;
    }
    body { background: radial-gradient(circle at top right, #16263a 0%, #0c141f 62%) !important; color: #ecf4ff !important; }
    .card, section.card { background: linear-gradient(180deg, #182638 0%, #111b29 100%) !important; border-color: #355070 !important; }
  `;
}

function enhanceWorkspaceBoardHtml(rawHtml: string, theme: ThemeId): string {
  const html = rawHtml || '';
  const themeStyle = `<style id="omnitool-live-theme">${buildBoardThemeCss(theme)}</style>`;
  const bridgeScript = `<script>
document.addEventListener('click', function(ev) {
  var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
  if (!a) return;
  var href = a.getAttribute('href');
  if (!href || href.startsWith('#')) return;
  ev.preventDefault();
  window.parent.postMessage({ type: 'omnitool-open-link', href: href }, '*');
}, true);
</script>`;
  let out = html;
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${themeStyle}\n</head>`);
  } else {
    out = `${themeStyle}\n${out}`;
  }
  if (/<\/body>/i.test(out)) {
    return out.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
  }
  return `${out}\n${bridgeScript}`;
}

export default function App() {
  const [config, setConfig] = useState<HubConfig | null>(null);
  const [env, setEnv] = useState<DiscoveredEnvironment | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [docs, setDocs] = useState<ProjectDocsPayload | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('board');
  const [thinkingViewMode, setThinkingViewMode] = useState<'mind' | 'cards'>('mind');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('workspace');
  const [vendorFilter, setVendorFilter] = useState<'all' | VendorId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusBanner, setStatusBanner] = useState<string>('');

  // Editors
  const [editingAgentsMd, setEditingAgentsMd] = useState(false);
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

  const anyModalOpen = showSetupModal || showNewProjectModal || Boolean(handoffSource);

  useEffect(() => {
    window.omniTool.init().then((res) => {
      setConfig(res.config);
      setEnv(res.environment);
      setTelemetry(res.telemetry);
      if (res.isFirstRun || res.config.projects.length === 0) {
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
    window.omniTool.getDockStatus().then(setDockStatus).catch(() => {});
    return () => {
      unsubTelemetry();
      unsubDock();
      unsubDocs();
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
    setTelemetry(saved.telemetry);
  };

  // Handle clicks on file/URL links inside the Workspace Board HTML iframe
  useEffect(() => {
    const onMessage = async (ev: MessageEvent) => {
      if (ev.data?.type === 'omnitool-open-link' && typeof ev.data.href === 'string' && activeProject) {
        const res = await window.omniTool.openDocLink({
          projectRoot: activeProject.rootPath,
          href: ev.data.href
        });
        setStatusBanner(res.message);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeProject]);

  const handleSelectProject = async (projectId: string) => {
    setSelectedSessionKey(null);
    await updateConfig({ activeProjectId: projectId });
    const nextDocs = await window.omniTool.readDocs(projectId);
    setDocs(nextDocs);
    setEditingAgentsMd(false);
  };

  const handleLaunch = async (vendor: VendorId, sessionId?: string, reviewMode?: boolean, sessionTitle?: string) => {
    if (!activeProject) {
      setShowNewProjectModal(true);
      return;
    }
    if (sessionId) {
      setSelectedSessionKey(`${vendor}-${sessionId}`);
    }
    if (layoutMode === 'workspace') {
      setLayoutMode('split');
    }
    setStatusBanner(
      sessionTitle
        ? `Opening "${sessionTitle}" in ${vendor.toUpperCase()} Desktop...`
        : `Opening ${vendor.toUpperCase()} Desktop in ${activeProject.rootPath}...`
    );
    const res = await window.omniTool.launchAgent({
      vendor,
      projectPath: activeProject.rootPath,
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
    setShowNewProjectModal(false);
    setNewProjName('');
    setNewProjPath('');
    setStatusBanner(`Switched to project "${name?.trim() || rootPath}" (registering Antigravity workspace in background...)`);
  };

  const handleRemoveProject = async (projectId: string, projectName: string) => {
    const res = await window.omniTool.removeProject(projectId);
    setConfig(res.config);
    setDocs(res.docs);
    setTelemetry(res.telemetry);
    setSelectedSessionKey(null);
    setStatusBanner(`Removed "${projectName}" from OmniTool switcher (files on disk untouched).`);
  };

  const filteredSessions = useMemo(() => {
    const list = telemetry?.sessions || [];
    return list.filter((s) => {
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
  }, [telemetry, vendorFilter, searchQuery]);

  if (!config) {
    return <div style={{ padding: 32 }}>Loading OmniTool...</div>;
  }

  const q = telemetry?.quotas;

  return (
    <div className="hub-shell" data-theme={(config.theme as string) === 'steam' ? 'antigravity' : config.theme}>
      {/* Top Skin & Mode Strip */}
      <div className="hub-subbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <strong>OMNITOOL — MULTI-AGENT DESKTOP LAUNCHER &amp; TELEMETRY</strong>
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
            {config.projects.length === 0 && <option value="">No project selected — click + Add Project</option>}
            {config.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.rootPath}
              </option>
            ))}
          </select>

          <button className="deck-btn" onClick={() => setShowNewProjectModal(true)}>
            + Add / Create Project
          </button>

          {activeProject && (
            <button
              className="deck-btn"
              onClick={() => window.omniTool.openPathInExplorer(activeProject.rootPath)}
              title="Open project directory in OS file explorer"
            >
              Folder ↗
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

          <button className="gel-btn gel-claude" onClick={() => handleLaunch('claude')}>
            <span>+ Claude ◫</span>
            <span className="gel-quota-pill">
              {q?.claude.fiveHour.available ? `${q.claude.fiveHour.usedPercent}%` : 'Desktop'}
            </span>
          </button>

          <button className="gel-btn gel-codex" onClick={() => handleLaunch('codex')}>
            <span>+ Codex ◫</span>
            <span className="gel-quota-pill">
              {q?.codex.fiveHour.available ? `${q.codex.fiveHour.usedPercent}%` : 'Desktop'}
            </span>
          </button>

          <button className="gel-btn gel-agy" onClick={() => handleLaunch('antigravity')}>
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
                  className="sidebar-new-btn claude"
                  onClick={() => handleLaunch('claude')}
                  title={`New Claude chat in ${activeProject.rootPath}`}
                >
                  <span className="mind-vendor-dot claude" /> + Claude
                </button>
                <button
                  className="sidebar-new-btn codex"
                  onClick={() => handleLaunch('codex')}
                  title={`New Codex chat in ${activeProject.rootPath}`}
                >
                  <span className="mind-vendor-dot codex" /> + Codex
                </button>
                <button
                  className="sidebar-new-btn antigravity"
                  onClick={() => handleLaunch('antigravity')}
                  title={`New Antigravity chat in ${activeProject.rootPath}`}
                >
                  <span className="mind-vendor-dot antigravity" /> + Agy
                </button>
              </div>
            )}
          </div>

          <div className="session-list">
            {filteredSessions.length === 0 && (
              <div className="empty-chats-box">
                <div className="empty-chats-title">
                  {activeProject ? `No chats in ${activeProject.name} yet` : 'No project selected'}
                </div>
                <div className="empty-chats-sub">
                  {activeProject
                    ? `Start a new chat rooted in ${activeProject.rootPath}:`
                    : 'Add or select a project folder above to start chatting.'}
                </div>
                {activeProject && (
                  <div className="empty-chats-actions">
                    <button
                      className="empty-chat-launch-btn"
                      onClick={() => handleLaunch('claude')}
                    >
                      <span className="mind-vendor-dot claude" />
                      <span>New Claude Chat</span>
                    </button>
                    <button
                      className="empty-chat-launch-btn"
                      onClick={() => handleLaunch('codex')}
                    >
                      <span className="mind-vendor-dot codex" />
                      <span>New Codex Chat</span>
                    </button>
                    <button
                      className="empty-chat-launch-btn"
                      onClick={() => handleLaunch('antigravity')}
                    >
                      <span className="mind-vendor-dot antigravity" />
                      <span>New Antigravity Chat</span>
                    </button>
                  </div>
                )}
              </div>
            )}
            {filteredSessions.map((s) => {
              const cardKey = `${s.vendor}-${s.id}`;
              const storageKey = `${s.vendor}:${s.id}`;
              const isRenaming = renamingKey === storageKey;
              const isUnread = (telemetry?.unreadSessionKeys || []).includes(storageKey);
              const matchTitle = s.rawTitle || s.title;
              return (
                <div
                  key={cardKey}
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
              {env?.globalSkillsLinked.claudeLinked && env?.globalSkillsLinked.agentsLinked ? 'Linked ✓' : 'Configure…'}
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
                <button className={`tab-btn ${activeTab === 'board' ? 'active' : ''}`} onClick={() => setActiveTab('board')}>
                  🗂️ Workspace Board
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
                <span>
                  {activeProject ? `${activeProject.rootPath} / ${activeProject.docsDir}` : 'Select or create a project'}
                </span>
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
                {/* TAB 1: WORKSPACE BOARD.HTML (MAIN USER OVERVIEW) */}
                {activeTab === 'board' && (
                  <div className="y2k-card" style={{ height: 'calc(100vh - 215px)', display: 'flex', flexDirection: 'column', marginBottom: 0 }}>
                    <div className="y2k-card-header">
                      <h3>{docs?.workspaceBoardPath || 'docs/Workspace Board.html'}</h3>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {docs?.workspaceBoardPath && (
                          <button
                            className="mini-btn"
                            onClick={() => window.omniTool.openPathInExplorer(docs.workspaceBoardPath)}
                          >
                            Open HTML File ↗
                          </button>
                        )}
                      </div>
                    </div>
                    <iframe
                      title="Workspace Board"
                      sandbox="allow-scripts"
                      srcDoc={enhanceWorkspaceBoardHtml(
                        docs?.workspaceBoardHtml || '',
                        (config.theme as string) === 'steam' ? 'antigravity' : config.theme
                      )}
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

                {/* TAB 3: PROJECT MIND & LIVE THINKING */}
                {activeTab === 'thinking' && thinkingViewMode === 'mind' && (
                  <ProjectMindView
                    projectName={activeProject?.name || 'OmniTool Project'}
                    theme={(config.theme as string) === 'steam' ? 'antigravity' : config.theme}
                    workers={telemetry?.workers || []}
                    sessions={telemetry?.sessions || []}
                    totalTokPerSec={telemetry?.totalTokPerSec ?? 0}
                    totalTpm={telemetry?.totalTpm ?? 0}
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
                        onClick={async () => {
                          const snap = await window.omniTool.refreshQuotas();
                          setTelemetry(snap);
                        }}
                      >
                        ↻ Refresh Quotas Now
                      </button>
                    </div>

                    <div className="grid-3">
                      <div className="y2k-card">
                        <div className="y2k-card-header">
                          <h3>Claude Code</h3>
                          <span className="vendor-tag claude">plan-limits.json</span>
                        </div>
                        <QuotaBar window={q.claude.fiveHour} color="#f59e42" />
                        <QuotaBar window={q.claude.sevenDay} color="#f59e42" />
                        <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>{q.claude.sourceNote}</p>
                      </div>

                      <div className="y2k-card">
                        <div className="y2k-card-header">
                          <h3>OpenAI Codex {q.codex.planType ? `(${q.codex.planType.toUpperCase()})` : ''}</h3>
                          <span className="vendor-tag codex">rollout JSONL</span>
                        </div>
                        <QuotaBar window={q.codex.fiveHour} color="#22d3a6" />
                        <QuotaBar window={q.codex.weekly} color="#22d3a6" />
                        <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>{q.codex.sourceNote}</p>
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
                      </div>
                    </div>
                  </>
                )}

                {/* TAB 5: AGENTS.MD */}
                {activeTab === 'agents' && (
                  <div className="y2k-card">
                    <div className="y2k-card-header">
                      <h3>{docs?.agentsMdPath || 'AGENTS.md'} (Shared with CLAUDE.md via @AGENTS.md)</h3>
                      <div style={{ display: 'flex', gap: 8 }}>
                        {!editingAgentsMd ? (
                          <button
                            className="mini-btn"
                            onClick={() => {
                              setAgentsMdDraft(docs?.agentsMarkdown || '');
                              setEditingAgentsMd(true);
                            }}
                          >
                            Edit AGENTS.md
                          </button>
                        ) : (
                          <>
                            <button
                              className="mini-btn"
                              onClick={async () => {
                                if (!activeProject) return;
                                const next = await window.omniTool.saveDocFile({
                                  projectId: activeProject.id,
                                  target: 'agents',
                                  content: agentsMdDraft
                                });
                                setDocs(next);
                                setEditingAgentsMd(false);
                              }}
                            >
                              Save AGENTS.md
                            </button>
                            <button className="mini-btn" onClick={() => setEditingAgentsMd(false)}>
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
                        dangerouslySetInnerHTML={{
                          __html: renderMarkdownToHtml(docs?.agentsMarkdown || '# No AGENTS.md yet')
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
                      title={`Antigravity workspace guard: make sure Antigravity is set to ${activeProject.rootPath}. Click to copy path.`}
                      onClick={() => {
                        navigator.clipboard.writeText(activeProject.rootPath);
                        setStatusBanner(`Copied active project path (${activeProject.rootPath}) for Antigravity workspace.`);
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
                    <button className="gel-btn gel-claude" onClick={() => handleLaunch('claude')}>
                      Launch &amp; Dock Claude
                    </button>
                    <button className="gel-btn gel-codex" onClick={() => handleLaunch('codex')}>
                      Launch &amp; Dock Codex
                    </button>
                    <button className="gel-btn gel-agy" onClick={() => handleLaunch('antigravity')}>
                      Launch &amp; Dock Antigravity
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Cross-Agent Handoff Modal (Claude <-> Codex <-> Antigravity) */}
      {handoffSource && activeProject && (
        <div className="modal-backdrop" onClick={() => setHandoffSource(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: 6 }}>Cross-Agent Handoff</h2>
            <p style={{ color: 'var(--text-secondary)', marginBottom: 14, fontSize: 12 }}>
              Saves a handoff brief in <code>.hub/handoffs/</code> referencing <code>AGENTS.md</code> and{' '}
              <code>docs/Workspace Board.html</code>, then opens a fresh chat in your target agent rooted in{' '}
              <code>{activeProject.rootPath}</code>.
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

      {/* Add / Create Project Modal */}
      {showNewProjectModal && (
        <div className="modal-backdrop" onClick={() => setShowNewProjectModal(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ marginBottom: 12 }}>Add or Create Project Directory</h2>
            <div className="form-row">
              <label>Project Root Folder (Never hardcoded — stored in local config)</label>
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
                    const picked = await window.omniTool.pickFolder('Select Project Root Folder');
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

            <div className="form-row">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={newProjScaffold}
                  onChange={(e) => setNewProjScaffold(e.target.checked)}
                />
                <span>
                  Initialize missing <code>docs/Workspace Board.html</code>, <code>AGENTS.md</code>, and{' '}
                  <code>CLAUDE.md</code> (never overwrites existing files)
                </span>
              </label>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="mini-btn" onClick={() => setShowNewProjectModal(false)}>
                Cancel
              </button>
              <button
                className="gel-btn gel-codex"
                onClick={() => handleCreateOrImportProject(newProjPath, newProjName, newProjScaffold)}
              >
                Save &amp; Switch to Project
              </button>
            </div>
          </div>
        </div>
      )}

      {/* First-Run / SETUP.md & Dynamic Paths Modal */}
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
            </div>

            <div className="y2k-card">
              <div className="y2k-card-header">
                <h3>Shared Global Skills Folder (~/.claude/skills &amp; ~/.agents/skills)</h3>
                <button
                  className="mini-btn"
                  onClick={() => window.omniTool.openPathInExplorer(config.globalSkillsDir)}
                  title="Open shared global skills folder in Explorer"
                >
                  Open Folder ↗
                </button>
              </div>
              <div style={{ fontSize: 11.5, fontFamily: 'Consolas, monospace', color: 'var(--text-secondary)', marginBottom: 8, lineHeight: 1.6 }}>
                <div>
                  <b>~/.claude/skills:</b>{' '}
                  {env?.globalSkillsLinked.claudeLinked
                    ? `Linked → ${env.globalSkillsLinked.claudeTarget}`
                    : 'Not linked yet (separate folder)'}
                </div>
                <div>
                  <b>~/.agents/skills:</b>{' '}
                  {env?.globalSkillsLinked.agentsLinked
                    ? `Linked → ${env.globalSkillsLinked.agentsTarget}`
                    : 'Not linked yet (separate folder)'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="form-input"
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
                <button
                  className="gel-btn gel-claude"
                  onClick={async () => {
                    const res = await window.omniTool.linkGlobalSkills(config.globalSkillsDir);
                    const msg = res.details.join(' | ');
                    setSkillsFeedback(msg);
                    setStatusBanner(msg);
                    const refreshed = await window.omniTool.discoverEnvironment();
                    setEnv(refreshed);
                  }}
                >
                  Save &amp; Link Skills
                </button>
              </div>
              {skillsFeedback && (
                <div style={{ marginTop: 8, fontSize: 11, fontFamily: 'Consolas, monospace', color: 'var(--accent-cyan)' }}>
                  {skillsFeedback}
                </div>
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
                    const already = config.projects.some(x => x.rootPath.toLowerCase() === p.toLowerCase());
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

function QuotaBar({
  window: w,
  color
}: {
  window: { label: string; usedPercent: number; resetsAtIso: string | null; available: boolean };
  color: string;
}) {
  const pct = Math.max(0, Math.min(100, w.usedPercent));
  const barColor = pct >= 85 ? '#ff5c77' : color;
  return (
    <div className="quota-meter">
      <div className="quota-meter-top">
        <span>{w.label}</span>
        <strong style={{ fontFamily: 'Consolas, monospace' }}>
          {w.available ? `${pct}% used` : 'N/A'}
        </strong>
      </div>
      <div className="quota-track">
        <div className="quota-fill" style={{ width: `${pct}%`, background: barColor }} />
      </div>
      {w.resetsAtIso && (
        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
          Resets: {new Date(w.resetsAtIso).toLocaleString()}
        </div>
      )}
    </div>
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
