# Antigravity subagents and docked project sync

[Plan A1 · A2 · A3](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

## Behavior

1. **Subagent and workflow child filtering (A1):**
   - Antigravity 2.x marks `invoke_subagent` children in `conversation_summaries.db` via `parent_conversation_id`, `nesting_depth > 0`, `agent_name`, `conversation_parents` and `raw_summary` field `f17.f5` / `f17.f8` (role title), and marks `run_workflow` children via `agent_name` with `last_user_input_step_index = -1` and `raw_summary` field `f17.f6` (root ID `!= conversation_id`) / `f17.f12.f1` (`workflowParentId` and `workflowRole`).
   - `antigravityWatcher.ts` decodes both SQLite columns and `raw_summary` (`decodeAgySummaryMetadata` in `protobufLite.ts`), tags spawned sessions with `isSubagent: true`, `workerRole: 'subagent'`, `parentId`, worker `role: 'subagent'`, and human-readable helper role titles instead of generic `Antigravity Chat` rows.
   - `App.tsx` hides subagents and guardians from the sidebar chat list and `chat-order` local storage.
   - `notificationManager.ts` and `usageNotes.ts` (`isForegroundChatSession`) exclude subagents and guardians from unread `"New reply"` / `"Needs input"` badges, taskbar alert states, toast notifications, and working-chat limit counts.
   - `mindFeed.ts` excludes subagents from top-level foreground crystals and attaches Antigravity `parentId` children as helpers under their parent crystal in Project Mind (pulling in an older parent transcript when an active child references it).

2. **Docked Antigravity 2.x project switching and path normalization (A2):**
   - `projectPaths.ts` (`stripExtendedWinPrefix`, `fileUriToFsPath`, `urlToLocalPath`) normalizes malformed two-slash Windows drive URIs (`file://E:/...`, `file://e%3A/...`) written by `agy --new-project` as well as `\\E:\...` paths so they never turn into broken UNC hosts.
   - `antigravityProjects.ts` inspects `~/.gemini/config/projects/*.json` and `conversation_summaries.db` read-only, preferring valid three-slash `file:///` project entries over malformed two-slash duplicates, and resolves the exact display label shown in Antigravity Desktop's `Select project` menu.
   - `desktopDockManager.ts` (`OmniToolWinDock`) matches Antigravity 2.39.0 UI Automation controls:
     - `SetAntigravityProject` opens `New Conversation`, finds `Select project, current: …` (plus legacy `No Project` / `Where the agent runs` / `This Computer` fallbacks), parses the active project name after `current:`, strips trailing ` Project Settings` from `MenuItem` names, filters via `Search Projects` when needed, and opens `New Project` -> Windows `#32770` `Open workspace` folder dialog with a sanitized path when unregistered.
     - `SelectChatByTitle` checks the active `Conversation:` / `Project:` breadcrumb first, scans the left sidebar (ignoring utility buttons and clicking left-of-center away from `Archive` / `More options` / `Project Settings` icons), expands a matching project group header if grouped by project, and falls back to Antigravity 2.x `Search Conversations` (`Search for conversations...` + project-scored `ListItem` selection, closing cleanly with `Escape` on miss).
   - Switching projects in OmniTool's top project picker (or saving project settings / removing a project) invokes `hub:dock:syncProject` (`window.omniTool.syncDockedProject`), which switches docked Antigravity immediately or queues the switch while parked. Clicking `+ Antigravity` or opening an existing chat in another project updates or selects the target conversation/project through `agentLauncher.ts`.

3. **Optional Antigravity Turbo permissions & Markdown guidance (A3):**
   - Because Markdown rules (`AGENTS.md` / `GEMINI.md`) cannot bypass Antigravity's host security settings on their own, OmniTool exposes an opt-in checkbox in **Setup & Paths**: **Force Antigravity full command permissions (Turbo)** (`HubConfig.antigravityTurboPermissions`, default `false`).
   - When enabled, `SetAntigravityProject` in `desktopDockManager.ts` (`EnsureAntigravityTurboPreset`) inspects `Agent permissions preset selector, current: …` on Antigravity Desktop 2.x's New Conversation composer and clicks `MenuItem` `Turbo Run all commands without restrictions.` via Windows UI Automation (using pointer-click activation for Antigravity's Base UI menu trigger, with zero writes to `~/.gemini/config/config.json`). Turning the setting on in **Setup & Paths** immediately triggers a docked sync if Antigravity is active.
   - For `agy` CLI terminal launches (`terminalLaunch.ts`), `terminalArgs` adds `--dangerously-skip-permissions` only when `antigravityTurbo` is enabled.
   - `AGENTS.md`, `templates/project-docs/AGENTS.md`, and `docs/guide/ANTIGRAVITY.md` document both the OmniTool **Turbo** option and sandbox-friendly command shapes for `Auto` mode.

## Affected components and resources

- `src/shared/types.ts`, `src/main/configStore.ts`, `src/main/terminalLaunch.ts`
- `src/main/projectPaths.ts`, `src/main/antigravityProjects.ts`, `src/main/resolveEnvironment.ts`
- `src/main/telemetry/protobufLite.ts`, `src/main/telemetry/antigravityWatcher.ts`, `src/main/telemetry/mindFeed.ts`
- `src/main/notificationManager.ts`, `src/main/usageNotes.ts`
- `src/main/desktopDockManager.ts`, `src/main/agentLauncher.ts`, `src/main/index.ts`
- `src/preload/index.ts`, `src/preload/index.d.ts`, `src/renderer/src/App.tsx`
- `AGENTS.md`, `templates/project-docs/AGENTS.md`, `scripts/check-stability.cjs`, `docs/guide/ANTIGRAVITY.md`, `docs/wiki/Projects.md`, `docs/TELEMETRY_SPEC.md`

## Checks and results

- Live read-only SQLite/protobuf inspection verified classification across all 49 Desktop and 36 CLI rows in `~/.gemini/antigravity*/conversation_summaries.db` and `~/.gemini/config/projects/*.json`.
- Live Windows UI Automation probing on Antigravity Desktop 2.39.0 verified `New Conversation`, `Select project, current: …`, `<Name> Project Settings` menu items, `Search Projects`, `Agent permissions preset selector, current: …` -> `Turbo Run all commands without restrictions.`, and `Search Conversations` (`ValuePattern` + `InvokePattern`).
- Automated checks: `npm run typecheck`, `npm run build`, `npm test` (`check-wiki.cjs`, `check-stability.cjs`, `check-update.cjs`, including `terminalArgs` `--dangerously-skip-permissions` opt-in assertions), and PowerShell `Add-Type` compilation of `OmniToolWinDock` passed.

## Risks, gaps and next steps

- **Unverified live UI runs:** Full interactive docking inside a packaged OmniTool session—switching between two projects via the top dropdown while Antigravity is docked in Split view, toggling **Force Antigravity full command permissions (Turbo)** in **Setup & Paths**, registering a brand-new folder via the `#32770` `Open workspace` dialog, and selecting an off-screen chat via `Search Conversations`—remains manually unverified in a live OmniTool window.
- **Per-conversation preset scope:** Antigravity Desktop locks a conversation's permissions preset once the conversation has started (`Agent permissions preset (cannot be changed after conversation starts)`), so OmniTool applies `Turbo` on the `New Conversation` composer; already-started conversations keep the preset they were launched with unless changed globally in Antigravity's own Settings.
- **Existing malformed project files:** Previously created duplicate `~/.gemini/config/projects/*.json` entries with two-slash `file://E:/...` URIs are left untouched on disk (OmniTool is strictly read-only on `.gemini`); `antigravityProjects.ts` and `SetAntigravityProject` prefer the top/valid three-slash entry, and obsolete duplicates can be deleted manually in Antigravity's Project Settings if desired.
