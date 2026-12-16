---
name: workspace-wiki
description: Create, rebuild or extend a project's Wikipedia-style HTML wiki from its Markdown docs (sidebar categories, search, contents box, backlinks, asset-list and task pages), the wiki OmniTool shows in its Wiki tab. Use when a workspace needs documentation pages built or refreshed, when a page, category, source folder or resource list is added, or when wiki links or images look broken.
---

# workspace-wiki

One generic builder turns a project's Markdown into a static, offline HTML wiki. Every project's
workspace documentation is built the same way; only a small JSON config differs.

## The rule: Markdown is the source

Edit the `.md` files (and the `*.resources.json` / `*.tasks.json` lists), never the generated
HTML. Every build rewrites the HTML it owns. The Markdown is what AI agents read, so it must
stay complete on its own.

## Writing a reader-facing wiki

Publish current user guidance by default. Write for the person using the project. State what works, how to use it and any limits they will encounter. Replace superseded instructions in place. Omit plan comparisons, change histories, implementation diaries, test logs, internal prompts and duplicated explanations. Check claims against the implementation. Flag contradictions to the owner rather than choosing an unsupported version.

Read `docs/PLAN.md` and `docs/ARCHITECTURE.md` before feature work. Verify the result against the plan, update its record under `docs/features/`, link it from the architecture and report gaps. Keep these records outside the reader selection. Use `docs/Overview.md` and `docs/wiki/` for new projects. When curating an existing wiki with broad globs, replace them with a deliberate list of reader pages. Preserve the underlying documents and existing resource lists.

Whenever you create, change or move an asset, update Resources in the same task. Record its purpose, source files, outputs and preview in the relevant inventory. Check the rebuilt Resources page and its links. A file in a tracked folder appears automatically after rebuilding. Use named inventory entries when context or related files matter.

Start with the questions the project owner comes to the wiki to answer. Use the project's existing sections and names. For a game like SNOW, use these as a model:

| Section | What the reader should find |
|---|---|
| Game Design | What the player does, how it should feel and why a decision matters. Use a short example from play. Identify proposals and open decisions. |
| Art Bible | The intended look and the visual cues that produce it. Put relevant scans, concepts or screenshots beside the rule they illustrate. Caption the specific detail to look for. For a material bake, align color, height and normal in one row per sample and link to full-size assets or scale information. |
| Systems | What is live, being built, awaiting review or due for a rebuild. For each system identify its inputs, its consumers and what depends on it working. Trace a concrete event through the systems. Date the status and check the feature page or current implementation when an older plan disagrees. |
| Resources | Asset inventories, originals, measurements and full reference sets. Keep an existing Resources section when curating the rest of the wiki. |

List reader-facing Markdown in each source's `include` array. Use `pages` for names and order and `categories` for navigation. Wildcards skip standard agent records under `docs/features/`, `docs/PLAN.md`, `docs/ARCHITECTURE.md` and root agent rules. An explicit source path can include a technical reference when requested. Unfinished work remains on Home until resolved and stays out of search and sidebar lists.

When updating a subject, edit its existing page where the reader already looks. After rebuilding, check the actual page for its examples, captions and working links. A picture listed in Resources can also appear on the design page that explains it, using the same image file.

### Full-resolution sources for image analysis

For every screenshot or texture used as visual evidence, keep a direct link to the highest-resolution source file in the page's Markdown. For a texture set, link each original map individually and label its channel. A gallery may display a smaller preview or contact sheet. Place the original links beside it so an agent reading the Markdown can open the files directly.

When analyzing a feature, open the linked original and check its pixel dimensions. If the image viewer shrinks it, inspect the relevant area at native resolution (one image pixel per displayed pixel), using crops as needed. Use the overview to locate the feature. When only a reduced image is available, record that limitation. When a higher-resolution source becomes available, update the Markdown link and verify the published link reaches that file.

## Build

```
python <skill>/scripts/build_wiki.py --config <project>/wiki.config.json [--check] [--out PATH]
```

- Stdlib only, Python 3.10+. Relative paths in the config resolve against the config's folder.
- Output goes to `out` (default `wiki` beside the config). OmniTool's Wiki tab shows
  `<project folder>/wiki/index.html`, so keep the default unless told otherwise.
- `--check` renders in memory, compares with the files on disk and writes nothing. It prints
  `out of date: <file>` lines (exit 1) or `Wiki is current.` Run it right after a build: it must be clean.
- The build prints a summary: page counts per category, images, resource paths missing, pages it
  could not place, and the **BROKEN links / BROKEN images / broken #anchors** lists. Those point at
  mistakes in the Markdown sources (or at moved files). Report them; fix them in the sources, not the HTML.
- It only deletes files it generated earlier (listed in `wiki/.wiki-manifest.json`).

## Start a wiki for a new project

1. Copy `templates/wiki.config.json` to `<project>/wiki.config.json`.
2. Set `title`, `projectRoot` (the folder holding the code/assets the docs mention) and `sources`
   (the folders holding `.md` pages).
3. Set `resources.track` to dedicated asset folders. List categories with `match` rules, then run the build. Look at "Pages I could not place" and
   add rules until it is empty. Add `pages` entries for friendly names and a deliberate order.
4. Run `--check`, then screenshot (see Checks) and look at the pictures.

## Config reference (JSON; keys starting with `_` are ignored)

| Key | Meaning |
|---|---|
| `title`, `subtitle` | Wiki name (sidebar, tab titles) and optional small text next to it. |
| `out` | Output folder, default `wiki`. |
| `projectRoot` | Root for repo-relative links and for shortening shown paths. Links to scripts, scenes, folders and other non-doc files become `file:///` URLs (OmniTool opens them natively). Missing targets show red and are listed as broken. |
| `linkRoots` | Extra roots, optional. |
| `sources[]` | `{root, mount, include}`. `root` real folder; `mount` virtual path prefix (`""` for none); `include` globs, default `["**/*.md"]`. A page's virtual path is `mount/path-inside-root`. Links in the docs resolve against virtual paths first, then against real paths, so mounting a folder where the docs expect it (for example art pages that live beside their images, mounted at `docs/design/art-style`) makes old links work. Longest mount wins. |
| `pages[]` | `{path, name}` in sidebar order; `path` is the virtual path. Unlisted pages follow alphabetically, named by their first heading (duplicates get the folder in brackets). |
| `categories[]` | Ordered `{id, name, slug, blurb, match[], sub[]}`. `match` entries are exact virtual paths or globs (`**` crosses folders, `*` and `?` do not). Exact paths beat globs; globs are tried in category order. `sub[]` is `{name, match[]}` sidebar sub-groups. Every page lands in exactly one category. |
| `fallbackCategory` | Category id for unmatched pages (they are still printed). |
| `intro`, `introNote`, `footer` | Main-page text. `intro` and `introNote` are HTML (`{pages}` = page count); `footer` is plain text. |
| `notices` | Optional. `{dir, title}`, default `{"dir": "docs/unfinished", "title": "Unfinished work"}` when that folder exists; `false` turns it off. Each `.md` there is shown as a highlighted box at the top of the main page (agent/vendor colour, when it stopped, its reason and reset, and the first bullets: the `## Agent summary` bullets when filled, else "What it was asked" and "What was done") and is built as a normal page in its own category. Front matter (`vendor`, `chat`, `stopped`, `reset`/`resets`, `reason`) is read and not shown; `<!-- agent-summary -->` markers are hidden. OmniTool writes these notes when a chat stops on its usage limit. Without the folder the output is unchanged. |
| `resources` | Optional. `dir`: folder of `*.resources.json`; `category`: category id for those pages (created as "Resources" if absent); `thumbnails`: default folder of `<asset id>.png`; `tasks`: list of `*.tasks.json` files, each becomes a page. |

### Resources list format (`"format": "resources"`; the older id `"mrmak-resources"` is read too)

`resources.track` is a list of folders relative to the config. Each build lists files recursively under Resources → Asset files, skipping hidden files, Markdown, import metadata and exact files in named inventories. Use asset folders only. Keep build output, personal data and technical notes out of them.

`{format, version, title, summary, sourceRoot, gameRoot, thumbnails, assets[]}`. Each asset has
`id`, `title`, optional `group` (section heading), `note` (inline Markdown), `sources[]` (paths
relative to `sourceRoot`; a `*` links the folder above it), `game[]` (relative to `gameRoot`,
`res://` allowed), optional `preview`, `image` (absolute thumbnail path) and `expect` (`"920x430"`,
`"1280x?"`; checked against the first `.psd`/`.png` source's real pixel size, shown as a tick or cross).
Thumbnails are `<thumbnails>/<asset id>.png`; a placeholder shows when missing.

### Tasks list format (`*.tasks.json`)

`{title, summary, root, tasks[]}` with each task `{id, label, description, confirm?, danger?, script, args[]}`.
The page shows each task with its description and the PowerShell command that runs it.

## What the markdown converter handles

ATX headings (GitHub-style ids, deduplicated), paragraphs, bold/italic/code/strike, fenced code,
blockquotes, nested ordered/unordered/task lists, pipe tables with alignment and escaped pipes,
images with titles, links with `<angle>` targets and spaces, reference links, bare URLs,
horizontal rules and allow-listed inline HTML (`br`, `img`, `details`, `a`, ...; other tags are
escaped). Not supported: indented code blocks, footnotes, setext headings, syntax highlighting.
The first `# H1` becomes the page title.

## Images and links

- Images on the same drive as the wiki are linked in place by relative path (nothing copied);
  images on another drive are copied into `wiki/media/`. Do not make the project folder hold
  copies of big pictures just for the wiki.
- Links between pages are relative `.html` paths with `#fragments` kept. No root-absolute URLs and
  no network resources, so the site works from `file://` and through OmniTool's path-mirroring protocol.
- External `http(s)` links open in a new tab.

## Checks

1. Build; read the BROKEN lists in the summary.
2. `--check` must say `Wiki is current.`
3. Look at it: headless Edge, for example
   `"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=new --disable-gpu --window-size=1400,1000 --screenshot=<png> file:///<out>/index.html`
   Open the picture and check the main page, one long page and one page with images or tables.
4. Search runs from `search-index.js` (loaded on first use); it can be tested with a small page that
   loads `wiki.js`, sets `#q` and reads `#results` through Edge's `--dump-dom`.

## Extending

- New page: add the `.md` under a source folder; add a `pages` entry if it needs a friendly name or position, and a `match` rule if no category fits.
- New source folder: add a `sources` entry (with the `mount` the docs link to).
- New asset list: drop a `*.resources.json` in `resources.dir`. New task page: add its file to `resources.tasks`.
- Changing look or behaviour for all projects: edit `assets/wiki.css`, `assets/wiki.js` or `scripts/build_wiki.py`, then rebuild every project's wiki and `--check` it.

## Theme from OmniTool

The wiki's colours are CSS variables on `:root` (`--bg --paper --fg --muted --link --visited
--border --border-soft --head --code --accent --box --th --broken --side --mark --task`, see
`assets/wiki.css`). Inside OmniTool's Wiki tab the page posts `{type:"omnitool-wiki-ready"}` to its
parent, and OmniTool answers (and sends again on every theme change) with
`{type:"omnitool-theme", theme:"<name>", vars:{"--bg":"#…", …}}`. `wiki.js` sets those variables
and keeps the last theme in localStorage so the next page opens in it. In a plain browser nothing
arrives and the built-in light/dark colours apply. Keep new colours as variables so themes reach them.

## Wikis that ship to other people

Set `"showSource": false` in the config of a wiki that leaves this PC (for example OmniTool's packed
Getting started guide): it drops the "Source:" line, which shows the local path of each Markdown file.
Check the built HTML for local paths (`grep -r "file:///"`) before shipping it.
