# OmniTool — Agent Bootstrap Runbook (`SETUP.md`)

You are initializing **OmniTool** for the owner of this machine. Execute these four phases strictly in order.

## Non-Negotiable Safety Rules

1. **Zero hardcoded paths in tracked files:** Never write usernames, drive letters, or local directories into `src/`, `package.json`, or documentation files. Machine-specific paths belong **only** in `.hub/config.local.json` or `%APPDATA%/OmniTool/config.local.json`.
2. **Never clobber existing agent configs:**
   - Do **not** overwrite `~/.claude/settings.json` or replace an existing `statusLine` command (Claude's `statusline.js` writes `~/.claude/state/plan-limits.json`, which OmniTool reads for zero-cost quota telemetry).
   - Do **not** connect to, restart, or kill Codex Desktop's `app-server` or `app-server-control.sock`. Open SQLite databases strictly in **read-only** mode.
   - Do **not** delete existing files in `~/.claude/skills` or `~/.agents/skills`.
3. **Never overwrite existing project docs:** When scaffolding `docs/Workspace Board.html`, `AGENTS.md`, or `CLAUDE.md` inside user projects, skip any file that already exists.

---

## Phase 1 — Read-Only Local Environment Discovery

Perform a read-only check of this machine and present a concise summary table to the owner:

1. **Runtime:** Check OS (`win32`, `darwin`, `linux`), `node -v` (22.5+ or 24+ recommended), and `npm -v`.
2. **Claude Code:**
   - Locate `claude` CLI executable (`PATH`, `$HOME/.local/bin`, `%APPDATA%/npm`).
   - Check OS URL protocol registration for `claude://` (`HKCU\Software\Classes\claude` or Appx package `Claude*`).
   - Resolve Claude config directory (`$CLAUDE_CONFIG_DIR` or `$HOME/.claude`) and check `state/plan-limits.json` and `sessions/`.
3. **OpenAI Codex:**
   - Locate `codex` CLI executable (`PATH`, `%APPDATA%/npm`, `$HOME/.local/bin`).
   - Check OS URL protocol registration for `codex://` (`HKCU\Software\Classes\codex` or Appx package `OpenAI.Codex*`).
   - Resolve `$CODEX_HOME` or `$HOME/.codex` and find the highest-numbered `state_*.sqlite` and `thread_history_*.sqlite` files.
4. **Google Antigravity:**
   - Locate `agy` CLI executable (`PATH`, `%LOCALAPPDATA%/agy/bin`, `$HOME/.local/bin`) and `Antigravity.exe` (`%LOCALAPPDATA%/Programs/antigravity/Antigravity.exe`).
   - Check OS URL protocol registration for `antigravity://`.
   - Resolve `$HOME/.gemini/antigravity` and `$HOME/.gemini/antigravity-cli` and check for `conversation_summaries.db`.
5. **Candidate Projects Discovery:**
   - Collect up to 15 unique existing workspace paths from Codex `state_*.sqlite` (stripping `\\?\` prefixes), Antigravity `conversation_summaries.db` / `cache/last_conversations.json`, and Claude `sessions/*.json` / `projects/`.

---

## Phase 2 — Ask the Owner 3 Questions (Stop and Wait for Confirmation)

Show the Phase 1 table and ask:

1. **Projects to Import:** Which discovered project folders (plus any additional folders) should be added to OmniTool's project switcher?
2. **Shared Global Skills Folder:** Where should your single shared global skills folder be stored? *(Can also be changed & re-linked anytime inside OmniTool's **Setup & Paths** modal.)*
3. **Project Docs Scaffolding:** For your selected projects, should I create starter `docs/Workspace Board.html`, `AGENTS.md`, and `CLAUDE.md` (`@AGENTS.md`) files wherever they are missing?

**Wait for the owner's answer before writing any files.**

---

## Phase 3 — Configure Global Skills, Projects & Local Config

Once the owner confirms:

### 1. Shared Global Skills Directory & Junctions
- Create the chosen global skills folder if missing, and copy `templates/global-skills/workspace-board-author/` into it.
- Inspect `$HOME/.claude/skills` and `$HOME/.agents/skills`:
  - Merge any existing skills into the shared folder and back up real folders to `skills.backup-<timestamp>` before linking.
  - On **Windows**, create NTFS directory junctions (`cmd /c mklink /J "<link>" "<target>"`).
  - On **macOS / Linux**, create symbolic links (`ln -s "<target>" "<link>"`).
- Also check each imported project for project-local `.claude/skills` vs `.agents/skills` (OmniTool can also sync these in 1 click via **⚠ Sync Project Skills**).

### 2. Write Local Config
Create `.hub/config.local.json` (or `%APPDATA%/OmniTool/config.local.json`) matching `HubConfig` in `src/shared/types.ts` with `"theme": "antigravity"` and `"notificationsEnabled": true`.

### 3. Optional Project Docs Scaffolding
For each project where the owner approved scaffolding:
- Ensure `<project>/docs/assets/` exists.
- Copy `templates/project-docs/Workspace Board.html` -> `<project>/docs/Workspace Board.html` **only if absent**.
- Copy `templates/project-docs/AGENTS.md` -> `<project>/AGENTS.md` and `templates/project-docs/CLAUDE.md` -> `<project>/CLAUDE.md` **only if absent**.

---

## Phase 4 — Install, Verify & Report Build Commands

1. Run `npm install` if `node_modules/` is missing.
2. Run `npm run doctor` and `npm run typecheck`.
3. Give the owner the commands to start or package OmniTool:
   - Live dev mode: `npm run dev`
   - Compile Windows Portable `.exe` + instant-launch `dist/win-unpacked/OmniTool.exe`: `npm run build:win`
