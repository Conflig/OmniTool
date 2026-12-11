# Project Instructions (`AGENTS.md`)

- **At the start of every new conversation**, read `docs/Overview.md` (or `docs/README.md` / `README.md`) first to understand what this project is, its goals, and its current architecture before planning or editing.
- **Shared knowledge lives in repo docs, not private agent memory:** Claude, Codex, and Antigravity cannot read each other's memory, so record durable architectural decisions, traps, and workflow notes inside project docs.
- When completing major features, refactors, or research tasks, keep `docs/Overview.md` and `docs/Workspace Board.html` up to date using the `workspace-board-author` skill if requested.
- Do not commit secrets, `.env` files, or personal machine paths.
