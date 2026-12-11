# Multi-Project Organization & Shared Global Skills

OmniTool keeps each codebase clean and self-contained while sharing one central library of agent skills across **Claude Code**, **OpenAI Codex**, and **Google Antigravity**.

---

## 1. Recommended Directory Layout

```text
<user-home>/ai-global/
└── skills/                              # Single source of truth for all agent skills
    └── workspace-board-author/
        └── SKILL.md                     # Teaches agents how to update OmniTool tabs

<any-drive>/projects/
├── game-snow-1/
│   ├── AGENTS.md                        # Project rules (read natively by Codex & Antigravity)
│   ├── CLAUDE.md                        # Contains "@AGENTS.md" so Claude reads the same file
│   ├── docs/                            # Displayed automatically inside OmniTool tabs
│   │   ├── Overview.md                  # Tab 1: Markdown project overview & sprint goals
│   │   └── Workspace Board.html         # Tab 2: Mr. Mak-style visual cards, images & architecture
│   └── src/
└── saas-backend/
    ├── AGENTS.md
    ├── CLAUDE.md
    └── docs/
```

---

## 2. How Shared Global Skills Linking Works

- **Claude Code** loads user-wide skills from `~/.claude/skills/`.
- **Codex, Antigravity, and ACP agents** load user-wide skills from `~/.agents/skills/`.

Both `SETUP.md` and OmniTool's **Settings -> Link Global Skills** button link `~/.claude/skills` and `~/.agents/skills` to your chosen global skills folder:

- **Windows:** Uses NTFS Directory Junctions (`mklink /J`), which work out-of-the-box on standard user accounts **without** requiring Administrator elevation or Developer Mode.
- **macOS / Linux:** Uses standard POSIX symbolic links (`ln -s`).

Any existing skills in either folder are merged into your shared folder before creating the link so nothing is ever lost.

---

## 3. Authoring `Workspace Board.html` With Agents

Each initialized project includes `docs/Workspace Board.html`—a standalone, zero-build HTML file styled to match OmniTool that stores:
1. **Reference Images & Wireframes** (local relative image paths inside `docs/assets/` or inline SVG diagrams)
2. **Pinned Engineering Notes & Reusable Prompts**
3. **Code Architecture Module Cards** (key directories, entry points, invariants, and ownership notes)

Because `workspace-board-author/SKILL.md` is installed in your shared global skills folder, you can tell **Claude**, **Codex**, or **Antigravity** in any project chat:

> *"Update our Workspace Board with an architecture diagram of the new matchmaking service and add our three latency invariants to pinned notes."*

The agent edits `docs/Workspace Board.html` directly inside that project directory, and OmniTool refreshes the tab immediately.
