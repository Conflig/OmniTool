---
name: workspace-board-author
description: Create and update visual project documentation in docs/Overview.md and docs/Workspace Board.html for OmniTool. Use whenever the user asks to document architecture, save research notes, add reference images/diagrams, or update the Workspace Board.
---

# Workspace Board Authoring Skill

OmniTool renders two primary documentation files inside each project's `docs/` folder:

1. `docs/Overview.md` — Clean Markdown executive summary, sprint objectives, repo map, and key technical decisions.
2. `docs/Workspace Board.html` — Self-contained, zero-dependency HTML dashboard storing **Code Architecture Cards**, **Pinned Notes / Invariants**, **SVG System Diagrams**, and **Reference Image Galleries** (`docs/assets/*`).

## Authoring Rules

- **Self-Contained HTML:** Keep `docs/Workspace Board.html` completely standalone (inline CSS and optional vanilla JS, no external CDN dependencies required to read offline).
- **Preserve Existing Content:** Read the current `docs/Workspace Board.html` before editing; update or append sections without deleting earlier reference images or notes unless asked.
- **Relative Asset Links:** Save generated diagrams or copied reference images under `docs/assets/` and reference them via relative paths (`./assets/diagram.svg`) so the board renders anywhere.
- **Keep Concise & Scannable:** Prefer structured cards, tables, inline SVG architecture blocks, and exact file paths (`src/...`) over walls of prose.
