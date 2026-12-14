# OmniTool — System Architecture

## 1. High-Level Design Philosophy

Multi-agent developer wrappers usually fail when they embed CLI tools inside `node-pty` terminals to scrape ANSI output or mount broken Chromium webviews that get blocked by Google/Anthropic OAuth sign-in.

**OmniTool** takes a cleaner, native-first approach:

1. **OmniTool owns project switching, visual documentation (`docs/Workspace Board.html`), 3D multi-agent **Project Mind** visualization, global & per-project skills syncing, cross-agent handoffs, taskbar/toast notifications, and strictly read-only telemetry.**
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
| Filtered Project Chats | Tabs: Wiki | Workspace Board | Project Mind | Quotas | AGENTS |
| [+ Claude][+Codex][+Agy]                                                          |
|                        |  +-------------------------+--------------------------+  |
| - Click any chat row   |  | Workspace Board.html    | Native Desktop App Dock  |  |
|   -> opens & docks     |  | (live theme + inlined   | (Win32 GWLP_HWNDPARENT   |  |
|   exact chat in app    |  | images + clickable      | + DPI SetWindowPos +     |  |
| - ⇄ Handoff | ✎ Rename |  | file links) OR 3D Mind  | DWM shadow alignment)    |  |
| - ✕ Remove (undoable)  |  +-------------------------+--------------------------+  |
+------------------------+----------------------------------------------------------+
           ^                              ^                           ^
           | Read-Only Watchers           | Read-Only node:sqlite     | Read-Only SQLite + CLI
   ~/.claude/sessions/*.json      ~/.codex/state_*.sqlite     ~/.gemini/antigravity/
   ~/.claude/projects/**/*.jsonl  ~/.codex/thread_history_*   ~/.gemini/antigravity-cli/
   ~/.claude/state/plan-limits    ~/.codex/sessions/**/rollout agy usage --json
```

---

## 2. Process Boundaries

### Main Process (`src/main/`)
Runs on Node.js 24 inside Electron 45.7:
- **`resolveEnvironment.ts`**: Probes Win32 & MSIX/Store URL protocol handlers (`HKCU\Software\Classes` + `app.getApplicationInfoForProtocol`), locates CLI binaries and `Antigravity.exe`, strips Windows `\\?\` extended-length path prefixes, inspects global skills junction targets, and finds the highest-numbered Codex SQLite files dynamically.
- **`projectPaths.ts`** (no Electron imports): project roots (`rootPath`, `workDir`, `linkedFolders`), the `resolveInsideRoots` real-path guard, `omnitool-file:` URL ↔ path mapping, MIME types, OmniTool repo walk-up (used for the projects-root suggestion and the OmniTool skills folder).
- **`globalSkills.ts`** (no Electron imports): per-skill junctions from OmniTool's `.claude/skills` and `<projectsRoot>/Global skills` into `<claude config dir>/skills` and `~/.agents/skills`; dry-run check, conflict report and confirmed repoint, dangling-link cleanup. Never replaces the skills folders.
- **`wikiProtocol.ts`**: privileged `omnitool-file:` scheme (standard, secure, fetch). Serves files only inside the active project's allowed roots with explicit MIME types and `no-store`, injects a small navigation bridge into HTML responses (reports location, routes non-HTML / `file:` / http links to OmniTool), and watches `wiki/` (debounced) for live reload. `index.ts` adds `will-frame-navigate` / `setWindowOpenHandler` guards so frames can only navigate to wiki HTML.
- **`configStore.ts`**: Resolves local config across portable-safe locations (`PORTABLE_EXECUTABLE_DIR/.hub/config.local.json`, repo `.hub/config.local.json`, or `%APPDATA%/OmniTool/config.local.json`), auto-heals stale MSIX protocol flags on startup, inlines local `Workspace Board.html` images as `data:` URIs in memory, writes `.hub/handoffs/` briefs into the project folder (never the work folder), resolves AGENTS.md (project folder, else work folder) and the wiki, scaffolds starter docs and `wiki.config.json`, fills new config fields in memory for old configs, and syncs per-project skills in the work folder.
- **`desktopDockManager.ts`**: Spawns a single persistent C# Win32 helper (`OmniToolWinDock`) using `user32.dll`, `dwmapi.dll`, and `UIAutomationClient`. Uses owned windows (`GWLP_HWNDPARENT`) + `screen.dipToScreenRect` + DWM extended frame compensation to align real Claude, Codex, and Antigravity desktop windows pixel-flush inside OmniTool's right split slot, parking/releasing them cleanly on modal open or app exit. Also powers `SELECT_CHAT` and `SET_AGY_PROJECT`.
- **`agentLauncher.ts`**: Dispatches `claude://` and `codex://` deep links (always in the project's work folder), automatically registers brand-new projects in Antigravity via `agy --new-project` when absent, and coordinates docking + exact chat selection.
- **`notificationManager.ts`**: Loads real multi-resolution `.ico` icons (`resources/icons/{idle,working,reply,asking}.ico`) and 16×16 overlay badges, updating the Windows taskbar icon color live, flashing the frame, and firing clickable Windows toast notifications on new replies or `waiting` prompts.
- **`telemetry/telemetryEngine.ts`**: Polls lightweight read-only metadata every 2.2s (and `agy usage --json` every 90s), merges custom chat renames & hidden filters from `config.local.json`, and checks `Workspace Board.html` / `AGENTS.md` mtimes for live auto-refresh.

### Preload Bridge (`src/preload/index.ts`)
Exposes a minimal, strongly-typed `window.omniTool` API via `contextBridge.exposeInMainWorld` with `contextIsolation: true`.

### Renderer (`src/renderer/src/`)
Pure React 19 + TypeScript + self-contained CSS custom properties (`themes.css`):
- **`App.tsx`**: Project switcher, **New / Add Project** (named folder under the projects root, or any existing folder), **⚙ Project** settings (work folder, linked folders), Wiki tab (own back/forward stack, Home, Open in browser, Rebuild wiki), sidebar chat list with inline rename/remove/handoff & unread/needs-input badges, live-themed `Workspace Board.html` iframe with clickable relative file links, `Usage & Quotas`, `AGENTS.md` editor, Desktop Dock bar, and Setup & Paths modal.
- **`components/ProjectMindView.tsx`**: Interactive 3D `<canvas>` constellation rendering one central Project Core surrounded by all active & recent Claude, Codex, and Antigravity agents with braided spark strands, faceted crystals, tool satellites, drag-to-orbit/zoom, and theme-aware Aurora Borealis rendering in Windows Vista mode.
