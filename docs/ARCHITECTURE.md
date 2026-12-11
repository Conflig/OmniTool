# OmniTool — System Architecture

## 1. High-Level Design Philosophy

Multi-agent developer wrappers usually fail because they embed CLI tools inside `node-pty` terminals and scrape ANSI output or internal log formats to reconstruct a custom chat UI. Whenever Claude Code, Codex, or Antigravity updates its CLI layout or streaming format, custom chat parsers break, miss images, or drop live console state.

**OmniTool** flips this model:

1. **OmniTool owns project selection, visual documentation tabs (`Overview.md` + `Workspace Board.html`), global skills linking, and passive read-only telemetry.**
2. **Official vendor surfaces own chat rendering, permission prompts, `/compact`, diffs, and mobile remote sync:**
   - **Claude Desktop** (`claude://` deep links)
   - **Codex Desktop / ChatGPT.exe** (`codex://` deep links)
   - **Antigravity Remote Control Web UI** (`https://antigravity.google.com/r/...` mounted inside an isolated Electron `WebContentsView`)

```text
+-----------------------------------------------------------------------------------+
| OMNITOOL (Electron 45.7 + Node 24.23 + React 19)                                  |
|                                                                                   |
|  [Project Selector]   [+ New Project]       [+ Claude ↗] [+ Codex ↗] [+ Agy ◫]   |
|  [Live Fleet Strip: 3x Opus • 1x Sonnet • 1x Codex • 1x Gemini | tok/s | TPM ]   |
+------------------------+----------------------------------------------------------+
| Filtered Project Chats | Tabs: Overview.md | Workspace Board.html | Live Thinking |
| (Scoped to Project)    |       Usage & Quotas | AGENTS.md | Embedded Agy View     |
|                        |                                                          |
| - Click Claude session |  +-------------------------+--------------------------+  |
|   -> claude://continue |  | Project Docs / Live     | Electron WebContentsView |  |
| - Click Codex thread   |  | Thinking Oscilloscope / | (persist:antigravity     |  |
|   -> codex://threads/  |  | Architecture Board      |  Chrome UA + OAuth)      |  |
| - Click Agy session    |  +-------------------------+--------------------------+  |
|   -> WebContentsView   |                                                          |
+------------------------+----------------------------------------------------------+
           ^                              ^                           ^
           | Read-Only Watchers           | Read-Only node:sqlite     | Read-Only SQLite + CLI
   ~/.claude/sessions/*.json      ~/.codex/state_*.sqlite     ~/.gemini/antigravity-cli/
   ~/.claude/projects/**/*.jsonl  ~/.codex/thread_history_*   conversations/<uuid>.db (Protobuf)
   ~/.claude/state/plan-limits    ~/.codex/sessions/**/rollout agy usage --json
```

---

## 2. Process Boundaries

### Main Process (`src/main/`)
Runs on Node.js 24.23 inside Electron 45.7:
- **`resolveEnvironment.ts`**: Probes OS URL protocol handlers via `app.getApplicationInfoForProtocol()`, locates CLI binaries via `where.exe` / `which` and standard user-relative install paths, and finds the latest versioned SQLite files dynamically.
- **`configStore.ts`**: Resolves `.hub/config.local.json` across three portable-safe locations:
  1. Beside the portable executable (`process.env.PORTABLE_EXECUTABLE_DIR/.hub/config.local.json`)
  2. Current working repository (`process.cwd()/.hub/config.local.json`) during `npm run dev` or right after an agent runs `SETUP.md`
  3. Per-user OS application data (`%APPDATA%/OmniTool/config.local.json`) so rebuilding or moving a single-file portable `.exe` never wipes your projects or settings.
- **`agentLauncher.ts`**: Dispatches verified `claude://` and `codex://` deep links via `shell.openExternal()`, and spawns managed `agy --remote-control` child processes per project directory while capturing the printed `https://antigravity.google.com/r/<instance>?p=c%2F<uuid>` session URL.
- **`embeddedViewManager.ts`**: Attaches a real Chromium `WebContentsView` to `mainWindow.contentView` using session partition `persist:antigravity`. It strips `Electron/*` from the User-Agent string so Google Account sign-in succeeds and syncs pixel bounds from the React layout slot via `ResizeObserver`.
- **`telemetry/telemetryEngine.ts`**: Polls lightweight metadata every 2 seconds (and quota CLI every 90 seconds) using incremental byte-offset JSONL readers and `{ readOnly: true }` `node:sqlite` queries, pushing normalized `TelemetrySnapshot` payloads to the renderer over IPC.

### Preload Bridge (`src/preload/index.ts`)
Exposes a minimal, strongly-typed `window.omniTool` API via `contextBridge.exposeInMainWorld` with `contextIsolation: true` and `sandbox: false`.

### Renderer (`src/renderer/src/`)
Pure React 19 + TypeScript + self-contained CSS custom properties (`themes.css`):
- Renders project-filtered session cards, `Overview.md` (with live Markdown editing & disk save), `Workspace Board.html` inside a sandboxed iframe (with live reload button and external editor trigger), the **Live Agents & Thinking** oscilloscope and model tally cards, and the **Usage & Quotas** dashboard.
- Reports the exact screen rectangle of the right-hand split chat slot to `embeddedViewManager.ts` whenever split or full chat mode is active, and automatically hides the native `WebContentsView` whenever a React modal opens so z-order overlap never occurs.
