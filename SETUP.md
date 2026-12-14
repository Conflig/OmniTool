# OmniTool — Agent Bootstrap Runbook (`SETUP.md`)

You are initializing **OmniTool** for the owner of this machine. Execute these four phases strictly in order.

## Non-Negotiable Safety Rules

1. **Zero hardcoded paths in tracked files:** Never write usernames, drive letters, or local directories into `src/`, `package.json`, or documentation files. Machine-specific paths belong **only** in `.hub/config.local.json` or `%APPDATA%/OmniTool/config.local.json`.
2. **Never clobber existing agent configs:**
   - Do **not** overwrite `~/.claude/settings.json` or replace an existing `statusLine` command (Claude's `statusline.js` writes `~/.claude/state/plan-limits.json`, which OmniTool reads for zero-cost quota telemetry).
   - Do **not** connect to, restart, or kill Codex Desktop's `app-server` or `app-server-control.sock`. Open SQLite databases strictly in **read-only** mode.
   - Do **not** delete, move, rename or back up `~/.claude/skills` or `~/.agents/skills` (Claude keeps its own `synced/` and `.trash/` there). Skills are linked **one junction per skill**, never by replacing the whole folder.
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
2. **Projects Root & Global Skills:** Which folder holds all OmniTool projects (default suggestion: the folder that contains this repo)? Shared skills then live in `<projectsRoot>/Global skills/<skill>/SKILL.md` unless the owner names another folder. *(Both can be changed later in **Setup & Paths**.)*
3. **Project Docs Scaffolding:** For your selected projects, should I create starter `docs/Workspace Board.html`, `AGENTS.md`, and `CLAUDE.md` (`@AGENTS.md`) files wherever they are missing?

**Wait for the owner's answer before writing any files.**

---

## Phase 3 — Configure Global Skills, Projects & Local Config

Once the owner confirms:

### 1. Skills (per-skill links)
- Prefer OmniTool's own button: **Setup & Paths → Save & Link Skills**. It links every skill folder of
  `<OmniTool repo>/.claude/skills` (OmniTool skills) and `<projectsRoot>/Global skills` (global skills)
  as one junction each into `<claude config dir>/skills/<skill>` and `~/.agents/skills/<skill>`.
- If you link by hand, follow the same rules: one link per skill
  (Windows `cmd /c mklink /J "<skills dir>\<skill>" "<source>\<skill>"`, macOS/Linux `ln -s`);
  skip names that already exist as real folders; report same-named links that point elsewhere and
  only change them when the owner confirms; never touch the skills folders themselves.
- Do not copy OmniTool skills into the global folder; they stay in this repo.
- Project-local skills (`<workDir>/.claude/skills` ↔ `.agents/skills`) sync with **⚠ Sync Project Skills**.

### 2. Write Local Config
Create `.hub/config.local.json` (or `%APPDATA%/OmniTool/config.local.json`) matching `HubConfig` in `src/shared/types.ts` with `"theme": "antigravity"`, `"notificationsEnabled": true`, `"projectsRoot": "<projectsRoot>"` and `"globalSkillsDir": ""` (empty = `<projectsRoot>/Global skills`).

Projects whose real work lives in another repo keep their OmniTool folder under the projects root and point at the repo:

```json
{
  "id": "proj-example",
  "name": "BigProject",
  "rootPath": "<projectsRoot>\\BigProject",
  "docsDir": "docs",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "workDir": "<path to the work repo>",
  "linkedFolders": [{ "label": "Resources", "path": "<path to the resources repo>" }]
}
```

### 3. Optional Project Docs Scaffolding
For each project where the owner approved scaffolding (always in the project folder `rootPath`, never in `workDir`):
- Ensure `<project>/docs/assets/` exists.
- Copy `templates/project-docs/Workspace Board.html` -> `<project>/docs/Workspace Board.html` **only if absent**.
- Copy `templates/project-docs/AGENTS.md` -> `<project>/AGENTS.md` and `templates/project-docs/CLAUDE.md` -> `<project>/CLAUDE.md` **only if absent**, and skip both when the work folder already has its own `AGENTS.md` (it would shadow the real rules).

---

## Phase 4 — Install, Verify & Report Build Commands

1. Run `npm install` if `node_modules/` is missing.
2. Run `npm run doctor` and `npm run typecheck`.
3. Give the owner the commands to start or package OmniTool:
   - Live dev mode: `npm run dev`
   - Compile Windows Portable `.exe` + instant-launch `dist/win-unpacked/OmniTool.exe`: `npm run build:win`
