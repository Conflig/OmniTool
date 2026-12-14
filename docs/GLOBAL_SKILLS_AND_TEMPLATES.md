# Projects Root, Skills & Project Docs

OmniTool keeps every project in one **projects root**, links skills per skill so Claude, Codex and
Antigravity all see them, and shows each project's visual docs (Wiki, Workspace Board, AGENTS.md).

---

## 1. Directory Layout

```text
<projectsRoot>/                          # chosen in Setup & Paths (default: the folder holding OmniTool)
├── OmniTool/                            # this repo
│   └── .claude/skills/                  # OmniTool-owned skills (source of truth)
│       ├── workspace-board-author/      #   how to edit docs/Workspace Board.html and wiki/
│       ├── workspace-wiki/              #   builds wiki/ from Markdown (scripts/build_wiki.py, templates/wiki.config.json)
│       └── agent-handoff/               #   how to continue / write a ⇄ handoff
│   (.agents/skills is a local junction to .claude/skills, git-ignored)
├── Global skills/                       # shared skills for every project (<skill>/SKILL.md)
├── MyGame/                              # "New project" creates <projectsRoot>/<Name>/
│   ├── AGENTS.md  CLAUDE.md             # starter rules (CLAUDE.md = "@AGENTS.md")
│   ├── wiki.config.json                 # workspace-wiki config (title = project name)
│   ├── wiki/index.html                  # built wiki → shown as the first tab ("Wiki")
│   ├── docs/Workspace Board.html        # one-page visual board
│   └── .hub/handoffs/                   # ⇄ handoff briefs
└── BigProject/                          # project folder only; the real work lives elsewhere:
    ├── wiki/  notes …                   #   workDir     = <other drive>/big-project-repo   (chats start here)
                                         #   linkedFolders = [{ label: "Resources", path: <art repo> }]
```

## 2. Project Model: Project Folder, Work Folder, Linked Folders

| Field | Meaning |
|---|---|
| `rootPath` | The OmniTool project folder: wiki, docs, `.hub/handoffs`, scaffolded starter files. |
| `workDir` (optional) | Where chats start (Claude `folder=`, Codex `path=`, Antigravity project, `agy --new-project`). Defaults to `rootPath`. Use it when the real work is a separate repo that must not move. |
| `linkedFolders` (optional) | `{ label, path }[]` shown as **📁** quick buttons; wiki links may open files inside them. |

- **Chat filtering:** a chat belongs to the project when its cwd is inside `rootPath` **or** `workDir`
  (case-insensitive, `\\?\`-safe). This drives the chat list, Project Mind and notifications.
- **Writes go to `rootPath` only:** handoff briefs and scaffolded files are never written into `workDir`.
- **AGENTS.md tab:** shows `rootPath/AGENTS.md`, else `workDir/AGENTS.md`, and says which one.
- **Project skills** (`.claude/skills ↔ .agents/skills` sync button) are checked in the **work folder**,
  because that is where agents load them.
- Edit all three in **⚙ Project**.

## 3. Skill Levels

| Level | Lives in | Visible to |
|---|---|---|
| **OmniTool skills** | `<OmniTool repo>/.claude/skills/<skill>` | every project (linked per skill) |
| **Global skills** | `<projectsRoot>/Global skills/<skill>` (or the folder set in Setup & Paths) | every project (linked per skill) |
| **Project skills** | `<workDir>/.claude/skills` with `.agents/skills` as a junction | that project only |

### Per-skill linking (Setup & Paths → **Save & Link Skills**)

- **Claude Code** loads user skills from `<claude config dir>/skills/`; **Codex & Antigravity** from
  `~/.agents/skills/`.
- For every skill folder that holds a `SKILL.md` (OmniTool skills first, then global skills) OmniTool
  creates one junction `<skills dir>/<skill> → <source>/<skill>` in both folders.
- The skills folders themselves are **never** renamed, moved, backed up or replaced (Claude keeps its
  own `synced/` and `.trash/` there).
- A **real folder** with the same name is skipped and reported.
- A **link with the same name pointing elsewhere** is reported as a conflict. It is re-pointed only
  after you press **Repoint**.
- **Dangling links** that point into a source folder (skill deleted or renamed there) are removed.
- If a skills folder is itself a junction (old OmniTool versions linked the whole folder), that side
  is blocked and reported; replace it with a real folder by hand.
- If the same skill name exists in both sources, the OmniTool skill wins and the global one is
  reported as a duplicate.
- The result list in Setup & Paths shows OmniTool skills and global skills as two groups.
- The sidebar footer shows **Global Skills: N linked ✓** or **N to check…** from a read-only check.

## 4. Wiki Tab (`<rootPath>/wiki/index.html`)

- Shown as the **first tab** when `wiki/index.html` exists (or when `wiki.config.json` exists, with a
  **Build wiki** button).
- Built by the **workspace-wiki** OmniTool skill from the project's Markdown:
  **⟳ Rebuild wiki** runs `python <OmniTool repo>/.claude/skills/workspace-wiki/scripts/build_wiki.py --config <rootPath>/wiki.config.json`
  (python found via `where.exe`) and shows the output.
- New projects created under the projects root get `wiki.config.json` from the skill's template
  (title = project name), when the template exists and the file is absent.
- Served through the privileged `omnitool-file:` protocol. The URL path mirrors the absolute path
  (`omnitool-file://local/<drive>:/…`), so relative links like `../../../Other/x.png` resolve as on disk.
- **Only files inside the project's allowed roots are served or opened**: `rootPath`, `workDir`,
  `linkedFolders`. Real paths are compared, so junctions that point outside are rejected, as are `..`
  escapes and sibling folders with the same prefix.
- **Navigation:** HTML links stay in the frame (◀ ▶ ⌂ Home ↻ buttons, **Open in browser**). Links to
  non-HTML files (`.md`, `.tscn`, `.blend`, images, folders) and `file:///` URLs open natively;
  http(s) opens in the default browser.
- The wiki's own JS (search, `fetch`, `localStorage`) runs. The frame has its own origin, so it cannot
  reach OmniTool's window.
- OmniTool watches `wiki/` and reloads the current page when files change.

## 5. `docs/Workspace Board.html`

- **Link, don't duplicate:** relative `<a href>` links to real project files open that file or
  folder directly.
- **Local images just work:** images under `docs/assets/` are inlined as `data:` URIs for the
  sandboxed frame.
- **Live theme & auto-refresh:** restyled live to match the OmniTool theme; refreshed when the file changes.
- See the `workspace-board-author` skill for authoring rules (Wiki and Board).
