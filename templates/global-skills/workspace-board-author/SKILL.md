---
name: workspace-board-author
description: Update docs/Workspace Board.html — the main visual project overview and documentation hub shown in OmniTool. Use whenever the user asks to add something to the project docs, update the overview, document architecture, save research notes, link project files, or add reference images/diagrams.
---

# Workspace Board Authoring Skill

`docs/Workspace Board.html` is the project's **main visual overview for the user** inside OmniTool.

## Authoring Rules

- **Link Everything, Don't Duplicate:** Treat `docs/Workspace Board.html` as an interactive index & visual dashboard linking to real files in the repository (`<a href="../src/main.ts">`, `<a href="./notes.md">`, `<a href="../AGENTS.md">`). Clicking any relative link in OmniTool opens that file or folder directly.
- **Self-Contained Clean HTML:** Keep `docs/Workspace Board.html` standalone (inline dark-monochrome CSS, optional vanilla JS, zero external CDN dependencies required offline).
- **Preserve Existing Content:** Read the current `docs/Workspace Board.html` before editing; update or append sections without deleting earlier links, notes, or reference images unless asked.
- **Relative Asset Links:** Save diagrams or screenshots under `docs/assets/` and embed them via relative paths (`./assets/diagram.svg`).
- **Keep Concise & Scannable:** Prefer structured cards, clickable file links, tables, and inline SVG architecture blocks over walls of prose.
