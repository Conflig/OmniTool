# OmniTool

**OmniTool** is a project-first desktop launcher, Mr. Mak-style visual documentation workspace, embedded Antigravity browser host, and real-time local CLI/Desktop telemetry monitor for **Claude Code**, **OpenAI Codex**, and **Google Antigravity**.

Instead of scraping interactive terminal PTY output to rebuild an inferior chat UI, OmniTool separates **project context + documentation + live telemetry** from **chat rendering**:

- **Pick one project directory at the top** and switch projects in one click—filtering chats, active worker metrics, `Overview.md`, and `Workspace Board.html` strictly to that folder.
- **Hand off chats straight to official native interfaces**:
  - **Claude Desktop** via verified `claude://code/new?folder=<path>&window=new` and `claude://code/continue?session=<id>` OS deep links.
  - **Codex Desktop** (`ChatGPT.exe`) via verified `codex://threads/new?path=<path>&mode=codex` and `codex://threads/<UUID>` OS deep links.
  - **Google Antigravity** via embedded Electron `WebContentsView` (`agy --remote-control` -> `https://antigravity.google.com/r/<instance>?p=c%2F<uuid>`) right inside OmniTool's split view when Antigravity Desktop is not installed.
- **Constant live multi-agent visibility**:
  - Live model matrix banner showing exact active worker & subagent counts (for example, `3x Claude Opus 5.5` + `1x Claude Sonnet 5.5` + `1x Codex` + `1x Gemini 4`).
  - Live thinking/reasoning summaries, active tool & file-change feeds, `tok/s` and `TPM` oscilloscope telemetry.
  - Zero-token 5-hour and 7-day account quota meters across all three ecosystems.
- **Zero hardcoded paths**: All binary locations, SQLite files, protocol handlers, and project folders are discovered dynamically at runtime or bootstrapped in 60 seconds by any agent via `SETUP.md`.

---

## Quickstart

### Option A: Agent-Guided Setup (Recommended — 60 seconds)

Open **Claude Code**, **Codex**, or **Antigravity** inside this unzipped folder and send:

```text
Read SETUP.md and initialize OmniTool on this machine.
```

The agent will inspect your installed tools in read-only mode, ask which discovered projects you want to import and where to store shared global skills, link `~/.claude/skills` and `~/.agents/skills` safely, write `.hub/config.local.json`, install npm packages, and verify the build.

### Option B: Manual Setup

1. Install dependencies (requires Node.js 22.5+ or Node.js 24+; **no** Rust, Cargo, or Visual Studio C++ Build Tools needed):
   ```powershell
   npm install
   ```
2. Check local environment discovery:
   ```powershell
   npm run doctor
   ```
3. Run in development mode with live reload:
   ```powershell
   npm run dev
   ```
   If `.hub/config.local.json` does not exist yet, OmniTool opens an in-app **First-Run Setup Wizard** where you can auto-detect tools and add project folders via native OS folder dialogs.

---

## Building the Windows Portable App

Run:

```powershell
npm run build:win
```

`electron-builder` outputs **two** ready-to-use portable artifacts inside `dist/`:

1. **`dist/OmniTool-Portable-1.0.0.exe`** — Single-file portable executable you can copy anywhere. *(Note: single-file portable Electron wrappers unpack to `%TEMP%` on cold launch, taking ~5–8 seconds when Windows Defender scans unpacked DLLs.)*
2. **`dist/win-unpacked/OmniTool.exe`** — Unpacked portable folder that launches in **under 1 second** with zero `%TEMP%` extraction. Move the `win-unpacked` folder anywhere (e.g. `D:\Apps\OmniTool`) and pin `OmniTool.exe` directly to your Windows taskbar.

See [`docs/PORTABLE_BUILD_GUIDE.md`](docs/PORTABLE_BUILD_GUIDE.md) for full details on portable data persistence and instant updates.

---

## Documentation Index

| Document | Contents |
|---|---|
| [`SETUP.md`](SETUP.md) | 4-phase Agent Bootstrap Runbook for initializing `.hub/config.local.json`, global skills junctions, and project `docs/` scaffolds |
| [`AGENTS.md`](AGENTS.md) | Engineering rules, zero-hardcoded-path invariants, and repository map for AI coding agents editing OmniTool |
| [`CLAUDE.md`](CLAUDE.md) | `@AGENTS.md` bridge + Claude-specific `statusLine` and `--settings` safety notes |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Main / Preload / Renderer / Telemetry architecture, `WebContentsView` OAuth session handling, and IPC contract |
| [`docs/TELEMETRY_SPEC.md`](docs/TELEMETRY_SPEC.md) | Exact verified file schemas, SQLite queries, Protobuf `gen_metadata` wire tags, and quota formulas for Claude, Codex, and Antigravity |
| [`docs/GLOBAL_SKILLS_AND_TEMPLATES.md`](docs/GLOBAL_SKILLS_AND_TEMPLATES.md) | Multi-project directory conventions, shared global skills linking (`mklink /J`), and `Workspace Board.html` authoring |
| [`docs/PORTABLE_BUILD_GUIDE.md`](docs/PORTABLE_BUILD_GUIDE.md) | Compiling, pinning, and upgrading portable Windows builds without losing sessions or cookies |

---

## Visual Skins Included

Switch themes live from the top titlebar at any time:
- **Y2K Cyber Chrome** (Default — brushed metallic aluminum deck, beveled industrial vent-slit cards, electric cyan LCD telemetry strip, 3D candy-gel launch buttons)
- **Modern Dark Slate** (Clean minimal dark developer UI)
- **Y2K Ice Titanium** (Bright early-2000s brushed silver & cobalt glass skin)
