# {{PROJECT_NAME}} instructions

## Every feature
Claude, Codex and Antigravity follow these steps for each feature. Use the OmniTool project folder for docs even when code lives in a separate work folder.
- Before work, read `docs/PLAN.md` and `docs/ARCHITECTURE.md`. Identify the plan item, acceptance checks, dependencies and possible conflicts. Flag any missing plan or conflict to Jakub. Never change approved goals to make the implementation appear compliant.
- Before finishing, compare the actual change and test results against that plan. Create or update one Markdown file per feature in `docs/features/`. Record the plan item, behavior, affected components and resources, checks and results, risks, gaps and next steps. Clearly label unverified work.
- Update `docs/ARCHITECTURE.md` with the feature's place in the system, interfaces and dependencies, and link its Markdown file. Update progress in `docs/PLAN.md` only where supported by evidence. Report unresolved deviations and missing checks to Jakub.
- Keep the wiki focused on what a user can do today. Update the relevant reader page and Resources for every new or changed asset. Keep agent notes, plans, verification logs and superseded designs out of navigation and search. Rebuild the wiki after documentation changes.

Use the workspace-wiki skill. Publish current user instructions from docs/Overview.md and docs/wiki/. Update the Resources inventory when assets change. Edit Markdown and rebuild with wiki.config.json. Never edit generated HTML.

## Antigravity command execution
- Keep build, test, and wiki commands inside the workspace sandbox (`BypassSandbox: false`) and invoke binaries directly without `$()` wrappers so approvals stay prefix-matchable; elevate only the single step that genuinely needs network or outside-folder access.
- To run all Antigravity commands without approval prompts, enable **Force Antigravity full command permissions (Turbo)** in OmniTool's **Setup & Paths** (or select the **Turbo** preset / **Always Proceed** in Antigravity Desktop).

Keep secrets and personal paths out of project files.
