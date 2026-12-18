# OmniTool — System Architecture

## 1. High-Level Design Philosophy

Multi-agent developer wrappers usually fail when they embed CLI tools inside `node-pty` terminals to scrape ANSI output or mount broken Chromium webviews that get blocked by Google/Anthropic OAuth sign-in.

**OmniTool** takes a cleaner, native-first approach:

1. **OmniTool owns project switching, the generated wiki, 3D multi-agent **Project Mind** visualization, global & per-project skills syncing, cross-agent handoffs, taskbar/toast notifications, and strictly read-only telemetry.**
2. **Your real installed desktop apps own chat rendering, OAuth sign-in, diffs, and permissions—docked seamlessly into OmniTool's right-hand split slot:**
   - **Claude Desktop** (`claude://` deep links)
   - **Codex Desktop / ChatGPT.exe** (`codex://` deep links)
   - **Antigravity Desktop** (`Antigravity.exe` + `agy --new-project` CLI registration + Windows UI Automation project & chat selection)

```text
+-----------------------------------------------------------------------------------+
| OMNITOOL (Electron 45.7 + Node 24 + React 19 · Antigravity / Vista / Y2K Themes) |
|                                                                                   |
|  [Project Selector]  [+ Add Project]     [+ Claude ◫] [+ Codex ◫] [+ Agy ◫]       |
|  [Live Fleet Strip: Active Models · Status Ticker · tok/s · TPM · Sparkline]      |
+------------------------+----------------------------------------------------------+
| Filtered Project Chats | Tabs: Wiki | Project Mind | Quotas | AGENTS |
| [+ Claude][+Codex][+Agy]                                                          |
|                        |  +-------------------------+--------------------------+  |
| - Click any chat row   |  | wiki/index.html         | Native Desktop App Dock  |  |
|   -> opens & docks     |  | (live theme + inlined   | (Win32 GWLP_HWNDPARENT   |  |
|   exact chat in app    |  | images + clickable      | + DPI SetWindowPos +     |  |
| - ⇄ Handoff | ✎ Rename |  | file links) OR 3D Mind  | DWM shadow alignment)    |  |
| - ✕ Remove (undoable)  |  +-------------------------+--------------------------+  |
+------------------------+----------------------------------------------------------+
           ^                              ^                           ^
           | Read-Only Watchers           | Read-Only node:sqlite     | Read-Only SQLite + CLI
   ~/.claude/sessions/*.json      ~/.codex/state_*.sqlite     ~/.gemini/antigravity/
   ~/.claude/projects/**/*.jsonl  ~/.codex/thread_history_*   ~/.gemini/antigravity-cli/
   Claude Desktop usage history    ~/.codex/sessions/**/rollout agy usage --json
```

---

## 2. Process Boundaries

### Main Process (`src/main/`)
Runs on Node.js 24 inside Electron 45.7:
- **`resolveEnvironment.ts`**: Probes Win32 & MSIX/Store URL protocol handlers (`HKCU\Software\Classes` + `app.getApplicationInfoForProtocol`), locates CLI binaries and `Antigravity.exe`, strips Windows `\\?\` extended-length path prefixes, inspects global skills junction targets, and finds the highest-numbered Codex SQLite files dynamically.
- **`projectPaths.ts`** (no Electron imports): project roots (`rootPath`, `workDir`, `linkedFolders`), `fileUriToFsPath` / `\\E:\` normalization, `isForegroundChatSession`, the `resolveInsideRoots` real-path guard, `omnitool-file:` URL ↔ path mapping, MIME types, OmniTool repo walk-up (used for the projects-root suggestion and the OmniTool skills folder).
- **`globalSkills.ts`** (no Electron imports): per-skill junctions from OmniTool's `.claude/skills` and `<projectsRoot>/Global skills` into `<claude config dir>/skills` and `~/.agents/skills`; dry-run check, conflict report and confirmed repoint, dangling-link cleanup. Never replaces the skills folders.
- **`wikiProtocol.ts`**: privileged `omnitool-file:` scheme (standard, secure, fetch). Serves files only inside the active project's allowed roots with explicit MIME types and `no-store`, injects a small navigation bridge into HTML responses (reports location, routes non-HTML / `file:` / http links to OmniTool), and watches `wiki/` (debounced) for live reload. `index.ts` adds `will-frame-navigate` / `setWindowOpenHandler` guards so frames can only navigate to wiki HTML.
- **`configStore.ts`**: Resolves local config across portable-safe locations (`PORTABLE_EXECUTABLE_DIR/.hub/config.local.json`, repo `.hub/config.local.json`, or `%APPDATA%/OmniTool/config.local.json`), auto-heals stale MSIX protocol flags on startup, writes `.hub/handoffs/` briefs into the project folder (never the work folder), resolves AGENTS.md (project folder, else work folder) and the wiki, scaffolds starter docs and `wiki.config.json`, fills new config fields in memory for old configs, and syncs per-project skills in the work folder.
- **`desktopDockManager.ts`**: Spawns a single persistent C# Win32 helper (`OmniToolWinDock`) using `user32.dll`, `dwmapi.dll`, and `UIAutomationClient`. Uses owned windows (`GWLP_HWNDPARENT`) + `screen.dipToScreenRect` + DWM extended frame compensation to align real Claude, Codex, and Antigravity desktop windows pixel-flush inside OmniTool's right split slot, parking/releasing them cleanly on modal open or app exit. Also powers `SELECT_CHAT` (including Antigravity 2.x breadcrumb check, project group expansion, and `Search Conversations` fallback) and `SET_AGY_PROJECT` (`Select project, current: …`, `<Name> Project Settings` items, `Search Projects`, `New Project` -> `#32770` folder dialog, and optional `Agent permissions preset selector` -> `Turbo` selection when `antigravityTurboPermissions` is enabled), plus queued project switches while parked (`hub:dock:syncProject`).
- **`antigravityProjects.ts`** (no Electron imports): Read-only lookup of `~/.gemini/config/projects/*.json` and `conversation_summaries.db` to resolve Antigravity Desktop's registered project display names (preferring valid three-slash `file:///` URIs over malformed two-slash `file://E:/` duplicates) and conversation titles.
- **`agentLauncher.ts`**: Dispatches `claude://` and `codex://` deep links (always in the project's work folder), synchronizes docked Antigravity Desktop on project switches and launches, falls back to `agy --new-project` CLI registration when needed, and coordinates docking + exact chat selection.
- **`notificationManager.ts`**: Loads real multi-resolution `.ico` icons (`resources/icons/{idle,working,reply,asking}.ico`) and 16×16 overlay badges, updating the Windows taskbar icon color live, flashing the frame, and firing clickable Windows toast notifications on foreground chat replies or `waiting` prompts (excluding spawned subagents and review guardians).
- **`telemetry/mindFeed.ts`, `mindTrail.ts`, `mindVitals.ts`**: the Mind tab's data, served on `hub:mind:snapshot` / `hub:mind:vitals` only while the tab asks: every agent of the active project (and its helpers) with its steps read incrementally from its transcript, its plan windows and context fill, and the CPU/GPU/RAM dials. See `docs/TELEMETRY_SPEC.md` section 4.
- **`usageNotes.ts`** + **`telemetry/usageStops.ts`** (no Electron imports): usage-limit stops of the active project's chats -> "unfinished work" notes in `<rootPath>/docs/unfinished/`, removal when the chat finishes, Done ✓ (`hub:unfinished:done`), the 90% early warning, and a wiki rebuild after each change (`rebuildProjectWiki`, one build per project at a time). See `docs/TELEMETRY_SPEC.md` section 5.
- **`configMerge.ts`** (no Electron imports): `saveHubConfig` merges with the file on disk before writing, so projects added to `config.local.json` from outside while OmniTool runs are kept; projects removed in the app stay removed.
- **`telemetry/telemetryEngine.ts`**: Polls lightweight read-only metadata every 2.2s (and `agy usage --json` every 90s), merges custom chat renames & hidden filters from `config.local.json`, and supplies account-scoped chat and quota snapshots to the UI.

### Preload Bridge (`src/preload/index.ts`)
Exposes a minimal, strongly-typed `window.omniTool` API via `contextBridge.exposeInMainWorld` with `contextIsolation: true`.

### Renderer (`src/renderer/src/`)
Pure React 19 + TypeScript + self-contained CSS custom properties (`themes.css`):
- **`App.tsx`**: Project switcher, **New / Add Project** (named folder under the projects root, or any existing folder), **⚙ Project** settings (work folder, linked folders), Wiki tab (own back/forward stack, Home, Open in browser, Rebuild wiki), sidebar chat list with inline rename/remove/handoff & unread/needs-input badges, live-themed wiki iframe with clickable relative file links, `Usage & Quotas`, `AGENTS.md` editor, Desktop Dock bar, and Setup & Paths modal.
- **`components/ProjectMindView.tsx`** + **`components/mind/`**: the Mind tab. `graph.ts` (the map: agents as collaborators, shared file tree, clusters, stages), `renderer.ts` (canvas: core, crystals, strands, traces, thoughts per agent, limit marks, file tree / web shapes), `constellation.ts`, `stages.ts`, `archive.ts`, `web.ts`, `memory.ts`, `tone.ts` (Vista aurora green) and `mindLive.ts` (active-only rules: `LIVE_WINDOW_MS` 60 s with a 15 s fade, resting agents, agent colours, core mood). Settings live in `HubConfig.mind`. Ported from MIT code, see `THIRD_PARTY_NOTICES.md`.
- **`utils/wikiTheme.ts`**: the wiki colours for each theme, posted to the Wiki frame (`omnitool-theme`) when the page says `omnitool-wiki-ready` and on every theme change.

## Wiki publishing and review

- [Reader pages and Resources](features/wiki-publishing.md) use the Python builder with explicit Markdown selection and asset discovery. Wildcards skip agent records in project templates, while OmniTool's own `wiki.config.json` explicitly includes its plan, architecture, specs, root Markdown guides, and `docs/features/*.md` records (Plan W5); the packed `resources/guide-wiki` remains user-only. The packaged builder is a fallback when the repo is unavailable.
- [Reading position](features/wiki-reading.md) uses local storage in the renderer and in the wiki frame. Main validates the selected page before restoring it.
- [Sonnet review](features/wiki-review.md) connects the Wiki toolbar to a preview dialog, typed preload methods and the main process. Only main can resolve and write the article.
- [Feature records](features/feature-records.md) connect the [project plan](PLAN.md) to individual Markdown files and this system overview. The shared agent rules and project scaffolding carry the workflow.

## First start, Setup check and the Getting started guide

- **Demo data is off by default** (`demoTelemetry: false`). When it is on, the chat list, the Mind view and the
  Demo button show a **DEMO DATA** badge so made-up agents never look real.
- **Setup check** (`components/SetupCheck.tsx`, shown on first start and from the "Setup check" button): for
  Claude, Codex and Antigravity whether the desktop app (URL protocol), the CLI and the data folder were found,
  whether a working Python 3 is there (for "Rebuild wiki"; `findPython()` runs `--version`, so a Store
  install-manager alias that runs is accepted and the stub that only opens the Store is not), and the projects
  folder. Each missing item links to its page of the guide.
- **New chat buttons** are greyed out for a helper with neither a desktop app nor a CLI (clicking opens Setup
  check); a CLI-only helper stays enabled and its tooltip says it opens in a separate terminal window.
- **Getting started guide**: `docs/guide/*.md` built by `npm run build:guide` (workspace-wiki builder,
  `docs/guide/guide.wiki.config.json`) into `resources/guide-wiki`, which is committed so a build without
  Python still has it; `build:win` rebuilds it first (warning only if Python is missing). electron-builder
  packs it as `<resources>/guide-wiki`; `wikiProtocol` serves it as an extra allowed root. The Wiki tab shows it,
  labelled "Getting started", when demo data is on, no project is selected, no agent was found, or a Setup check
  link asked for a guide page. It gets the same theme colours as project wikis (`utils/wikiTheme.ts`).

## Agent apps at start and Remote Control

- `main/agentAutostart.ts`: when OmniTool starts (after its own window has loaded) it starts the installed
  agent **desktop** apps, one after another 2.5 s apart: Claude Desktop (`claude://`), the Codex app
  (`codex://`, ChatGPT.exe) and Antigravity (its exe, no folder argument). Setting `launchAgentsOnStart`
  (default on, "Start agent apps with OmniTool" in Setup & Paths). An app that is already running is left
  alone (process list by path, so the CLIs with the same exe names do not count); an agent turned off or
  found only as a CLI is skipped (no terminal windows at start). Each new window is parked behind OmniTool
  with the dock manager (`parkVendor`); only the agent of the selected chat is docked, and only when a dock
  slot is showing. The result per agent ("running / started / not installed / turned off / setting off")
  is logged and shown in Setup check.
- Remote Control & CLI flags: CLI chats OmniTool opens for Claude and Antigravity get `--remote-control` (and Antigravity CLI launches also get `--dangerously-skip-permissions` when the user enables **Force Antigravity full command permissions (Turbo)** in Setup & Paths). Claude Desktop
  follows `remoteControlAtStartup` in Claude's `settings.json`; Antigravity's app has its own setting; Codex is
  paired once in the ChatGPT app (Settings > Connections). Setup check shows these read-only; OmniTool never
  writes to agent config files and never touches Codex's app-server.

## Project safety, chats and release checks

- [Project safety](features/project-safety.md) connects the project picker and rules editor to main-process file guards, configMerge and projectSkills.
- [Chat lists](features/chat-lists.md) use per-project order in the renderer. The telemetry engine filters transcripts by folder and Claude Desktop identity before supplying chat rows, Mind and notifications.
- [Usage readings](features/usage-readings.md) join the active profile to Desktop organization history. Watchers use the bounded JSONL cache and mindContext. Quota windows communicate availability and age to the renderer.
- [Desktop compatibility](features/desktop-compatibility.md) connects Setup check to resolveEnvironment and integrationHealth. The launcher handles native links, docking and terminal arguments.
- [Windows distribution](features/windows-release.md) uses electron-builder with a shared app ID for the per-user installer and the running Electron app. Both distributions include the guide and wiki compiler.
- [Windows updates](features/windows-updates.md) connect the version button to updateHandlers through preload. releaseUpdate reads private GitHub release metadata, selects a newer installer and verifies the download. NSIS launches the installed app on completion.
- [Antigravity subagents and project sync](features/antigravity-sync.md) connect `antigravityWatcher` / `protobufLite` subagent metadata to `mindFeed`, `notificationManager` and the sidebar chat filter, synchronize OmniTool project switching with docked Antigravity Desktop 2.x through `antigravityProjects`, `agentLauncher`, `desktopDockManager` and `hub:dock:syncProject`, and apply the opt-in **Turbo** permissions preset via UI Automation or `agy --dangerously-skip-permissions`.
