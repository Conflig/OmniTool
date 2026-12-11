# OmniTool — Agent Bootstrap Runbook (`SETUP.md`)

You are initializing **OmniTool** for the owner of this machine. Execute these four phases strictly in order.

## Non-Negotiable Safety Rules

1. **Zero hardcoded paths in tracked files:** Never write usernames, drive letters, or local directories into `src/`, `package.json`, or documentation files. Machine-specific paths belong **only** in `.hub/config.local.json` (which is gitignored).
2. **Never clobber existing agent configs:**
   - Do **not** overwrite `~/.claude/settings.json` or replace an existing `statusLine` command (Claude's `statusline.js` writes `~/.claude/state/plan-limits.json`, which OmniTool reads for zero-cost quota telemetry).
   - Do **not** connect to, restart, or kill Codex Desktop's `app-server` or `app-server-control.sock`. Open SQLite databases strictly in **read-only** mode.
   - Do **not** delete existing files in `~/.claude/skills` or `~/.agents/skills`.
3. **Never overwrite existing project docs:** When scaffolding `docs/Overview.md`, `docs/Workspace Board.html`, `AGENTS.md`, or `CLAUDE.md` inside user projects, skip any file that already exists.

---

## Phase 1 — Read-Only Local Environment Discovery

Perform a read-only check of this machine and present a concise summary table to the owner:

1. **Runtime:** Check OS (`win32`, `darwin`, `linux`), `node -v` (22.5+ or 24+ recommended), and `npm -v`.
2. **Claude Code:**
   - Locate `claude` CLI executable (check `PATH`, `$HOME/.local/bin`, `%APPDATA%/npm`).
   - Check OS URL protocol registration for `claude://` (on Windows: check `HKCU\Software\Classes\claude` or Appx package `Claude_*`).
   - Resolve Claude config directory (`$CLAUDE_CONFIG_DIR` or `$HOME/.claude`) and check whether `state/plan-limits.json` and `sessions/` exist.
3. **OpenAI Codex:**
   - Locate `codex` CLI executable (check `PATH`, `%APPDATA%/npm`, `$HOME/.local/bin`).
   - Check OS URL protocol registration for `codex://` (on Windows: check `HKCU\Software\Classes\codex` or Appx package `OpenAI.Codex*`).
   - Resolve `$CODEX_HOME` or `$HOME/.codex` and find the highest-numbered `state_*.sqlite` and `thread_history_*.sqlite` files.
4. **Google Antigravity:**
   - Locate `agy` CLI executable (check `PATH`, `%LOCALAPPDATA%/agy/bin`, `$HOME/.local/bin`).
   - Check OS URL protocol registration for `antigravity://`.
   - Resolve `$GEMINI_DIR` or `$HOME/.gemini/antigravity-cli` and check for `conversation_summaries.db`.
5. **Candidate Projects Discovery:**
   - Collect up to 15 unique existing workspace paths from:
     - Codex `state_*.sqlite` (`SELECT root_path FROM project_roots` or `threads.cwd`, read-only)
     - Antigravity `cache/last_conversations.json` keys
     - Claude `sessions/*.json` (`cwd`) or recent `~/.claude/projects/` transcripts (`cwd` field)
   - Filter to directories that currently exist on disk.

---

## Phase 2 — Ask the Owner 3 Questions (Stop and Wait for Confirmation)

Show the Phase 1 table and ask:

1. **Projects to Import:** Which discovered project folders (plus any additional folders) should be added to OmniTool's project switcher?
2. **Shared Global Skills Folder:** Where would you like your single shared skills folder stored? *(Recommend `<user-home>/ai-global/skills` if they do not have one yet.)*
3. **Project Docs Scaffolding:** For your selected projects, should I create starter `docs/Overview.md`, `docs/Workspace Board.html`, `AGENTS.md`, and `CLAUDE.md` (`@AGENTS.md`) files wherever they are missing?

**Wait for the owner's answer before writing any files.**

---

## Phase 3 — Configure Global Skills, Projects & `.hub/config.local.json`

Once the owner confirms:

### 1. Shared Global Skills Directory & Junctions
- Create the chosen global skills folder if missing, and copy `templates/global-skills/workspace-board-author/` into it so every agent knows how to update OmniTool documentation tabs.
- Inspect `$HOME/.claude/skills` and `$HOME/.agents/skills`:
  - If either is a real non-empty folder (not already a symlink/junction), copy its subdirectories into the shared global skills folder first, and back up the original folder to `skills.backup-<timestamp>` before linking.
  - On **Windows**, create directory junctions (`cmd /c mklink /J "<link>" "<target>"`) so Administrator privileges are not required.
  - On **macOS / Linux**, create symbolic links (`ln -s "<target>" "<link>"`).

### 2. Write `.hub/config.local.json`
Create `.hub/config.local.json` inside this repository (using forward slashes or properly escaped JSON strings) matching `HubConfig` in `src/shared/types.ts`:

```json
{
  "schemaVersion": 1,
  "theme": "y2k-chrome",
  "globalSkillsDir": "<resolved-global-skills-path>",
  "demoTelemetry": false,
  "agents": {
    "claude": {
      "enabled": true,
      "launchMode": "deeplink",
      "binaryPath": "<discovered-or-null>",
      "dataDir": "<discovered-claude-dir>",
      "protocolRegistered": true
    },
    "codex": {
      "enabled": true,
      "launchMode": "deeplink",
      "binaryPath": "<discovered-or-null>",
      "dataDir": "<discovered-codex-dir>",
      "protocolRegistered": true
    },
    "antigravity": {
      "enabled": true,
      "launchMode": "embedded-rc",
      "binaryPath": "<discovered-or-null>",
      "dataDir": "<discovered-antigravity-cli-dir>",
      "protocolRegistered": false
    }
  },
  "projects": [
    {
      "id": "proj-1",
      "name": "<Folder Basename>",
      "rootPath": "<Absolute Project Path>",
      "docsDir": "docs",
      "createdAt": "<ISO Timestamp>"
    }
  ],
  "activeProjectId": "proj-1"
}
```

*(Set `launchMode` to `"deeplink"` when the native desktop protocol is registered, `"embedded-rc"` for Antigravity when `antigravity://` is absent, or `"cli"` as fallback.)*

### 3. Optional Project Docs Scaffolding
For each project where the owner approved scaffolding:
- Ensure `<project>/docs/` exists.
- Copy `templates/project-docs/Overview.md` -> `<project>/docs/Overview.md` **only if absent** (replacing `{{PROJECT_NAME}}` and `{{PROJECT_PATH}}`).
- Copy `templates/project-docs/Workspace Board.html` -> `<project>/docs/Workspace Board.html` **only if absent** (replacing `{{PROJECT_NAME}}`).
- Copy `templates/project-docs/AGENTS.md` -> `<project>/AGENTS.md` **only if absent**, and create `<project>/CLAUDE.md` containing `@AGENTS.md` **only if absent**.

---

## Phase 4 — Install, Verify & Report Build Commands

1. Run `npm install` if `node_modules/` is missing.
2. Run `npm run doctor` and `npm run typecheck` to confirm zero TypeScript or configuration issues.
3. Give the owner the two commands to start or package the app:
   - Live dev mode: `npm run dev`
   - Compile Windows Portable `.exe` + instant-launch `dist/win-unpacked/OmniTool.exe`: `npm run build:win`
