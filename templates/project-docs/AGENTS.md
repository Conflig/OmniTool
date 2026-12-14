# Project Instructions (`AGENTS.md`)

- **User-Facing Project Overview (`docs/Workspace Board.html`):** `docs/Workspace Board.html` is this project's main visual documentation page for the user inside OmniTool. Whenever the user asks to **add something to the docs**, **update project docs**, **update the overview**, or **document a feature/note/diagram/link**, update `docs/Workspace Board.html` directly.
- **Link, Don't Duplicate:** Keep `docs/Workspace Board.html` as a clean visual hub that links directly to real project files, docs, scripts, and `docs/assets/` images (for example `<a href="../src/index.ts">` or `<a href="./architecture.md">`) instead of copying whole files into it.
- **Project Wiki:** If `wiki/index.html` exists, it is built from the Markdown docs by `wiki.config.json` (workspace-wiki skill): edit the Markdown sources and rebuild instead of editing the generated HTML.
- **Start of Every New Chat:** Read `docs/Workspace Board.html` (plus `docs/README.md` or `README.md` if present) at the start of a new conversation to understand the project's goals, structure, and links before planning or editing.
- **Shared Knowledge Lives in Repo Docs, Not Private Agent Memory:** Claude, Codex, and Antigravity cannot see each other's private memory — record durable decisions, traps, and architecture notes in repo docs and link them on `docs/Workspace Board.html`.
- Do not commit secrets, `.env` files, or personal machine paths.
