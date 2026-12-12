# OmniTool — Agent Engineering Rules (`AGENTS.md`)

Read this file before modifying **OmniTool**.

## Core Architectural Invariants

1. **Zero Hardcoded Paths:**
   - Never hardcode drive letters (`C:\`, `F:\`), usernames, or version-pinned SQLite filenames (`state_5.sqlite`) in source code.
   - All runtime discovery happens in `src/main/resolveEnvironment.ts` using `os.homedir()`, OS environment variables (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GEMINI_DIR`, `LOCALAPPDATA`, `APPDATA`, `PORTABLE_EXECUTABLE_DIR`), `where.exe` / `which`, Windows registry protocol probes (supporting MSIX/Store packages), `\\?\` extended-path stripping (`stripExtendedWinPrefix`), and regex version matching (`state_(\d+)\.sqlite`).
   - Machine-specific overrides live exclusively in gitignored `.hub/config.local.json` or Electron's `app.getPath('userData')`.

2. **Native Desktop App Docking (No PTY Scraping, No Broken OAuth Webviews):**
   - OmniTool never scrapes ANSI terminal screens or forces vendor webviews that break Google/Anthropic/OpenAI sign-in.
   - **Claude Desktop** launches/resumes via verified `claude://` OS deep links (`claude://code/new?folder=...`, `claude://code/continue?session=...`). Note: `q` parameters starting with `/` are rejected by Claude Desktop's URL parser—never pass `/` prompts.
   - **OpenAI Codex Desktop** (`ChatGPT.exe`) launches/resumes via verified `codex://` OS deep links (`codex://threads/new?path=...&mode=codex`, `codex://threads/<UUID>`, optional `?view=review&diffFilter=last-turn`). Never append `?model=` or `?window=new`.
   - **Google Antigravity Desktop** (`Antigravity.exe`) launches natively, automatically registers brand-new projects via `agy --new-project --model flash_lite` when absent from `conversation_summaries.db`, and selects conversations/projects inside the docked window via Windows UI Automation (`UIAutomationClient`).
   - All three desktop windows dock into OmniTool's right-hand split slot via `src/main/desktopDockManager.ts` using Win32 owned-window positioning (`GWLP_HWNDPARENT`, DPI-aware `screen.dipToScreenRect`, DWM extended frame compensation) and always release/park windows cleanly when modals open or OmniTool exits.

3. **Strictly Read-Only, Non-Intrusive Telemetry:**
   - Open all SQLite databases using Node 24's built-in `node:sqlite` (`new DatabaseSync(path, { readOnly: true })`). Never issue writes to `.claude`, `.codex`, or `.gemini` databases.
   - Never connect to Codex Desktop's `app-server-control.sock` or touch its stdio pipes.
   - Never replace the user's `~/.claude/settings.json` `statusLine`—doing so breaks `~/.claude/state/plan-limits.json` quota updates.
   - Chat renames (`sessionTitles`) and removals (`hiddenSessionIds`) are stored strictly in OmniTool's own `config.local.json`, preserving `rawTitle` for desktop UI Automation matching.
   - When tailing `.jsonl` transcripts, always ignore incomplete trailing lines without a terminating `\n` so concurrent agent writes never cause `JSON.parse` failures.

4. **Workspace Board & Live Theme Consistency:**
   - `docs/Workspace Board.html` is the primary user-facing visual project overview tab. Local images are inlined in memory as `data:` URIs (`configStore.ts`), relative `<a href>` links open natively via `hub:shell:openDocLink`, and live theme CSS is injected into the iframe (`App.tsx`) without altering the file on disk.
   - Keep all visual skin styles in `src/renderer/src/styles/themes.css` (`data-theme="antigravity" | "vista" | "y2k-chrome" | "dark-slate" | "y2k-ice"`).

---

## Repository Map

- `SETUP.md` — 4-phase agentic onboarding runbook.
- `scripts/doctor.mjs` — CLI diagnostic script verifying Node version, config validity, binaries, and config health.
- `scripts/generate-icons.mjs` — Pure-Node multi-resolution Windows `.ico` and overlay badge generator (`build/icon.ico`, `resources/icons/*`).
- `src/shared/types.ts` — Shared TypeScript contracts across Main, Preload, and Renderer.
- `src/main/index.ts` — Electron entry point, window lifecycle, live `Workspace Board.html` auto-refresh, and IPC handlers.
- `src/main/configStore.ts` — Portable-aware config loader/saver (with MSIX protocol auto-healing), project scaffolder, in-memory Board asset inlining, cross-agent handoff writer, and global/per-project skills junction helpers.
- `src/main/resolveEnvironment.ts` — Dynamic binary, MSIX/Win32 protocol, `\\?\`-safe path normalization, SQLite, and workspace discovery.
- `src/main/desktopDockManager.ts` — Persistent Win32 C# helper for DPI-aware desktop window docking and `UIAutomationClient` chat/project selection.
- `src/main/agentLauncher.ts` — Deep-link dispatcher, `agy --new-project` CLI registration, and desktop dock coordinator.
- `src/main/notificationManager.ts` — Dynamic `.ico` taskbar icon color switcher, Windows overlay badges, taskbar flashing, and clickable toast alerts.
- `src/main/telemetry/` — Real-time read-only watchers (`claudeWatcher.ts`, `codexWatcher.ts`, `antigravityWatcher.ts`, `protobufLite.ts`, `telemetryEngine.ts`).
- `src/preload/index.ts` & `index.d.ts` — Context-isolated `window.omniTool` bridge.
- `src/renderer/src/` — React 19 UI (`App.tsx`, `components/ProjectMindView.tsx`, `styles/themes.css`, `utils/markdown.ts`).
- `templates/` — Starter `Workspace Board.html`, `AGENTS.md`, `CLAUDE.md`, and shared `workspace-board-author` global skill.
- `docs/` — Architecture, verified telemetry schemas, global/project skills guide, and portable build instructions.

---

## Verification Before Completing Changes

Always run:

```powershell
npm run typecheck
npm run build
```
