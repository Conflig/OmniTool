# OmniTool — Agent Engineering Rules (`AGENTS.md`)

Read this file before modifying **OmniTool**.

## Core Architectural Invariants

1. **Zero Hardcoded Paths:**
   - Never hardcode drive letters (`C:\`, `F:\`), usernames, or version-pinned SQLite filenames (`state_5.sqlite`) in source code.
   - All runtime discovery happens in `src/main/resolveEnvironment.ts` using `os.homedir()`, OS environment variables (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GEMINI_DIR`, `LOCALAPPDATA`, `APPDATA`, `PORTABLE_EXECUTABLE_DIR`), `where.exe` / `which`, and regex version matching (`state_(\d+)\.sqlite`).
   - Machine-specific overrides live exclusively in gitignored `.hub/config.local.json` or Electron's `app.getPath('userData')`.

2. **Native UI Delegation (No PTY Terminal Scraping):**
   - OmniTool never scrapes ANSI terminal screens to fake a chat view.
   - **Claude Code** launches/resumes via verified `claude://` OS deep links (`claude://code/new?folder=...&window=new`, `claude://code/continue?session=...`, `claude://resume?session=...`). Note: `q` parameters starting with `/` or unknown query keys are rejected by Claude Desktop's URL parser—never pass unverified parameters.
   - **OpenAI Codex** launches/resumes via verified `codex://` OS deep links (`codex://threads/new?path=...&mode=codex`, `codex://threads/<UUID>`). Never append `?model=` or `?window=new`; Codex Desktop's route parser ignores or rejects them.
   - **Google Antigravity** runs via `agy --remote-control` in the selected project's `cwd`, captures the printed `https://antigravity.google.com/r/<instance>?p=c%2F<uuid>` session URL, and mounts it inside Electron's `WebContentsView` (`src/main/embeddedViewManager.ts`) using `persist:antigravity` with a standard Chrome User-Agent string.

3. **Strictly Read-Only, Non-Intrusive Telemetry:**
   - Open all SQLite databases using Node 24's built-in `node:sqlite` (`new DatabaseSync(path, { readOnly: true })`). Never issue writes to `.claude`, `.codex`, or `.gemini` databases.
   - Never connect to Codex Desktop's `app-server-control.sock` or touch its stdio pipes.
   - Never replace the user's `~/.claude/settings.json` `statusLine`—doing so breaks `~/.claude/state/plan-limits.json` quota updates.
   - When tailing `.jsonl` transcripts (`rollout-*.jsonl`, Claude `<sessionId>.jsonl`, Antigravity `transcript.jsonl`), always ignore incomplete trailing lines without a terminating `\n` so concurrent agent writes never cause `JSON.parse` failures.

4. **Pure Self-Contained Theme CSS:**
   - Keep all visual skin styles in `src/renderer/src/styles/themes.css` using explicit high-contrast CSS custom properties (`data-theme="y2k-chrome" | "dark-slate" | "y2k-ice"`). Do not introduce CDN CSS resets that override custom button/panel backgrounds.

---

## Repository Map

- `SETUP.md` — 4-phase agentic onboarding runbook.
- `scripts/doctor.mjs` — CLI diagnostic script verifying Node version, config validity, protocols, binaries, and telemetry stores.
- `src/shared/types.ts` — Shared TypeScript contracts across Main, Preload, and Renderer.
- `src/main/index.ts` — Electron entry point, window lifecycle, and IPC handlers.
- `src/main/configStore.ts` — Portable-aware config loader/saver (`PORTABLE_EXECUTABLE_DIR`, repo `.hub/config.local.json`, and `userData`), project scaffolder, and global skills junction helper.
- `src/main/resolveEnvironment.ts` — Dynamic binary, protocol, SQLite, and workspace discovery.
- `src/main/agentLauncher.ts` — Deep-link dispatcher and `agy --remote-control` process manager.
- `src/main/embeddedViewManager.ts` — Electron `WebContentsView` controller for embedded Antigravity / web sessions.
- `src/main/telemetry/` — Real-time watchers (`claudeWatcher.ts`, `codexWatcher.ts`, `antigravityWatcher.ts`, `protobufLite.ts`, `telemetryEngine.ts`).
- `src/preload/index.ts` — Context-isolated `window.omniTool` bridge.
- `src/renderer/src/` — React 19 UI (`App.tsx`, `styles/themes.css`, `utils/markdown.ts`).
- `templates/` — Starter `Overview.md`, `Workspace Board.html`, `AGENTS.md`, and shared `workspace-board-author` global skill.
- `docs/` — Architecture, verified telemetry schemas, global skills guide, and portable build instructions.

---

## Verification Before Completing Changes

Always run:

```powershell
npm run typecheck
npm run build
```
