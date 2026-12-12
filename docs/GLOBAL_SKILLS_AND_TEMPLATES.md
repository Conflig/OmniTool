# Multi-Project Organization, Shared Skills & Workspace Board

OmniTool keeps each project repository self-contained while letting **Claude Code**, **OpenAI Codex**, and **Google Antigravity** share both global and project-local skills plus one user-facing visual overview (`docs/Workspace Board.html`).

---

## 1. Recommended Directory Layout

```text
<any-drive>/ai-global/
└── skills/                              # Single source of truth for global skills
    └── workspace-board-author/
        └── SKILL.md                     # Teaches agents how to update Workspace Board.html

<any-drive>/projects/
├── game-snow-1/
│   ├── AGENTS.md                        # Project rules (auto-loaded by Codex & Antigravity)
│   ├── CLAUDE.md                        # Contains "@AGENTS.md" so Claude loads the same file
│   ├── .claude/skills/ <──junction──> .agents/skills/   # Project-local shared skills
│   ├── docs/
│   │   ├── Workspace Board.html         # Tab 1: Visual overview & clickable links for the user
│   │   └── assets/                      # Local images/SVGs rendered cleanly inside OmniTool
│   └── src/
```

---

## 2. Changing & Linking Your Global Skills Folder

- **Claude Code** loads user-wide skills from `~/.claude/skills/`.
- **Codex & Antigravity** load user-wide skills from `~/.agents/skills/`.

Inside OmniTool, click **Setup & Paths** (or click **`● Global Skills`** in the bottom-left sidebar footer):
1. View the live link status and exact resolved target paths for `~/.claude/skills` and `~/.agents/skills`.
2. Click **Browse…** to choose any folder on any drive (for example `D:\Users\<you>\ai-global\skills`), then click **Save & Link Skills**.
3. If your junctions previously pointed elsewhere, OmniTool copies any missing skills to the new folder and cleanly re-points both junctions (without deleting your old folder).
4. Click **Open Folder ↗** anytime to inspect or add skill folders directly.

---

## 3. Per-Project Skills Sync (`.claude/skills` ↔ `.agents/skills`)

When a repository has project-specific skills on only one side (for example `.claude/skills` without `.agents/skills`), OmniTool detects the mismatch automatically and shows a **`⚠ Sync Project Skills`** button in the project bar. Clicking it creates a safe NTFS directory junction (Windows) or symlink (macOS/Linux) so Claude, Codex, and Antigravity all discover the same project skills.

---

## 4. `docs/Workspace Board.html` — The User's Visual Project Hub

Every scaffolded project's `AGENTS.md` instructs all three agents that **`docs/Workspace Board.html` is the project's main visual overview for the user**:
- **Link, don't duplicate:** Agents add clickable relative links (`<a href="../src/index.ts">`, `<a href="./architecture.md">`) to real project files—clicking any link inside OmniTool opens that file or folder directly.
- **Local images just work:** Reference images dropped in `docs/assets/` (`.webp`, `.png`, `.jpg`, `.svg`, `.gif`, `.avif`) are resolved in memory as `data:` URIs by OmniTool so sandboxed iframes always display them cleanly.
- **Live theme matching & auto-refresh:** OmniTool restyles `Workspace Board.html` live to match your chosen theme (**Antigravity**, **Windows Vista**, **Y2K Chrome**, **Dark Slate**, **Y2K Ice**) and refreshes the tab automatically whenever an agent edits the file on disk.
