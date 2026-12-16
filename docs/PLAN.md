# OmniTool project plan

## Wiki and feature documentation

Requested on 16 December 2026. This is the first recorded scope in this file.

| Item | Acceptance check |
|---|---|
| W1 · Reader pages | Users can find current instructions. Agent rules, technical history, feature records and plans are absent from navigation and search. Resources lists new assets in configured folders after a rebuild. |
| W2 · Reading position | Preserve the page, open sections and scroll position across navigation, rebuilds and restarts, separately for each project. Missing pages return to Home. |
| W3 · Update wiki page | Send the selected article to Sonnet only on request. Show a shorter draft and flag contradictions. Require approval before saving the same Markdown source and rebuilding. Reject stale edits. |
| W4 · Feature records | Shared rules, new project templates and handoffs require a plan check, a feature Markdown record and an architecture update. Record gaps and verification results. |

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

## Verification

The code passed typechecking and the production build. The [publication checks](features/wiki-publishing.md) and [editor checks](features/wiki-review.md) passed on isolated data. [Feature rules](features/feature-records.md) were synchronized for three agents. [Reading position](features/wiki-reading.md) still needs verification in the packaged app after a restart.

[Project safety](features/project-safety.md), [chat isolation and order](features/chat-lists.md), [usage](features/usage-readings.md) and [compatibility](features/desktop-compatibility.md) passed their automated regression checks. Desktop version detection and local data checks succeeded on all three installed apps. The Windows installer and portable executable both report 1.1.0. Their checksums and packaging details are in the [Windows record](features/windows-release.md).

Manual checks still open include login switching, native docking and delivery of a handoff, comparing live usage with each account, and a Windows restart after pinning the installed shortcut. Shared rules direct agents to document and validate features. Compliance still needs review.

[U1](features/windows-updates.md) passed the automated version, integrity and packaging checks. The private download path verified the published 1.1.0 installer. A full update initiated inside the installed app remains unverified until a newer release is available.
