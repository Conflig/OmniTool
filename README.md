# OmniTool

**OmniTool** is a project-first multi-agent command deck, live visual documentation workspace, **native Windows desktop app docker**, 3D **Project Mind** constellation, and real-time local telemetry monitor for **Claude Code**, **OpenAI Codex**, and **Google Antigravity**.

Instead of scraping terminal PTY output or embedding broken webviews, OmniTool docks your **actual signed-in desktop apps** right into its split view while keeping project context, documentation, skills, notifications, and live telemetry unified in one place:

- **Pick one project at the top** and switch projects in one click—filtering chats, active workers, the Wiki, `AGENTS.md`, and the 3D **Project Mind** to that project.
- **Projects root:** all projects live in `<projectsRoot>/<Name>/`; **+ New / Add Project** creates a named folder there (with starter docs) or adds any existing folder.
- **Project folder + work folder + linked folders:** a project can keep its docs/wiki in the projects root while chats start in a separate repo (`workDir`), with extra **📁** quick buttons for linked folders. Chats count as the project's when they run in either folder (**⚙ Project**).
- **Wiki tab:** when `<project>/wiki/index.html` exists it is the first tab, served through the guarded `omnitool-file:` protocol (relative links work like on disk; only the project's folders are reachable), with Back/Forward/Home, **Open in browser**, live reload and **⟳ Rebuild wiki** (workspace-wiki skill).
- **Native Windows Desktop App Docking (`desktopDockManager.ts`):**
  - **Claude Desktop** (`claude://code/new?folder=<path>`, `claude://code/continue?session=<id>`)
  - **Codex Desktop** (`ChatGPT.exe` via `codex://threads/new?path=<path>&mode=codex`, `codex://threads/<UUID>`, and `?view=review&diffFilter=last-turn`)
  - **Google Antigravity Desktop** (`Antigravity.exe` + automatic CLI project registration via `agy --new-project` + Windows UI Automation project & conversation selection)
  - All three real desktop windows dock pixel-flush inside OmniTool's right-hand split slot via Win32 owned-window positioning (`GWLP_HWNDPARENT` + DPI-aware `SetWindowPos` + DWM frame compensation) with one-click switching (`Claude` / `Codex` / `Antigravity`), `↻ Sync`, and `Pop Out ↗`.
- **The Wiki tab replaced the Workspace Board tab** (v1.0.16): a project without a wiki shows how to make one. Each project can have an **icon** (⚙ Project) and can be taken off the list with **✕ Remove** beside the picker (click twice; files stay on disk). Codex's automatic "Guardian review" threads are kept out of the chat list.
- **Live usage and reliable chat switching** (v1.0.18): Codex usage is asked from the Codex CLI every 5 minutes (free, no message is sent). When Claude's reading is older than 10 minutes, OmniTool asks the Claude Code CLI with one tiny Haiku message (again every 10 minutes while a Claude chat is in use, and when you press **Refresh Quotas Now**), so the figures are right even when you only use the Claude desktop app. Clicking a Claude chat now opens exactly that chat: OmniTool looks up Claude Desktop's own chat id instead of the transcript id, which Claude Desktop ignored for chats it already had.
- **Honest usage figures** (v1.0.17): the Usage tab shows when each reading was taken and warns when it is old (Claude's figure only updates when a terminal Claude Code chat sends a message). A plan window whose reset time has passed shows 0% (reset) instead of the old figure. Antigravity's bars are named by pool ("Gemini models · weekly limit"), and **Refresh Quotas Now** waits for Antigravity's answer.
- **Unfinished work after a usage limit:** when a Claude or Codex chat stops because its 5-hour or weekly limit ran out, OmniTool writes a short note (asked / done / where it stopped / resume after) into `<project>/docs/unfinished/`, shows it on the Wiki tab with **Done ✓**, puts it at the top of the wiki main page, and removes it when the chat later finishes a turn. At 90% of a plan window with chats working it warns once (banner and toast). Agents can add their own summary to the note. See `docs/TELEMETRY_SPEC.md` section 5.
- **Project Mind (`ProjectMindView.tsx`, `components/mind/`):**
  - One living map of every Claude, Codex and Antigravity chat working in the project at once: the project core (a lava lamp while agents think, a black hole sized by the plan used), one crystal per agent in its own colour with braided strands (helpers hang off their parent), the files each touches with their `+/−` line counts grouped by folder, its steps, and its readable thinking floating over what it works on, with the agent's name.
  - **Active only** by default: places fade out a minute after their last step and idle agents rest, then leave. **Show full mind** (remembered in settings) shows the last 8 hours.
  - Usage limits for every agent: 5-hour and weekly plan and context fill, on each crystal and in the strip at the bottom ("unknown" when the provider gives no figure). CPU / GPU / RAM dials.
  - Inspector (activity, agents with **Open & Dock**, changed files), drag to orbit, zoom, and calm / still motion settings.
- **Chat Management, Cross-Agent Handoff & Skills Sync:**
  - Clean chat titles (no raw hex UUIDs), inline **Rename (`✎`)**, **Remove (`✕` with Restore)**, and **Cross-Agent Handoff (`⇄`)** across Claude ↔ Codex ↔ Antigravity.
  - **Per-skill linking** of OmniTool's own skills (`.claude/skills` in this repo) and the shared `<projectsRoot>/Global skills` into `~/.claude/skills` and `~/.agents/skills` (one junction per skill; existing folders are never replaced), plus **per-project `.claude/skills ↔ .agents/skills` junction sync**.
- **Native Windows Notifications & Dynamic Color-Changing Taskbar Icon (`notificationManager.ts`):**
  - Custom multi-resolution `.ico` hex icon changes color live (**orange** working, **emerald** new reply, **coral-red + `!` overlay badge** when an agent needs input), flashes the taskbar, and fires clickable Windows toast alerts.
- **Zero hardcoded paths:** All binaries, MSIX/Win32 protocols, SQLite databases, and projects are discovered dynamically at runtime.

---

## Quickstart

### First start of the app

On first start OmniTool opens **Setup check**: which helpers it found (desktop app, CLI, data folder for
Claude, Codex and Antigravity), whether Python is there (only needed for "Rebuild wiki"), and the projects
folder. Each missing item has a "How to install" link to the packed **Getting started** guide, which the Wiki
tab also shows while no project is selected, no helper is found, or demo data is on. The "Setup check" button
at the top opens it again. Demo data is **off** by default; when it is on (**Demo: ON**) the chat list and the
Mind view carry a **DEMO DATA** badge. New-chat buttons are greyed out for a helper that is not installed; a
helper found only as a CLI opens in a separate terminal window.

OmniTool also starts the installed agent desktop apps when it starts ("Start agent apps with OmniTool" in
Setup & Paths, on by default): an app already running is left alone, CLI-only agents are not started, and the
windows wait behind OmniTool. CLI chats OmniTool opens for Claude and Antigravity use `--remote-control`, so they
can be continued from the phone or web; Setup check shows each agent's Remote Control state (read only).

The guide's source is `docs/guide/*.md`; `npm run build:guide` rebuilds `resources/guide-wiki` (needs Python,
`build:win` runs it first and only warns without Python). The built guide is kept in the repo so a build without
Python still has it.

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
| [`SETUP.md`](SETUP.md) | 4-phase Agent Bootstrap Runbook for initializing `.hub/config.local.json`, projects root, per-skill links, and project scaffolds |
| [`AGENTS.md`](AGENTS.md) | Engineering rules, zero-hardcoded-path invariants, and repository map for AI coding agents editing OmniTool |
| [`CLAUDE.md`](CLAUDE.md) | `@AGENTS.md` bridge + Claude-specific `statusLine` and JSONL deduplication notes |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Main / Preload / Renderer / Win32 Desktop Docker / Notification / Telemetry architecture |
| [`docs/TELEMETRY_SPEC.md`](docs/TELEMETRY_SPEC.md) | Verified read-only file schemas, SQLite queries, Protobuf `gen_metadata` wire tags, and quota formulas |
| [`docs/GLOBAL_SKILLS_AND_TEMPLATES.md`](docs/GLOBAL_SKILLS_AND_TEMPLATES.md) | Projects root layout, work/linked folders, the three skill levels and per-skill linking, the Wiki tab and `Workspace Board.html` |
| [`docs/PORTABLE_BUILD_GUIDE.md`](docs/PORTABLE_BUILD_GUIDE.md) | Compiling, icon generation, pinning, and upgrading portable Windows builds |

---

## Third-party code

The Mind view's renderer and map (`src/renderer/src/components/mind/`) and its transcript reader
(`src/main/telemetry/mindTrail.ts`, `mindVitals.ts`) are adapted from the MIT-licensed constellation
plugin of github.com/Conflig/MIND. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

---

## Visual Themes Included

Switch themes live from the top bar at any time (restyles the app and the Wiki tab):
- **Antigravity** *(Default)* — Pure monochrome obsidian & graphite (`#0b0b0c` / `#111113`), flat hover sidebar rows, color strictly on Claude/Codex/Antigravity tags
- **Windows Vista** — Authentic Windows Vista Ultimate Aero Glass, Aurora wallpaper backdrop, Vista Orb, Start Menu sidebar, orange-stripe dialog cards, and animated Aurora Borealis **Project Mind**
- **Y2K Chrome** — Brushed metallic aluminum deck, beveled vent-slit cards, electric cyan LCD telemetry strip
- **Dark Slate** — Clean modern dark developer slate
- **Y2K Ice** — Bright early-2000s brushed silver & cobalt glass skin
