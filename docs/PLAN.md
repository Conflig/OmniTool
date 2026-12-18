# OmniTool project plan

## Wiki and feature documentation

Requested on 16 December 2026. This is the first recorded scope in this file.

| Item | Acceptance check |
|---|---|
| W1 · Reader pages | Users can find current instructions. Agent rules, technical history, feature records and plans are absent from navigation and search. Resources lists new assets in configured folders after a rebuild. |
| W2 · Reading position | Preserve the page, open sections and scroll position across navigation, rebuilds and restarts, separately for each project. Missing pages return to Home. |
| W3 · Update wiki page | Send the selected article to Sonnet only on request. Show a shorter draft and flag contradictions. Require approval before saving the same Markdown source and rebuilding. Reject stale edits. |
| W4 · Feature records | Shared rules, new project templates and handoffs require a plan check, a feature Markdown record and an architecture update. Record gaps and verification results. |
| W5 · OmniTool project docs in wiki | Requested by owner on 19 December 2026 (supersedes W1's exclusion for the OmniTool repo's own `wiki.config.json` only): publish `docs/PLAN.md`, `docs/ARCHITECTURE.md`, technical specs, root Markdown guides, and `docs/features/*.md` via explicit `include` paths in OmniTool's `wiki/`, while keeping `resources/guide-wiki` user-only and keeping wildcard exclusion intact for project templates. |

## Stability release 1.1.0

The owner requested all review fixes and a published Windows build.

| Item | Acceptance check |
|---|---|
| S1 · Project safety | Reject stale rule edits, preserve unseen projects and keep explicit removals. Only link individual skills. Retire obsolete document opening. |
| S2 · Chats | Keep active rows in place with pins and manual ordering. Filter by project before limiting results. Scope Claude Desktop to its active account and organization. |
| S3 · Usage | Prefer account-matched data, report unavailable readings honestly and use the same context calculation throughout. Limit repeat parsing on the main thread. |
| S4 · Launch and compatibility | Check vendor keys, launch failures, CLI handoff delivery, network paths, app versions and integration signals. |
| S5 · Windows | Produce a stable install target and a portable build. Verify release artifacts and publish both to the existing private repository. |

## Windows updates 1.1.1

U1 · Launch after setup. Check the latest private GitHub release at startup and on demand. Show notes and request approval before downloading, verifying, installing and restarting. Leave portable copies untouched.

## Antigravity 2.x subagents, project sync and Turbo permissions 1.1.2

| Item | Acceptance check |
|---|---|
| A1 · Antigravity subagents | Mark spawned Antigravity child and workflow conversations (`parent_conversation_id`, `nesting_depth`, `agent_name`, `conversation_parents` and `raw_summary` parent metadata) as `subagent` with `parentId`. Hide subagents from the sidebar chat list and exclude them from unread badges and toast notifications while linking helpers to their parent in Project Mind. |
| A2 · Docked project switching | Switching the OmniTool project picker while Antigravity is docked, clicking `+ Antigravity`, or opening an existing Antigravity chat in another project updates the active project/chat in Antigravity Desktop 2.x (`Select project, current: …`, `<Name> Project Settings` menu items, `Search Conversations` fallback) and normalizes malformed `file://E:/…` / `\\E:\…` paths. |
| A3 · Optional Antigravity Turbo permissions | Provide an opt-in **Force Antigravity full command permissions (Turbo)** toggle in **Setup & Paths** (`HubConfig.antigravityTurboPermissions`, default off) that selects the **Turbo** preset on Antigravity Desktop's New Conversation composer via UI Automation (without writing to `~/.gemini`) and passes `--dangerously-skip-permissions` to `agy` CLI launches, alongside command-execution guidance in `AGENTS.md` and the Antigravity guide. |

## Verification

The code passed typechecking and the production build. The [publication checks](features/wiki-publishing.md) and [editor checks](features/wiki-review.md) passed on isolated data. [Feature rules](features/feature-records.md) were synchronized for three agents. [Reading position](features/wiki-reading.md) still needs verification in the packaged app after a restart.

[Project safety](features/project-safety.md), [chat isolation and order](features/chat-lists.md), [usage](features/usage-readings.md) and [compatibility](features/desktop-compatibility.md) passed their automated regression checks. Desktop version detection and local data checks succeeded on all three installed apps. The Windows installer and portable executable both report 1.1.0. Their checksums and packaging details are in the [Windows record](features/windows-release.md).

Manual checks still open include login switching, native docking and delivery of a handoff, comparing live usage with each account, and a Windows restart after pinning the installed shortcut. Shared rules direct agents to document and validate features. Compliance still needs review.

[U1](features/windows-updates.md) passed the automated version, integrity and packaging checks. The private download path verified the published 1.1.0 installer. A full update initiated inside the installed app remains unverified until a newer release is available.

[A1, A2 and A3](features/antigravity-sync.md) passed typechecking, the production build, PowerShell compilation of `OmniToolWinDock`, and isolated regression checks for `invoke_subagent` / `run_workflow` / `conversation_parents` child filtering, Project Mind helper linking, malformed `file://E:/…` and `\\E:\…` path normalization, Antigravity 2.x project registry resolution, and opt-in `agy --dangerously-skip-permissions` CLI args. Live UI Automation probing verified Antigravity 2.39.0's `Select project, current: …`, `<Name> Project Settings` items, `Agent permissions preset selector, current: …` -> `Turbo` menu item, and `Search Conversations` controls; interactive switching and the Turbo toggle inside a running OmniTool Split-view session remain manually unverified.

[W5](features/wiki-publishing.md) published all 28 OmniTool Markdown pages (user guides, `PLAN.md`, `ARCHITECTURE.md`, telemetry/skills/build specs, root Markdown docs, and all 11 `docs/features/*.md` records) into `wiki/` with zero broken links, while `resources/guide-wiki` and template wildcard exclusions remain unchanged.
