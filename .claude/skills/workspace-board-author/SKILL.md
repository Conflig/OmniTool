---
name: workspace-board-author
description: Update an OmniTool project's visual docs — docs/Workspace Board.html and, when the project has one, the HTML wiki in wiki/ (shown as the Wiki tab). Use whenever the user asks to add something to the project docs or wiki, update the overview, document architecture, save research notes, link project files, or add reference images/diagrams.
---

# Workspace Board & Wiki Authoring Skill

OmniTool shows two kinds of visual project docs from the **project folder** (`rootPath`):

1. **`wiki/index.html`** (optional) — a multi-page HTML wiki. When it exists OmniTool shows it as the
   first tab (**Wiki**), served through its `omnitool-file:` protocol.
2. **`docs/Workspace Board.html`** — a single-page dashboard (the **Workspace Board** tab).

The project folder can differ from the **work folder** where chats start (for example a game repo
elsewhere). Docs always live in the project folder; never write them into the work folder unless the
project's rules say so.

## Wiki rules (`wiki/`)

- **Relative links work like on disk.** The wiki URL path mirrors the absolute path, so
  `<a href="../../OtherRepo/notes.md">` or `<img src="../../../Art/x.png">` resolve exactly as they
  would in Explorer.
- **Only the project's folders are reachable.** OmniTool serves and opens files only inside the project
  folder, the work folder and the project's linked folders. Links outside them are blocked.
- **HTML pages open inside the Wiki tab; everything else opens natively.** Links to `.md`, `.tscn`,
  `.blend`, images, folders or `file:///` URLs open in the default app / Explorer; `http(s)` links
  open in the browser. So link real files instead of copying them.
- **Keep it self-contained and offline.** Inline CSS/JS, no CDN. The wiki's own JS (search, filters)
  runs; it may use `fetch` for its own files and `localStorage`.
- OmniTool reloads the current page automatically when files in `wiki/` change.

## Workspace Board rules (`docs/Workspace Board.html`)

- **Link Everything, Don't Duplicate:** Treat it as an interactive index linking to real files
  (`<a href="../src/main.ts">`, `<a href="./notes.md">`, `<a href="../AGENTS.md">`). Clicking a relative
  link in OmniTool opens that file or folder directly.
- **Self-Contained Clean HTML:** Standalone (inline CSS, optional vanilla JS, no external CDN).
  OmniTool restyles it live to match its theme without changing the file.
- **Relative Asset Links:** Save diagrams or screenshots under `docs/assets/` and embed them via
  relative paths (`./assets/diagram.svg`); OmniTool inlines them so the sandboxed frame shows them.

## For both

- **Preserve Existing Content:** Read the current page before editing; update or append sections
  without deleting earlier links, notes, or reference images unless asked.
- **Keep Concise & Scannable:** Prefer structured cards, clickable file links, tables and inline SVG
  over walls of prose.
- **No machine paths in tracked repos** unless the project's own rules allow them.
