# OmniTool

**OmniTool** is a project-first multi-agent command deck, live visual documentation workspace, **native Windows desktop app docker**, 3D **Project Mind** constellation, and real-time local telemetry monitor for **Claude Code**, **OpenAI Codex**, and **Google Antigravity**.

Instead of scraping terminal PTY output or embedding broken webviews, OmniTool docks your **actual signed-in desktop apps** right into its split view while keeping project context, documentation, skills, notifications, and live telemetry unified in one place:

- **Pick one project directory at the top** and switch projects in one click—filtering chats, active workers, `docs/Workspace Board.html`, `AGENTS.md`, and the 3D **Project Mind** strictly to that folder.
- **Native Windows Desktop App Docking (`desktopDockManager.ts`):**
  - **Claude Desktop** (`claude://code/new?folder=<path>`, `claude://code/continue?session=<id>`)
  - **Codex Desktop** (`ChatGPT.exe` via `codex://threads/new?path=<path>&mode=codex`, `codex://threads/<UUID>`, and `?view=review&diffFilter=last-turn`)
  - **Google Antigravity Desktop** (`Antigravity.exe` + automatic CLI project registration via `agy --new-project` + Windows UI Automation project & conversation selection)
  - All three real desktop windows dock pixel-flush inside OmniTool's right-hand split slot via Win32 owned-window positioning (`GWLP_HWNDPARENT` + DPI-aware `SetWindowPos` + DWM frame compensation) with one-click switching (`Claude` / `Codex` / `Antigravity`), `↻ Sync`, and `Pop Out ↗`.
- **Visual Workspace Board (`docs/Workspace Board.html`) as Default Tab #1:**
  - Live-matches your currently selected OmniTool theme without editing the HTML file on disk.
  - Resolves local relative images (`.webp`, `.png`, `.jpg`, `.svg`, `.gif`, `.avif`) in memory so sandboxed iframes always display reference assets cleanly.
  - Clicking any relative `<a href="...">` project link opens that file or folder directly on your PC.
  - Auto-refreshes live within ~2 seconds whenever any agent edits `Workspace Board.html` or `AGENTS.md`.
- **Interactive 3D Project Mind (`ProjectMindView.tsx`):**
  - One breathing 3D Project Core surrounded by all active & recent Claude, Codex, and Antigravity agents working on the current project, with braided neural spark strands, faceted crystals, tool satellites, drag-to-orbit/zoom, and a floating inspector with 1-click **Open & Dock**.
- **Chat Management, Cross-Agent Handoff & Skills Sync:**
  - Clean chat titles (no raw hex UUIDs), inline **Rename (`✎`)**, **Remove (`✕` with Restore)**, and **Cross-Agent Handoff (`⇄`)** across Claude ↔ Codex ↔ Antigravity.
  - **Global Skills Folder** configurable and re-linkable anytime in **Setup & Paths** (`~/.claude/skills` and `~/.agents/skills`), plus **per-project `.claude/skills ↔ .agents/skills` junction sync**.
- **Native Windows Notifications & Dynamic Color-Changing Taskbar Icon (`notificationManager.ts`):**
  - Custom multi-resolution `.ico` hex icon changes color live (**orange** working, **emerald** new reply, **coral-red + `!` overlay badge** when an agent needs input), flashes the taskbar, and fires clickable Windows toast alerts.
- **Zero hardcoded paths:** All binaries, MSIX/Win32 protocols, SQLite databases, and projects are discovered dynamically at runtime.

---

## Quickstart

### Option A: Agent-Guided Setup (Recommended — 60 seconds)

Open **Claude Code**, **Codex**, or **Antigravity** inside this repository and send:

```text
Read SETUP.md and initialize OmniTool on this machine.
```

### Option B: Manual Setup

1. Install dependencies (requires Node.js 22.5+ or 24+; **no** Rust, Cargo, or Visual Studio C++ Build Tools needed):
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

---

## Building the Windows Portable App

```powershell
npm run typecheck
npm run build:win
```

`electron-builder` outputs **two** portable artifacts inside `dist/`:

1. **`dist/win-unpacked/OmniTool.exe`** *(Recommended daily driver)* — Launches in **< 1 second** with zero `%TEMP%` extraction. Pin directly to your Windows taskbar.
2. **`dist/OmniTool-Portable-<version>.exe`** — Single-file portable archive for sharing and GitHub Releases.

See [`docs/PORTABLE_BUILD_GUIDE.md`](docs/PORTABLE_BUILD_GUIDE.md) for details on portable config persistence and icon generation (`scripts/generate-icons.mjs`).

---

## Documentation Index

| Document | Contents |
|---|---|
| [`SETUP.md`](SETUP.md) | 4-phase Agent Bootstrap Runbook for initializing `.hub/config.local.json`, global skills junctions, and project scaffolds |
| [`AGENTS.md`](AGENTS.md) | Engineering rules, zero-hardcoded-path invariants, and repository map for AI coding agents editing OmniTool |
| [`CLAUDE.md`](CLAUDE.md) | `@AGENTS.md` bridge + Claude-specific `statusLine` and JSONL deduplication notes |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Main / Preload / Renderer / Win32 Desktop Docker / Notification / Telemetry architecture |
| [`docs/TELEMETRY_SPEC.md`](docs/TELEMETRY_SPEC.md) | Verified read-only file schemas, SQLite queries, Protobuf `gen_metadata` wire tags, and quota formulas |
| [`docs/GLOBAL_SKILLS_AND_TEMPLATES.md`](docs/GLOBAL_SKILLS_AND_TEMPLATES.md) | Multi-project directory conventions, global & per-project skills linking (`mklink /J`), and `Workspace Board.html` authoring |
| [`docs/PORTABLE_BUILD_GUIDE.md`](docs/PORTABLE_BUILD_GUIDE.md) | Compiling, icon generation, pinning, and upgrading portable Windows builds |

---

## Visual Themes Included

Switch themes live from the top bar at any time (automatically restyles both the app chrome and `Workspace Board.html`):
- **Antigravity** *(Default)* — Pure monochrome obsidian & graphite (`#0b0b0c` / `#111113`), flat hover sidebar rows, color strictly on Claude/Codex/Antigravity tags
- **Windows Vista** — Authentic Windows Vista Ultimate Aero Glass, Aurora wallpaper backdrop, Vista Orb, Start Menu sidebar, orange-stripe dialog cards, and animated Aurora Borealis **Project Mind**
- **Y2K Chrome** — Brushed metallic aluminum deck, beveled vent-slit cards, electric cyan LCD telemetry strip
- **Dark Slate** — Clean modern dark developer slate
- **Y2K Ice** — Bright early-2000s brushed silver & cobalt glass skin
