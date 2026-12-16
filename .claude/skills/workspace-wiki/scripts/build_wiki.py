"""Build a project's wiki: its Markdown docs as a static, Wikipedia-style HTML site (stdlib only).

Run: python build_wiki.py --config <wiki.config.json> [--out PATH] [--check]

The Markdown pages stay the source of truth (people and AI agents read them), so this script
never edits them: it turns the Markdown folders named in the config, plus optional asset lists
(*.resources.json) and task lists (*.tasks.json), into plain HTML that opens from disk in any
browser and in OmniTool's Wiki tab. Edit the .md sources, then rerun this. Edits made to the
generated HTML are overwritten.

Why it is built this way:
- Everything project-specific lives in the config (title, source folders and their virtual
  mount paths, curated page names and order, categories and the rules that place pages in
  them, intro text, asset lists, project roots), so every project's documentation is built
  the same way by one script. See ../SKILL.md and ../templates/wiki.config.json.
- A source folder is "mounted" at a virtual path (Concepts/art-style mounted at
  docs/design/art-style), so docs that link a page by its virtual path keep resolving even
  when the page lives beside its images in another repo.
- No network, no root-absolute URLs: every link between pages and every image is a relative
  path, because the viewer serves files through a protocol that mirrors the absolute path.
- Images that live on the same drive as the wiki are linked in place (relative path), not
  copied, so a big picture folder is not duplicated. Images on another drive are copied into
  wiki/media/.
- Links to scripts, scenes and folders become file:/// URLs that the viewer opens natively.
- Search works from file://, so the index is a .js file (window.WIKI_INDEX) loaded on demand,
  not fetched JSON.
- --check renders everything in memory and compares with the files on disk, so it can tell if
  a page is out of date without writing anything. Output has no build timestamps for this.
- It only ever deletes files it generated earlier (listed in wiki/.wiki-manifest.json).
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import html as htmllib
import json
import os
import posixpath
import re
import shutil
import sys
from collections import defaultdict
from pathlib import Path
from urllib.parse import quote, unquote

ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets"
MANIFEST = ".wiki-manifest.json"

# Filled in by configure() from the config file; the rest of the module reads these.
ROOT = Path(".")                     # projectRoot: base for repo-relative links and shown paths
LINK_ROOTS: list[Path] = [ROOT]      # projectRoot first, then linkRoots
SITE_TITLE = "Wiki"
SITE_SUBTITLE = ""
DEFAULT_OUT = Path("wiki")
SOURCES: list[tuple[Path, str, list[str]]] = []   # (real folder, mount, include globs)
MOUNTS: list[tuple[Path, str]] = []               # same, longest root first, for path mapping
FRIENDLY: dict[str, str] = {}
ORDER: dict[str, int] = {}
CATEGORIES: list[tuple[str, str]] = []
CAT_NAME: dict[str, str] = {}
CAT_SLUG: dict[str, str] = {}
CAT_BLURB: dict[str, str] = {}
CAT_RULES: list[tuple[str, list[str], list[tuple[str, list[str]]]]] = []
FALLBACK_CAT = ""
INTRO_HTML = ""
INTRO_NOTE = "{pages} pages."
# False for a wiki that ships to other people (e.g. packed into an app): hides the "Source:" line,
# which shows the local path of the Markdown file.
SHOW_SOURCE = True
FOOTER = "Generated from the Markdown sources. Edit the sources, not this page."
RESOURCES_DIR: Path | None = None
TRACKED_DIRS: list[Path] = []
RESOURCES_CAT = "resources"
THUMBS_DEFAULT: Path | None = None
TASK_FILES: list[Path] = []
# Notices: Markdown notes (one per unfinished task, e.g. a chat that stopped on its usage limit)
# shown as highlighted boxes at the top of the main page and built as normal pages too.
NOTICES_DIR: Path | None = None
NOTICES_TITLE = "Unfinished work"
NOTICES_MOUNT = "unfinished"
NOTICES_CAT = "_notices"


def glob_regex(pattern: str) -> re.Pattern:
    """Path glob: ** crosses folders, * and ? stay inside one path segment."""
    out, i = "", 0
    while i < len(pattern):
        c = pattern[i]
        if pattern.startswith("**/", i):
            out += "(?:.*/)?"
            i += 3
            continue
        if c == "*":
            if pattern.startswith("**", i):
                out += ".*"
                i += 2
                continue
            out += "[^/]*"
        elif c == "?":
            out += "[^/]"
        else:
            out += re.escape(c)
        i += 1
    return re.compile("^" + out + "$")


def has_glob(p: str) -> bool:
    return any(ch in p for ch in "*?")


def matches(vpath: str, patterns: list[str]) -> bool:
    return any(glob_regex(p).match(vpath) for p in patterns if has_glob(p)) or vpath in patterns


def configure(cfg: dict, base: Path) -> None:
    """Load the config's settings into this module's globals. Relative paths resolve against `base`."""
    global ROOT, LINK_ROOTS, SITE_TITLE, SITE_SUBTITLE, DEFAULT_OUT, SOURCES, MOUNTS, FRIENDLY, ORDER
    global CATEGORIES, CAT_NAME, CAT_SLUG, CAT_BLURB, CAT_RULES, FALLBACK_CAT, INTRO_HTML, INTRO_NOTE
    global SHOW_SOURCE, FOOTER, RESOURCES_DIR, RESOURCES_CAT, THUMBS_DEFAULT, TASK_FILES, TRACKED_DIRS
    global NOTICES_DIR, NOTICES_TITLE, NOTICES_MOUNT

    def path(p: str) -> Path:
        q = Path(p)
        return q if q.is_absolute() else Path(os.path.normpath(str(base / q)))

    SITE_TITLE = cfg.get("title", "Wiki")
    SITE_SUBTITLE = cfg.get("subtitle", "")
    DEFAULT_OUT = path(cfg.get("out", "wiki"))
    ROOT = path(cfg["projectRoot"]) if cfg.get("projectRoot") else base
    LINK_ROOTS = [ROOT] + [path(p) for p in cfg.get("linkRoots", [])]
    SOURCES = [(path(s["root"]), s.get("mount", "").strip("/"), s.get("include", ["**/*.md"]))
               for s in cfg.get("sources", [])]
    MOUNTS = sorted(((r, m) for r, m, _ in SOURCES), key=lambda t: -len(str(t[0])))
    pages = cfg.get("pages", [])
    FRIENDLY = {p["path"]: p["name"] for p in pages if p.get("name")}
    ORDER = {p["path"]: i for i, p in enumerate(pages)}
    cats = list(cfg.get("categories", [])) or [{"id": "pages", "name": "Pages"}]
    res = cfg.get("resources") or {}
    TRACKED_DIRS = [path(p) for p in res.get("track", [])]
    if (res.get("dir") or res.get("tasks") or TRACKED_DIRS) and res.get("category", "resources") not in [c["id"] for c in cats]:
        cats.append({"id": res.get("category", "resources"), "name": "Resources",
                     "blurb": "Every asset with its source files and where it lives."})
    # Notices: config `notices: {dir, title}`; without the key, docs/unfinished is used when it
    # exists; `notices: false` turns them off. A folder that does not exist adds nothing, so a
    # wiki without notices is built exactly as before.
    nt = cfg.get("notices", {})
    NOTICES_DIR = None
    if nt is not False:
        nt = nt if isinstance(nt, dict) else {}
        d = path(nt.get("dir", "docs/unfinished"))
        if d.is_dir():
            NOTICES_DIR = d
            NOTICES_TITLE = nt.get("title", "Unfinished work")
            cats.insert(0, {"id": NOTICES_CAT, "name": NOTICES_TITLE, "slug": slug_of(NOTICES_TITLE) or "notices",
                            "blurb": "Work that stopped before it was finished, and what is left."})
            # A notices folder outside every source still gets pages: mount it where it sits.
            if not any(os.path.normcase(str(d)).startswith(os.path.normcase(str(r)).rstrip("\\/") + os.sep) or
                       os.path.normcase(str(d)) == os.path.normcase(str(r)) for r, _, _ in SOURCES):
                try:
                    rel = Path(os.path.relpath(d, base)).as_posix()
                    NOTICES_MOUNT = rel if not rel.startswith("..") else "unfinished"
                except ValueError:
                    NOTICES_MOUNT = "unfinished"
                MOUNTS = sorted(MOUNTS + [(d, NOTICES_MOUNT)], key=lambda t: -len(str(t[0])))
    CATEGORIES = [(c["id"], c["name"]) for c in cats]
    CAT_NAME = dict(CATEGORIES)
    CAT_SLUG = {c["id"]: c.get("slug") or slug_of(c["name"]) or c["id"] for c in cats}
    CAT_BLURB = {c["id"]: c.get("blurb", "") for c in cats}
    CAT_RULES = [(c["id"], c.get("match", []), [(s["name"], s.get("match", [])) for s in c.get("sub", [])])
                 for c in cats]
    plain = [c for c in cats if c["id"] != NOTICES_CAT]
    FALLBACK_CAT = cfg.get("fallbackCategory") or (plain[0]["id"] if plain else "")
    INTRO_HTML = cfg.get("intro", "")
    INTRO_NOTE = cfg.get("introNote", INTRO_NOTE)
    FOOTER = cfg.get("footer", FOOTER)
    SHOW_SOURCE = bool(cfg.get("showSource", True))
    RESOURCES_DIR = path(res["dir"]) if res.get("dir") else None
    RESOURCES_CAT = res.get("category", "resources")
    THUMBS_DEFAULT = path(res["thumbnails"]) if res.get("thumbnails") else None
    t = res.get("tasks", [])
    TASK_FILES = [path(x) for x in ([t] if isinstance(t, str) else t)]


def category_of(vpath: str) -> str | None:
    """Exact paths beat globs; globs are tried in category order."""
    for key, pats, _ in CAT_RULES:
        if vpath in pats:
            return key
    for key, pats, _ in CAT_RULES:
        if any(glob_regex(p).match(vpath) for p in pats if has_glob(p)):
            return key
    return None


def sub_of(cat: str, vpath: str) -> str:
    for key, _, subs in CAT_RULES:
        if key == cat:
            for name, pats in subs:
                if matches(vpath, pats):
                    return name
    return ""


# ---------------------------------------------------------------- small helpers

def esc(s: str) -> str:
    s = htmllib.escape(s, quote=False)
    # keep entities the authors typed (&rarr; &#8211;) instead of showing them literally
    return re.sub(r"&amp;(#?[A-Za-z0-9]{1,10});", r"&\1;", s)


def attr(s: str) -> str:
    return htmllib.escape(s, quote=True)


def plain_of(html_text: str) -> str:
    return htmllib.unescape(re.sub(r"<[^>]+>", "", html_text)).strip()


def slug_of(text: str) -> str:
    """GitHub heading ids: lowercase, drop punctuation, spaces to hyphens."""
    t = text.strip().lower()
    t = re.sub(r"[^\w\- ]", "", t)
    return t.replace(" ", "-")


def file_url(p) -> str:
    s = str(p).replace("\\", "/")
    return "file:///" + quote(s, safe="/:@!$&'()*+,;=~-._")


def url_quote(p: str) -> str:
    return quote(p, safe="/:@!$&'()*+,;=~-._#%")


def rel_url(from_out: str, to_out: str) -> str:
    return url_quote(posixpath.relpath(to_out, posixpath.dirname(from_out) or "."))


def first_sentence(text: str, limit: int = 220) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""
    for m in re.finditer(r"[.!?](?=\s|$)", text):
        if re.search(r"(?:e\.g|i\.e|vs|etc|approx|No)$", text[:m.end() - 1]):
            continue
        if m.end() >= 25:
            return text[:m.end()] if m.end() <= limit else text[:limit].rsplit(" ", 1)[0] + "..."
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "..."


def image_size(path: Path) -> tuple[int, int] | None:
    """Pixel size of a .psd/.psb/.png without a library (header bytes only)."""
    try:
        with open(path, "rb") as f:
            head = f.read(32)
    except OSError:
        return None
    if head[:4] == b"8BPS" and len(head) >= 22:
        return int.from_bytes(head[18:22], "big"), int.from_bytes(head[14:18], "big")
    if head[:8] == b"\x89PNG\r\n\x1a\n" and len(head) >= 24:
        return int.from_bytes(head[16:20], "big"), int.from_bytes(head[20:24], "big")
    return None


# ---------------------------------------------------------------- pages and site

class Page:
    def __init__(self, vpath: str, real: Path | None, kind: str = "md"):
        self.vpath = vpath
        self.real = real
        self.kind = kind  # md | resources | tasks
        self.out = vpath[:-3] + ".html" if vpath.endswith(".md") else vpath
        self.name = ""      # sidebar label
        self.title = ""     # article title
        self.cat = ""
        self.sub = ""       # sidebar sub-group inside a category
        self.body = ""
        self.headings: list[tuple[int, str, str]] = []
        self.ids: set[str] = set()
        self.first = ""
        self.text = ""
        self.mtime = 0.0
        self.source_label = ""
        self.source_url = ""
        self.order = (1, 0, vpath)
        self.notice = False   # a note in the notices folder
        self.meta: dict[str, str] = {}   # its front matter
        self.notice_src = ""  # its Markdown without front matter


class Site:
    def __init__(self) -> None:
        self.pages: dict[str, Page] = {}
        self.real_index: dict[str, str] = {}
        self.backlinks: dict[str, set[str]] = defaultdict(set)
        self.broken_links: list[tuple[str, str, str]] = []
        self.broken_images: list[tuple[str, str]] = []
        self.anchor_checks: list[tuple[str, str, str]] = []
        self.images_rel: set[str] = set()
        self.images_copied: dict[str, Path] = {}   # media path -> source
        self.images_remote: set[str] = set()
        self.out_root = DEFAULT_OUT
        self._cache: dict[tuple[str, str], tuple] = {}

    # -- paths
    def vreal(self, v: str) -> Path:
        # longest mount first so a nested mount (docs/design/art-style) beats its parent (docs)
        for folder, virt in sorted(MOUNTS, key=lambda t: -len(t[1])):
            if virt == "":
                if (folder / v).exists():
                    return folder / v
            elif v == virt or v.startswith(virt + "/"):
                return folder / v[len(virt) + 1:]
        return Path(os.path.normpath(str(ROOT / v)))

    def real_to_vpath(self, real: Path) -> str | None:
        s = os.path.normcase(os.path.normpath(str(real)))
        for folder, virt in MOUNTS:
            f = os.path.normcase(os.path.normpath(str(folder)))
            if s == f or s.startswith(f + os.sep):
                rest = s[len(f) + 1:].replace(os.sep, "/")
                return (virt + "/" + rest) if virt else rest
        return None

    def add_page(self, page: Page) -> None:
        self.pages[page.vpath] = page
        if page.real is not None:
            self.real_index[os.path.normcase(os.path.normpath(str(page.real)))] = page.vpath

    # -- link resolution
    def resolve(self, ctx_vpath: str, ctx_real: Path | None, dest: str):
        """Return ('page', vpath, None) | ('file', Path, exists) for a local link target."""
        key = (ctx_vpath, dest)
        if key in self._cache:
            return self._cache[key]
        res = self._resolve(ctx_vpath, ctx_real, dest)
        self._cache[key] = res
        return res

    def _resolve(self, ctx_vpath, ctx_real, dest):
        p = unquote(dest).replace("\\", "/")
        cands: list[Path] = []
        v = None
        if re.match(r"^[A-Za-z]:/", p):
            cands.append(Path(p))
        else:
            v = posixpath.normpath(posixpath.join(posixpath.dirname(ctx_vpath), p))
            if v in self.pages:
                return ("page", v, None)
            cands.append(self.vreal(v))
            if ctx_real is not None:
                cands.append(Path(os.path.normpath(str(ctx_real.parent / p))))
            # repo-root-relative paths (a few docs write them that way)
            cands.append(Path(os.path.normpath(str(ROOT / p.lstrip("/")))))
        for c in cands:
            try:
                ok = c.exists()
            except OSError:
                ok = False
            if ok:
                hit = self.real_index.get(os.path.normcase(os.path.normpath(str(c))))
                if hit:
                    return ("page", hit, None)
                return ("file", c, True)
        # Windows paths are case-insensitive, but the page index is not
        for c in cands:
            hit = self.real_index.get(os.path.normcase(os.path.normpath(str(c))))
            if hit:
                return ("page", hit, None)
        return ("file", cands[0], False)

    def is_missing_ok(self, real: Path) -> bool:
        return real.exists()


# ---------------------------------------------------------------- Markdown

ALLOWED_TAGS = {"a", "br", "img", "details", "summary", "kbd", "sub", "sup", "b", "i", "em", "strong",
                "code", "span", "hr", "p", "div", "table", "thead", "tbody", "tr", "td", "th", "ul",
                "ol", "li", "small", "mark", "del", "ins", "center", "h1", "h2", "h3", "h4", "h5", "h6",
                "pre", "blockquote", "figure", "figcaption", "s", "u"}
VOID_TAGS = {"br", "img", "hr"}
BLOCK_HTML = {"details", "summary", "div", "table", "thead", "tbody", "tr", "ul", "ol", "pre", "hr",
              "p", "center", "blockquote", "figure", "h1", "h2", "h3", "h4", "h5", "h6"}
ALLOWED_ATTRS = {"id", "class", "href", "src", "alt", "title", "width", "height", "align", "colspan",
                 "rowspan", "open", "name"}

FENCE = re.compile(r"^(\s*)(`{3,}|~{3,})\s*([^\s`]*)")
HEADING = re.compile(r"^\s{0,3}(#{1,6})(?:[ \t]+(.*?))?\s*$")
HR = re.compile(r"^\s{0,3}([-*_])(?:\s*\1){2,}\s*$")
BQ = re.compile(r"^\s{0,3}>")
LIST = re.compile(r"^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)(.*)$")
TSEP = re.compile(r"^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$")
HTMLSTART = re.compile(r"^\s{0,3}<(/?)([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*)?/?>")
TAG = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*(/?)>")
ATTR = re.compile(r"([A-Za-z_:][\w:.-]*)(?:\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s\"'>]+))?")
SPECIAL = re.compile(r"[`\\!\[<]")
PUNCT = set("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~")
REFDEF = re.compile(r"^\s{0,3}\[([^\]]+)\]:\s*(<[^>]*>|\S+)(?:\s+[\"'(](.*?)[\"')])?\s*$")
IMG_EXT = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp")


def split_row(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith("\\|"):
        s = s[:-1]
    return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", s)]


class Markdown:
    """Page-sized Markdown to HTML: the subset these docs use, plus raw inline HTML."""

    def __init__(self, site: Site, page: Page):
        self.site = site
        self.page = page
        self.refs: dict[str, tuple[str, str]] = {}
        self.headings: list[tuple[int, str, str]] = []
        self.ids: set[str] = set()
        self.slugs: dict[str, int] = {}
        self.title_html = ""
        self.title_plain = ""
        self.first_para = ""
        self.first_item = ""
        self._emitted = False

    # ---- entry
    def render(self, text: str) -> str:
        lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        lines = [re.sub(r"^\t+", lambda m: "    " * len(m.group()), l) for l in lines]
        lines = self._collect_refs(lines)
        blocks = self.blocks(lines, 0)
        return "\n".join(h for _, h in blocks)

    def _collect_refs(self, lines):
        out, in_fence, fch = [], False, ""
        for l in lines:
            m = FENCE.match(l)
            if m:
                if not in_fence:
                    in_fence, fch = True, m.group(2)[0]
                elif m.group(2)[0] == fch and not m.group(3):
                    in_fence = False
            if not in_fence and not m:
                r = REFDEF.match(l)
                if r:
                    self.refs[r.group(1).lower()] = (r.group(2).strip("<>"), r.group(3) or "")
                    continue
            out.append(l)
        return out

    # ---- blocks
    def is_block_start(self, lines, i) -> bool:
        l = lines[i]
        if FENCE.match(l) or HEADING.match(l) or HR.match(l) or BQ.match(l):
            return True
        m = HTMLSTART.match(l)
        if m and m.group(2).lower() in BLOCK_HTML:
            return True
        m = LIST.match(l)
        if m and m.group(4).strip():
            return True
        if "|" in l and i + 1 < len(lines) and "|" in lines[i + 1] and TSEP.match(lines[i + 1]):
            return True
        return False

    def blocks(self, lines, depth):
        out: list[tuple[str, str]] = []
        i, n = 0, len(lines)
        while i < n:
            line = lines[i]
            if not line.strip():
                i += 1
                continue
            fm = FENCE.match(line)
            if fm:
                ind, ch, lang = len(fm.group(1)), fm.group(2), fm.group(3)
                i += 1
                body = []
                while i < n:
                    cl = lines[i].strip()
                    if cl.startswith(ch[0] * len(ch)) and set(cl) <= {ch[0]}:
                        i += 1
                        break
                    body.append(lines[i][min(ind, len(lines[i]) - len(lines[i].lstrip(" "))):])
                    i += 1
                code = esc("\n".join(body))
                cls = f' class="language-{attr(lang)}"' if lang else ""
                data = f' data-lang="{attr(lang)}"' if lang else ""
                out.append(("pre", f'<pre{data}><code{cls}>{code}</code></pre>'))
                self._emitted = True
                continue
            hm = HEADING.match(line)
            if hm:
                level = len(hm.group(1))
                raw = re.sub(r"\s+#+\s*$", "", hm.group(2) or "")
                inner = self.inline(raw)
                plain = plain_of(inner)
                sl = slug_of(plain)
                cnt = self.slugs.get(sl, 0)
                self.slugs[sl] = cnt + 1
                hid = sl if cnt == 0 else f"{sl}-{cnt}"
                self.ids.add(hid)
                i += 1
                if level == 1 and not self._emitted and not self.title_html:
                    self.title_html, self.title_plain = inner, plain
                    continue
                self._emitted = True
                self.headings.append((level, hid, plain))
                out.append(("h", f'<h{level} id="{hid}">{inner}<a class="hl" href="#{hid}" '
                                 f'title="Link to this section">#</a></h{level}>'))
                continue
            if HR.match(line):
                i += 1
                out.append(("hr", "<hr>"))
                self._emitted = True
                continue
            if BQ.match(line):
                buf = []
                while i < n and lines[i].strip():
                    if BQ.match(lines[i]):
                        buf.append(re.sub(r"^\s{0,3}>\s?", "", lines[i]))
                    elif buf and not self.is_block_start(lines, i):
                        buf.append(lines[i])
                    else:
                        break
                    i += 1
                inner = "\n".join(h for _, h in self.blocks(buf, depth + 1))
                out.append(("bq", f"<blockquote>\n{inner}\n</blockquote>"))
                self._emitted = True
                continue
            hs = HTMLSTART.match(line)
            if hs and hs.group(2).lower() in BLOCK_HTML:
                buf = []
                while i < n and lines[i].strip():
                    buf.append(lines[i])
                    i += 1
                out.append(("html", self.inline("\n".join(buf))))
                self._emitted = True
                continue
            if "|" in line and i + 1 < n and "|" in lines[i + 1] and TSEP.match(lines[i + 1]):
                head = split_row(line)
                sep = split_row(lines[i + 1])
                aligns = []
                for c in sep:
                    c = c.strip()
                    aligns.append("center" if c.startswith(":") and c.endswith(":") else
                                  "right" if c.endswith(":") else "left" if c.startswith(":") else "")
                cols = len(head)
                i += 2
                rows = []
                while i < n and lines[i].strip() and "|" in lines[i] and not FENCE.match(lines[i]):
                    r = split_row(lines[i])
                    r = (r + [""] * cols)[:cols]
                    rows.append(r)
                    i += 1

                def cell(tag, text, k):
                    st = f' style="text-align:{aligns[k]}"' if k < len(aligns) and aligns[k] else ""
                    return f"<{tag}{st}>{self.inline(text)}</{tag}>"
                th = "".join(cell("th", c, k) for k, c in enumerate(head))
                body = "\n".join("<tr>" + "".join(cell("td", c, k) for k, c in enumerate(r)) + "</tr>"
                                 for r in rows)
                out.append(("table", f'<div class="tablewrap"><table class="wikitable">\n<thead><tr>{th}</tr></thead>'
                                     f'\n<tbody>\n{body}\n</tbody></table></div>'))
                self._emitted = True
                continue
            if LIST.match(line):
                h, i = self.parse_list(lines, i, depth)
                out.append(("list", h))
                self._emitted = True
                continue
            # paragraph
            buf = [line.lstrip()]
            i += 1
            while i < n and lines[i].strip() and not self.is_block_start(lines, i):
                buf.append(lines[i].lstrip())
                i += 1
            text = "\n".join(buf)
            h = self.inline(text)
            self._emitted = True
            if re.fullmatch(r'(?:\s*<a id="[^"]*"></a>)+\s*', h):
                out.append(("anchor", h.strip()))
                continue
            if depth == 0 and not self.first_para:
                self.first_para = plain_of(h)
            out.append(("p", f"<p>{h}</p>"))
        return out

    def _is_child(self, l: str, base: int) -> bool:
        ind = len(l) - len(l.lstrip(" "))
        if ind >= base + 2:
            return True
        return ind > base and not LIST.match(l)

    def parse_list(self, lines, i, depth):
        first = LIST.match(lines[i])
        base = len(first.group(1))
        ordered = first.group(2)[0].isdigit()
        start = int(first.group(2)[:-1]) if ordered else None
        items = []
        loose = False
        n = len(lines)
        while i < n:
            m = LIST.match(lines[i])
            if not m or HR.match(lines[i]):
                break
            ind = len(m.group(1))
            if ind < base or ind > base + 1 or m.group(2)[0].isdigit() != ordered:
                break
            content_indent = ind + len(m.group(2)) + (len(m.group(3)) if m.group(4) else 1)
            content_indent = min(content_indent, ind + len(m.group(2)) + 1)
            item = [m.group(4)]
            i += 1
            while i < n:
                l = lines[i]
                if not l.strip():
                    j = i
                    while j < n and not lines[j].strip():
                        j += 1
                    if j < n and self._is_child(lines[j], base):
                        item.extend([""] * (j - i))
                        i = j
                        continue
                    break
                if self._is_child(l, base):
                    cur = len(l) - len(l.lstrip(" "))
                    item.append(l[min(cur, content_indent):])
                    i += 1
                elif item[-1].strip() and not self.is_block_start(lines, i) and not LIST.match(l):
                    item.append(l.lstrip())
                    i += 1
                else:
                    break
            # a blank line before the next sibling makes the list loose
            if i < n and not lines[i].strip():
                j = i
                while j < n and not lines[j].strip():
                    j += 1
                if j < n and LIST.match(lines[j]) and abs(len(LIST.match(lines[j]).group(1)) - base) <= 1:
                    loose = True
                    i = j
                else:
                    items.append(item)
                    break
            if "" in item[1:] and any(x.strip() for x in item[item.index("") + 1:]):
                loose = loose or not any(LIST.match(x) for x in item[item.index("") + 1:])
            items.append(item)
        tag = "ol" if ordered else "ul"
        att = f' start="{start}"' if ordered and start not in (None, 1) else ""
        lis = []
        for item in items:
            checkbox = ""
            tm = re.match(r"^\[([ xX])\]\s+(.*)$", item[0])
            if tm:
                checkbox = f'<input type="checkbox" disabled{" checked" if tm.group(1) != " " else ""}> '
                item = [tm.group(2)] + item[1:]
            kids = self.blocks(item, depth + 1)
            if not self.first_item and depth == 0 and kids and kids[0][0] == "p":
                self.first_item = plain_of(kids[0][1])
            parts = []
            for k, (kind, h) in enumerate(kids):
                if k == 0 and kind == "p" and not loose:
                    h = h[3:-4]
                parts.append(h)
            cls = ' class="task"' if checkbox else ""
            lis.append(f"<li{cls}>{checkbox}" + "\n".join(parts) + "</li>")
        return f"<{tag}{att}>\n" + "\n".join(lis) + f"\n</{tag}>", i

    # ---- inline
    def inline(self, text: str, in_link: bool = False) -> str:
        ph: list[str] = []

        def hold(h: str) -> str:
            ph.append(h)
            return f"\x00{len(ph) - 1}\x01"

        out: list[str] = []
        i, n = 0, len(text)
        while i < n:
            m = SPECIAL.search(text, i)
            if not m:
                out.append(text[i:])
                break
            j = m.start()
            out.append(text[i:j])
            c = text[j]
            i = j
            if c == "`":
                k = j
                while k < n and text[k] == "`":
                    k += 1
                run = k - j
                close = re.search(r"(?<!`)" + "`" * run + r"(?!`)", text[k:])
                if close:
                    code = text[k:k + close.start()]
                    code = code.replace("\n", " ")
                    if len(code) > 2 and code.startswith(" ") and code.endswith(" ") and code.strip():
                        code = code[1:-1]
                    out.append(hold(f"<code>{esc(code)}</code>"))
                    i = k + close.end()
                else:
                    out.append(text[j:k])
                    i = k
            elif c == "\\":
                if i + 1 < n and text[i + 1] == "\n":
                    out.append(hold("<br>"))
                    i += 2
                elif i + 1 < n and text[i + 1] in PUNCT:
                    out.append(hold(esc(text[i + 1])))
                    i += 2
                else:
                    out.append("\\")
                    i += 1
            elif c == "!" and text[i + 1:i + 2] == "[":
                r = self.parse_link(text, i + 1, True, in_link)
                if r:
                    out.append(hold(r[0]))
                    i = r[1]
                else:
                    out.append("!")
                    i += 1
            elif c == "[":
                r = None if in_link else self.parse_link(text, i, False, in_link)
                if r:
                    out.append(hold(r[0]))
                    i = r[1]
                else:
                    out.append("[")
                    i += 1
            else:  # '<'
                am = re.match(r"<((?:https?|mailto|file):[^\s<>]+)>", text[i:])
                if am:
                    url = am.group(1)
                    out.append(hold(self.render_link(url, esc(url), "", in_link)))
                    i += am.end()
                    continue
                if text.startswith("<!--", i):
                    e = text.find("-->", i)
                    if e >= 0:
                        i = e + 3
                        continue
                tm = TAG.match(text, i)
                if tm and tm.group(2).lower() in ALLOWED_TAGS:
                    out.append(hold(self.render_tag(tm, in_link)))
                    i = tm.end()
                else:
                    out.append("<")
                    i += 1
        s = esc("".join(out))
        s = re.sub(r"(?<![\w\"'=/>])(https?://[^\s<>\x00\x01]+)", self._bare_url(hold, in_link), s)
        s = re.sub(r" {2,}\n", "<br>\n", s)
        s = re.sub(r"\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*", r"<strong><em>\1</em></strong>", s, flags=re.S)
        s = re.sub(r"\*\*(?=\S)(.+?)(?<=\S)\*\*", r"<strong>\1</strong>", s, flags=re.S)
        s = re.sub(r"(?<![\w])__(?=\S)(.+?)(?<=\S)__(?!\w)", r"<strong>\1</strong>", s, flags=re.S)
        s = re.sub(r"(?<![\w*])\*(?![\s*])(.+?)(?<![\s*])\*(?![\w*])", r"<em>\1</em>", s, flags=re.S)
        s = re.sub(r"(?<![\w])_(?![\s_])(.+?)(?<![\s_])_(?![\w])", r"<em>\1</em>", s, flags=re.S)
        s = re.sub(r"~~(?=\S)(.+?)(?<=\S)~~", r"<del>\1</del>", s, flags=re.S)
        for _ in range(3):  # placeholders may hold other placeholders' output already restored
            s2 = re.sub(r"\x00(\d+)\x01", lambda m: ph[int(m.group(1))], s)
            if s2 == s:
                break
            s = s2
        return s

    def _bare_url(self, hold, in_link):
        def f(m):
            url = m.group(1)
            tail = ""
            while url and url[-1] in ".,;:!?'\"" or (url.endswith(")") and url.count("(") < url.count(")")):
                tail = url[-1] + tail
                url = url[:-1]
            if in_link:
                return url + tail
            real = htmllib.unescape(url)
            return hold(f'<a href="{attr(real)}" target="_blank" rel="noopener" class="ext">{url}</a>') + tail
        return f

    def parse_link(self, text, i, image, in_link):
        """Parse [label](dest "title") / [label][ref] / [ref] at text[i]=='['. Returns (html, end)."""
        n = len(text)
        depth, j = 0, i
        while j < n:
            c = text[j]
            if c == "\\":
                j += 2
                continue
            if c == "`":
                k = j
                while k < n and text[k] == "`":
                    k += 1
                cm = re.search(r"(?<!`)" + "`" * (k - j) + r"(?!`)", text[k:])
                j = k + cm.end() if cm else k
                continue
            if c == "[":
                depth += 1
            elif c == "]":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        else:
            return None
        if j >= n:
            return None
        label = text[i + 1:j]
        k = j + 1
        dest, title, end = None, "", None
        if k < n and text[k] == "(":
            d, p = 0, k + 1
            while p < n and text[p] in " \n":
                p += 1
            if p < n and text[p] == "<":
                e = text.find(">", p)
                if e < 0:
                    return None
                dest = text[p + 1:e]
                q = e + 1
                while q < n and text[q] in " \n":
                    q += 1
                tm = re.match(r"[\"'](.*?)[\"']\s*\)", text[q:], re.S)
                if tm:
                    title, end = tm.group(1), q + tm.end()
                elif q < n and text[q] == ")":
                    end = q + 1
                else:
                    return None
            else:
                q = p
                while q < n:
                    c = text[q]
                    if c == "\\":
                        q += 2
                        continue
                    if c == "(":
                        d += 1
                    elif c == ")":
                        if d == 0:
                            break
                        d -= 1
                    elif c == "\n" and d == 0 and False:
                        break
                    q += 1
                if q >= n:
                    return None
                inner = text[p:q].strip()
                tm = re.match(r"^(.*?)\s+[\"'](.*)[\"']$", inner, re.S)
                if tm:
                    dest, title = tm.group(1), tm.group(2)
                else:
                    dest = inner
                end = q + 1
        elif k < n and text[k] == "[":
            e = text.find("]", k)
            if e < 0:
                return None
            ref = (text[k + 1:e] or label).lower()
            if ref not in self.refs:
                return None
            dest, title = self.refs[ref]
            end = e + 1
        else:
            ref = label.lower()
            if ref not in self.refs:
                return None
            dest, title = self.refs[ref]
            end = j + 1
        if "\n" in dest:
            dest = dest.replace("\n", " ")
        dest = re.sub(r"\\([()\[\]<>])", r"\1", dest)
        if image:
            return self.render_image(dest, label, title), end
        return self.render_link(dest, self.inline(label, True), title, in_link, label), end

    # ---- link / image rendering
    def render_link(self, dest, label_html, title, in_link=False, label_raw=None):
        site, page = self.site, self.page
        dest = dest.strip()
        t = f' title="{attr(title)}"' if title else ""
        if dest.startswith("#"):
            frag = unquote(dest[1:])
            site.anchor_checks.append((page.vpath, page.vpath, frag))
            return f'<a href="{url_quote(dest)}"{t}>{label_html}</a>'
        if re.match(r"^(https?:|mailto:)", dest, re.I):
            tgt = ' target="_blank" rel="noopener" class="ext"' if dest.lower().startswith("http") else ""
            return f'<a href="{attr(dest)}"{tgt}{t}>{label_html}</a>'
        if dest.lower().startswith("file:"):
            local = unquote(re.sub(r"^file:/+", "", dest, flags=re.I))
            real = Path(local)
            ok = real.exists()
            return self.file_anchor(real, label_html, label_raw, ok, page, dest, dest_href=dest)
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:(?!/|\\)", dest) and not re.match(r"^[A-Za-z]:[\\/]", dest):
            return label_html  # javascript:, data: ... are dropped
        path, _, frag = dest.partition("#")
        path = path.partition("?")[0]
        if not path:
            return label_html
        kind, target, ok = site.resolve(page.vpath, page.real, path)
        if kind == "page":
            if target != page.vpath:
                site.backlinks[target].add(page.vpath)
            if frag:
                site.anchor_checks.append((page.vpath, target, unquote(frag)))
            href = rel_url(page.out, site.pages[target].out) + ("#" + url_quote(frag) if frag else "")
            return f'<a href="{href}"{t}>{label_html}</a>'
        return self.file_anchor(target, label_html, label_raw, ok, page, dest)

    def file_anchor(self, real: Path, label_html, label_raw, ok, page, dest, dest_href=None):
        if not ok:
            self.site.broken_links.append((page.vpath, dest, str(real).replace("\\", "/")))
        href = dest_href if dest_href else file_url(real)
        shown = str(real).replace("\\", "/")
        try:
            shown = Path(os.path.normpath(shown)).relative_to(ROOT).as_posix()
        except ValueError:
            pass
        cls = "file" if ok else "file missing"
        extra = ""
        plain = plain_of(label_html).lower()
        tail = posixpath.basename(shown.rstrip("/")).lower()
        if tail and tail not in plain:
            extra = f' <span class="fp">{esc(shown)}</span>'
        if "<img" in label_html:
            extra = ""
        return f'<a class="{cls}" href="{attr(href)}" title="{attr(str(real))}">{label_html}</a>{extra}'

    def media_src(self, real: Path, page: Page) -> str:
        site = self.site
        out_file = os.path.join(str(site.out_root), page.out.replace("/", os.sep))
        try:
            same = os.path.splitdrive(os.path.abspath(str(real)))[0].lower() == \
                os.path.splitdrive(os.path.abspath(out_file))[0].lower()
        except Exception:
            same = False
        if same:
            rel = os.path.relpath(str(real), os.path.dirname(out_file)).replace(os.sep, "/")
            site.images_rel.add(os.path.normcase(str(real)))
            return url_quote(rel)
        v = site.real_to_vpath(real)
        if v is None:
            try:
                v = Path(os.path.normpath(str(real))).relative_to(ROOT).as_posix()
            except ValueError:
                v = "external/" + hashlib.md5(str(real).encode()).hexdigest()[:8] + "-" + real.name
        media = "media/" + v
        site.images_copied[media] = real
        return rel_url(page.out, media)

    def render_image(self, dest, alt, title, in_link=False):
        page, site = self.page, self.site
        dest = dest.strip()
        t = f' title="{attr(title)}"' if title else ""
        a = attr(plain_of(self.inline(alt, True)))
        if re.match(r"^https?:", dest, re.I):
            site.images_remote.add(dest)
            tag = f'<img src="{attr(dest)}" alt="{a}"{t} loading="lazy">'
            return tag if in_link else f'<a class="imglink" href="{attr(dest)}" target="_blank" rel="noopener">{tag}</a>'
        path = dest.partition("#")[0].partition("?")[0]
        kind, target, ok = site.resolve(page.vpath, page.real, path)
        if kind != "file" or not ok:
            site.broken_images.append((page.vpath, dest))
            return f'<span class="broken-img" title="missing image: {attr(dest)}">[missing image: {esc(alt or dest)}]</span>'
        src = self.media_src(target, page)
        tag = f'<img src="{src}" alt="{a}"{t} loading="lazy">'
        if in_link:
            return tag
        return f'<a class="imglink" href="{src}" target="_blank">{tag}</a>'

    def render_tag(self, m, in_link):
        close, name, attrs, selfclose = m.group(1), m.group(2).lower(), m.group(3) or "", m.group(4)
        if close:
            return f"</{name}>"
        kept = []
        for am in ATTR.finditer(attrs):
            k = am.group(1).lower()
            v = am.group(2)
            if v is None:
                v = ""
            elif v[:1] in "\"'":
                v = v[1:-1]
            v = htmllib.unescape(v)
            if k not in ALLOWED_ATTRS:
                continue
            if k == "id":
                self.ids.add(v)
            elif name == "a" and k == "href":
                lm = self.render_link(v, "\x02", "", in_link)
                hm = re.search(r'href="([^"]*)"', lm)
                if hm:
                    v = htmllib.unescape(hm.group(1))
                    cm = re.search(r'class="([^"]*)"', lm)
                    if cm:
                        kept.append(("class", cm.group(1)))
                    if "target=" in lm:
                        kept.append(("target", "_blank"))
                        kept.append(("rel", "noopener"))
            elif name == "img" and k == "src":
                if not re.match(r"^https?:", v, re.I):
                    kind, target, ok = self.site.resolve(self.page.vpath, self.page.real,
                                                         v.partition("#")[0])
                    if kind == "file" and ok:
                        v = htmllib.unescape(self.media_src(target, self.page))
                    else:
                        self.site.broken_images.append((self.page.vpath, v))
            kept.append((k, v))
        s = "".join(f' {k}="{attr(v)}"' if v != "" or k == "alt" else f" {k}" for k, v in kept)
        return f"<{name}{s}{' /' if name in VOID_TAGS else ''}>"


# ---------------------------------------------------------------- the generator

# Notice boxes use the theme variables (OmniTool sends them), so every theme applies. The vendor
# colours are variables too, with fallbacks for a plain browser.
NOTICE_CSS = (".notices{margin:1em 0 1.2em}.notices>h2{font:700 17px sans-serif;margin:0 0 6px;border:0}"
              ".notices .count{font-weight:400;color:var(--muted);font-size:13px}"
              ".notice{border:1px solid var(--border);border-left:5px solid var(--accent);background:var(--task);"
              "padding:8px 14px;margin:8px 0;border-radius:3px}"
              ".notice .nhead{font-size:15px}.notice .nmeta{color:var(--muted);font-size:12.5px;margin:2px 0 4px}"
              ".notice .nlabel{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.04em}"
              ".notice ul{margin:2px 0 0;padding-left:22px;font-size:14px}.notice li{margin:3px 0}"
              ".notice .vdot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;"
              "background:var(--muted)}"
              ".notice.v-claude{border-left-color:var(--vendor-claude,#d97757)}.v-claude .vdot{background:var(--vendor-claude,#d97757)}"
              ".notice.v-codex{border-left-color:var(--vendor-codex,#10a37f)}.v-codex .vdot{background:var(--vendor-codex,#10a37f)}"
              ".notice.v-antigravity{border-left-color:var(--vendor-antigravity,#8b5cf6)}"
              ".v-antigravity .vdot{background:var(--vendor-antigravity,#8b5cf6)}")
NOTICE_PLACEHOLDER = "No summary from the agent yet"


def split_front_matter(text: str) -> tuple[dict[str, str], str]:
    """`---` key: value lines `---` at the very top: (fields, the rest). Values may be JSON strings."""
    m = re.match(r"---\r?\n(.*?)\r?\n---\r?\n?", text, re.S)
    if not m:
        return {}, text
    meta: dict[str, str] = {}
    for line in m.group(1).splitlines():
        kv = re.match(r"([A-Za-z][\w-]*):\s*(.*)$", line)
        if not kv:
            continue
        v = kv.group(2).strip()
        if v.startswith('"'):
            try:
                v = json.loads(v)
            except ValueError:
                v = v.strip('"')
        meta[kv.group(1)] = str(v)
    return meta, text[m.end():]


def local_time(iso: str) -> str:
    try:
        t = datetime.datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone()
    except ValueError:
        return esc(iso)
    return esc(t.strftime("%a %d %b %Y, %H:%M"))


def notice_bullets(src: str, limit: int = 4) -> tuple[str, list[str]]:
    """The few bullets a notice box shows: the agent's own summary when it wrote one, else what
    the chat was asked and what it did (OmniTool's note), else the note's first bullets."""
    sections: dict[str, list[str]] = {}
    cur = ""
    for line in src.splitlines():
        h = re.match(r"#{2,6}\s+(.+?)\s*#*\s*$", line)
        if h:
            cur = h.group(1).strip().lower()
            continue
        b = re.match(r"\s{0,3}(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$", line)
        if b:
            sections.setdefault(cur, []).append(b.group(1).strip())
    agent = [b for b in sections.get("agent summary", []) if NOTICE_PLACEHOLDER not in b]
    if agent:
        return "Agent's summary", agent[:limit]
    asked, done = sections.get("what it was asked", []), sections.get("what was done", [])
    if asked or done:
        return "Asked and done", (asked[:1] + done)[:limit]
    first = [b for k in sections for b in sections[k]]
    return "Summary", first[:limit]


def simple_inline(text: str) -> str:
    """Escaped text with `code` and **bold** (the bullets are shown away from their page, so no links)."""
    out = esc(text)
    out = re.sub(r"`([^`]+)`", r"<code>\1</code>", out)
    return re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", out)


def asset(name: str) -> bytes:
    return (ASSETS_DIR / name).read_bytes()


class Builder:
    def __init__(self, out: Path):
        self.out = out
        self.site = Site()
        self.site.out_root = out
        self.files: dict[str, bytes] = {}
        self.unplaced: list[str] = []
        self.resource_pages: list[Page] = []
        self.index_entries: list[dict] = []
        self.res_missing = 0

    # ---------------- discovery
    def discover(self) -> None:
        site = self.site
        for folder, virt, include in SOURCES:
            if not folder.is_dir():
                raise SystemExit(f"Source folder is unavailable: {folder}")
            found: dict[Path, None] = {}
            for pat in include:
                for p in sorted(folder.glob(pat)):
                    # A broad legacy glob should not publish newly required agent records.
                    virtual = posixpath.join(virt, p.relative_to(folder).as_posix()).lower()
                    if has_glob(pat) and (virtual.startswith("docs/features/") or
                                          virtual in {"docs/plan.md", "docs/architecture.md", "agents.md", "claude.md", "gemini.md"}):
                        continue
                    if p.is_file():
                        found[p] = None
            for p in sorted(found):
                rel = p.relative_to(folder).as_posix()
                site.add_page(Page((virt + "/" + rel) if virt else rel, p))
        if NOTICES_DIR is not None:
            for p in sorted(NOTICES_DIR.glob("*.md")):
                v = site.real_index.get(os.path.normcase(os.path.normpath(str(p))))
                if v is None:
                    v = site.real_to_vpath(p) or f"{NOTICES_MOUNT}/{p.name}"
                    site.add_page(Page(v, p))
                site.pages[v].notice = True
        for v, page in site.pages.items():
            if page.notice:
                page.cat, page.sub = NOTICES_CAT, ""
                page.order = (1, 0, v.lower())
                continue
            cat = category_of(v)
            if cat is None:
                self.unplaced.append(v)
                cat = FALLBACK_CAT
            page.cat = cat
            page.sub = sub_of(cat, v)
            page.order = (0 if v in ORDER else 1, ORDER.get(v, 0), v.lower())

    def render_pages(self) -> None:
        for v, page in self.site.pages.items():
            data = page.real.read_bytes().decode("utf-8-sig", errors="replace")
            if page.notice:
                page.meta, data = split_front_matter(data)
                # The agent-summary markers are HTML comments for the agents; the page does not show them.
                data = re.sub(r"^[ \t]*<!--\s*/?agent-summary\s*-->[ \t]*\r?\n?", "", data, flags=re.M)
                page.notice_src = data
            md = Markdown(self.site, page)
            page.body = md.render(data)
            page.ids = md.ids
            page.headings = md.headings
            page.title = md.title_plain or Path(v).stem
            page.name = FRIENDLY.get(v) or page.title
            page.first = first_sentence(md.first_para or md.first_item or "")
            page.text = re.sub(r"\s+", " ", plain_of(re.sub(r"<(pre)[^>]*>.*?</\1>", " ", page.body, flags=re.S)
                                                       .replace("<", " <")))
            page.mtime = page.real.stat().st_mtime
            page.source_label = str(page.real).replace("\\", "/")
            page.source_url = file_url(page.real)
        # Several art pages share a heading (three are titled "Character Art"): tell them apart by folder.
        seen: dict[str, list[Page]] = defaultdict(list)
        for page in self.site.pages.values():
            seen[page.name.lower()].append(page)
        for group in seen.values():
            if len(group) > 1:
                for page in (p for p in group if p.vpath not in FRIENDLY):
                    folder = posixpath.basename(posixpath.dirname(page.vpath))
                    page.name = f"{page.name} ({folder})"

    # ---------------- resources
    def tracked_resources(self, listed: set[Path]) -> None:
        """Index dedicated asset folders. Keep author-maintained lists authoritative."""
        if not TRACKED_DIRS:
            return
        page = Page("resources/_files.json", None, "resources")
        page.out, page.cat = "resources/_files.html", RESOURCES_CAT
        page.name = page.title = "Asset files"
        page.order = (1, 0, page.name)
        parts, terms = [], []
        for folder in TRACKED_DIRS:
            if not folder.is_dir():
                continue
            rows = []
            real_folder, output = folder.resolve(), self.out.resolve()
            for f in sorted(folder.rglob("*")):
                rel = f.relative_to(folder)
                if any(part.startswith((".", "~")) for part in rel.parts):
                    continue
                if (f.suffix.lower() in {".md", ".import", ".tmp", ".uid"} or
                        f.name.endswith((".resources.json", ".tasks.json")) or not f.is_file()):
                    continue
                real = f.resolve()
                if real in listed or real_folder not in real.parents or output in real.parents:
                    continue
                listed.add(real)
                info = f.stat()
                page.mtime = max(page.mtime, info.st_mtime)
                terms.append(rel.as_posix())
                rows.append(f'<tr><td><a class="file" href="{attr(file_url(f))}">{esc(rel.as_posix())}</a></td>'
                            f'<td>{info.st_size:,}</td><td>{datetime.date.fromtimestamp(info.st_mtime)}</td></tr>')
            if rows:
                parts.append(f'<h2>{esc(folder.name)}</h2><table><thead><tr><th>File</th><th>Bytes</th>'
                             f'<th>Updated</th></tr></thead><tbody>{"".join(rows)}</tbody></table>')
        page.first = (f"{len(terms)} files in the tracked folders." if terms else
                      "New files in the tracked folders will appear here after a rebuild.")
        page.body = f"<p>{page.first}</p>" + "".join(parts)
        page.text = " ".join(terms)
        self.site.add_page(page)
        self.resource_pages.append(page)

    def resource_pages_build(self) -> None:
        listed = set()
        files = sorted(RESOURCES_DIR.glob("*.resources.json")) if RESOURCES_DIR and RESOURCES_DIR.is_dir() else []
        for path in files:
            d = json.loads(path.read_text(encoding="utf-8-sig"))
            # "mrmak-resources" is the id older lists were saved with; both are read the same way
            if d.get("format") not in ("resources", "mrmak-resources"):
                print(f"warning: {path.name}: unknown format {d.get('format')!r}, reading it anyway")
            stem = path.name[: -len(".resources.json")]
            if TRACKED_DIRS and stem == "_files":
                raise SystemExit("The name _files is reserved for tracked resources.")
            if TRACKED_DIRS:
                for a in d.get("assets", []):
                    for field, root in (("sources", "sourceRoot"), ("game", "gameRoot")):
                        for item in a.get(field, []):
                            if "*" not in item:
                                listed.add((Path(d.get(root) or ROOT) / item.removeprefix("res://")).resolve())
            page = Page(f"resources/{stem}.json", path, "resources")
            page.out = f"resources/{stem}.html"
            page.cat = RESOURCES_CAT
            page.name = d.get("title", stem)
            page.title = "Resources: " + page.name
            page.mtime = path.stat().st_mtime
            page.source_label = str(path).replace("\\", "/")
            page.source_url = file_url(path)
            md = Markdown(self.site, page)
            summary = md.render(d.get("summary", ""))
            page.first = first_sentence(plain_of(summary))
            page.body = self.resource_body(page, d, md, summary)
            page.ids = {a.get("id", "") for a in d.get("assets", [])} | md.ids
            page.headings = [(2, slug_of(g), g) for g in self._groups(d)]
            page.text = re.sub(r"\s+", " ", " ".join(
                [plain_of(summary)] + [f'{a.get("title", "")} {a.get("note", "")} ' + " ".join(a.get("sources", []))
                                       for a in d.get("assets", [])]))
            page.order = (0, 0, page.name.lower())
            self.site.add_page(page)
            self.resource_pages.append(page)
        self.tracked_resources(listed)
        for tasks in TASK_FILES:
            if not tasks.exists():
                print(f"warning: tasks file not found: {tasks}")
                continue
            d = json.loads(tasks.read_text(encoding="utf-8-sig"))
            tslug = slug_of(d.get("title", tasks.stem)) or "tasks"
            page = Page(f"resources/{tslug}.json", tasks, "tasks")
            page.out = f"resources/{tslug}.html"
            page.cat = RESOURCES_CAT
            page.name = page.title = d.get("title", "Tasks")
            page.mtime = tasks.stat().st_mtime
            page.source_label = str(tasks).replace("\\", "/")
            page.source_url = file_url(tasks)
            md = Markdown(self.site, page)
            summary = md.render(d.get("summary", ""))
            page.first = first_sentence(plain_of(summary))
            page.body = self.tasks_body(page, d, md, summary)
            page.ids = {t["id"] for t in d.get("tasks", [])}
            page.headings = []
            page.text = re.sub(r"\s+", " ", plain_of(summary) + " " + " ".join(
                f'{t.get("label", "")} {t.get("description", "")}' for t in d.get("tasks", [])))
            page.order = (0, 1, tslug)
            self.site.add_page(page)
            self.resource_pages.append(page)

    @staticmethod
    def _groups(d) -> list[str]:
        seen = []
        for a in d.get("assets", []):
            g = a.get("group", "")
            if g and g not in seen:
                seen.append(g)
        return seen

    def res_path(self, root: str, rel: str) -> tuple[str, str, bool]:
        """(file url, shown text, exists) for a path relative to a sourceRoot/gameRoot."""
        if rel.startswith("res://"):
            rel = rel[6:]
        base = Path(root) if root else ROOT
        target = rel
        if "*" in rel:
            target = posixpath.dirname(rel.split("*")[0].rstrip("/"))
            full = base / target if target else base
        else:
            full = base / rel
        try:
            ok = full.exists()
        except OSError:
            ok = False
        return file_url(full), rel, ok

    def link_list(self, root: str, items: list[str]) -> str:
        out = []
        for rel in items:
            url, shown, ok = self.res_path(root, rel)
            if not ok:
                self.res_missing += 1
            cls = "file" if ok else "file missing"
            out.append(f'<li><a class="{cls}" href="{attr(url)}" title="{attr(str(Path(root or ROOT) / shown))}">{esc(shown)}</a></li>')
        return "<ul>" + "".join(out) + "</ul>" if out else ""

    def thumb_for(self, d: dict, a: dict, page: Page) -> str | None:
        cands = []
        if a.get("image"):
            cands.append(Path(a["image"]))
        tdir = Path(d["thumbnails"]) if d.get("thumbnails") else THUMBS_DEFAULT
        if tdir is not None:
            cands.append(tdir / f'{a["id"]}.png')
        for c in cands:
            if c.exists():
                md = Markdown(self.site, page)
                return md.media_src(c, page)
        return None

    def resource_body(self, page: Page, d: dict, md: Markdown, summary: str) -> str:
        assets = d.get("assets", [])
        src_root, game_root = d.get("sourceRoot", ""), d.get("gameRoot", "")
        has_thumbs = bool(d.get("thumbnails") or any(a.get("image") for a in assets))
        has_game = any(a.get("game") for a in assets)
        has_expect = any(a.get("expect") for a in assets)
        parts = [f'<div class="res-summary">{summary}</div>']
        meta = [f"{len(assets)} assets"]
        if src_root:
            meta.append(f'sources in <a class="file" href="{attr(file_url(src_root))}">{esc(src_root)}</a>')
        if game_root and has_game:
            meta.append(f'game files in <a class="file" href="{attr(file_url(game_root))}">{esc(game_root)}</a>')
        parts.append(f'<p class="meta">{" · ".join(meta)}</p>')
        groups: dict[str, list[dict]] = {}
        for a in assets:
            groups.setdefault(a.get("group", ""), []).append(a)
        for g, items in groups.items():
            if g:
                parts.append(f'<h2 id="{slug_of(g)}">{esc(g)} <small class="count">({len(items)})</small></h2>')
            head = ""
            if has_thumbs:
                head += "<th>Preview</th>"
            head += "<th>Asset</th><th>Source files</th>"
            if has_game:
                head += "<th>In the game</th>"
            if has_expect:
                head += "<th>Size</th>"
            rows = []
            for a in items:
                row = ""
                if has_thumbs:
                    src = self.thumb_for(d, a, page)
                    if src:
                        row += f'<td class="thumb"><a href="{src}" target="_blank"><img src="{src}" alt="" loading="lazy"></a></td>'
                    else:
                        ext = Path(a["sources"][0]).suffix.lstrip(".").upper() if a.get("sources") else ""
                        row += f'<td class="thumb"><span class="ph">{esc(ext or "no preview")}</span></td>'
                note = md.inline(a.get("note", "")) if a.get("note") else ""
                row += (f'<td id="{attr(a["id"])}"><div class="atitle">{esc(a.get("title", a["id"]))}</div>'
                        + (f'<div class="note">{note}</div>' if note else "")
                        + f'<div class="aid">{esc(a["id"])}</div></td>')
                row += f'<td>{self.link_list(src_root, a.get("sources", []))}</td>'
                if has_game:
                    row += f'<td>{self.link_list(game_root, a.get("game", []))}</td>'
                if has_expect:
                    row += f"<td>{self.expect_cell(src_root, a)}</td>"
                rows.append(f"<tr>{row}</tr>")
            parts.append(f'<div class="tablewrap"><table class="wikitable res"><thead><tr>{head}</tr></thead>'
                         f'<tbody>\n' + "\n".join(rows) + "\n</tbody></table></div>")
        return "\n".join(parts)

    def expect_cell(self, root: str, a: dict) -> str:
        exp = a.get("expect")
        if not exp:
            return ""
        got = None
        for rel in a.get("sources", []):
            p = Path(root) / rel
            if p.is_file():
                got = image_size(p)
                break
        want = tuple(int(x) if x.isdigit() else None for x in re.split(r"\s*[xX\u00d7]\s*", exp.strip()))
        if got is None:
            return f"expected {esc(exp)}"
        fits = all(w is None or w == g for w, g in zip(want, got))
        mark = '<span class="ok">&#10003;</span>' if fits else '<span class="bad">&#10007;</span>'
        return f"{mark} {got[0]}&times;{got[1]}<br>expected {esc(exp)}"

    def tasks_body(self, page: Page, d: dict, md: Markdown, summary: str) -> str:
        root = d.get("root", "")
        parts = [f'<div class="res-summary">{summary}</div>', "<h2 id=\"tasks\">Tasks</h2>"]
        for t in d.get("tasks", []):
            script = f'{root}/{t["script"]}' if root and t.get("script") else str(root or "")
            args = " ".join(t.get("args", []))
            cmd = f'powershell -ExecutionPolicy Bypass -File "{script}" {args}'.strip()
            cls = "task-card danger" if t.get("danger") else "task-card"
            badge = '<span class="badge">changes what players get</span>' if t.get("danger") else ""
            confirm = (f'<p class="note"><b>Asks first:</b> {md.inline(t["confirm"])}</p>' if t.get("confirm") else "")
            parts.append(
                f'<div class="{cls}" id="{attr(t["id"])}"><h3>{esc(t.get("label", t["id"]))}{badge}</h3>'
                f'<p>{md.inline(t.get("description", ""))}</p>{confirm}'
                f'<p class="note">Run it from a terminal:</p><pre data-lang="powershell"><code>{esc(cmd)}</code></pre>'
                f'<p class="note">Script: <a class="file" href="{attr(file_url(script))}">{esc(script)}</a></p></div>')
        return "\n".join(parts)

    # ---------------- layout pieces
    def cat_pages(self, key: str) -> list[Page]:
        return sorted((p for p in self.site.pages.values() if p.cat == key), key=lambda p: p.order)

    def sidebar(self, page: Page | None, out: str = "index.html") -> str:
        # category and other extra pages have no Page: their links must still be relative to where they are written
        cur_out = page.out if page else out
        o = []
        o.append(f'<div class="logo"><a href="{rel_url(cur_out, "index.html")}">{esc(SITE_TITLE)}</a></div>')
        o.append(f'<ul><li><a href="{rel_url(cur_out, "index.html")}"'
                 f'{" class=\"cur\"" if page is None and out == "index.html" else ""}>Main page</a></li></ul>')
        for key, name in CATEGORIES:
            pages = self.cat_pages(key)
            if not pages or key == NOTICES_CAT:
                continue
            is_cur = page is not None and page.cat == key
            top = [p for p in pages if not p.sub]
            subs: dict[str, list[Page]] = {}
            for p in pages:
                if p.sub:
                    subs.setdefault(p.sub, []).append(p)
            catlink = rel_url(cur_out, f"category/{CAT_SLUG[key]}.html")
            o.append(f'<details{" open" if is_cur else ""}><summary><a href="{catlink}">{esc(name)}</a> '
                     f'<span class="count">{len(pages)}</span></summary><ul>')
            for p in top:
                c = ' class="cur"' if page is p else ""
                o.append(f'<li><a href="{rel_url(cur_out, p.out)}"{c}>{esc(p.name)}</a></li>')
            for sname, sp in subs.items():
                open_sub = page is not None and page.sub == sname
                o.append(f'<li><details{" open" if open_sub else ""}><summary>{esc(sname)} '
                         f'<span class="count">{len(sp)}</span></summary><ul>')
                for p in sp:
                    c = ' class="cur"' if page is p else ""
                    o.append(f'<li><a href="{rel_url(cur_out, p.out)}"{c}>{esc(p.name)}</a></li>')
                o.append("</ul></details></li>")
            o.append("</ul></details>")
        return "\n".join(o)

    def wrap(self, out: str, title: str, inner: str, page: Page | None, desc: str = "") -> bytes:
        root = posixpath.relpath(".", posixpath.dirname(out) or ".")
        root = "./" if root == "." else root + "/"
        sub = f"<small>{esc(SITE_SUBTITLE)}</small>" if SITE_SUBTITLE else ""
        h = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)} - {esc(SITE_TITLE)}</title>
<link rel="stylesheet" href="{root}wiki.css">
</head><body>
<header class="top"><button id="navtoggle" aria-label="Menu">&#9776;</button>
<a class="brand" href="{root}index.html">{esc(SITE_TITLE)}{sub}</a>
<div class="search"><input id="q" type="search" placeholder="Search the wiki (press / to focus)" autocomplete="off" spellcheck="false"><div id="results" hidden></div></div></header>
<div class="layout"><nav class="side">
{self.sidebar(page, out)}
</nav>
<main class="content">
{inner}
<footer class="foot">{esc(FOOTER)}</footer>
</main></div>
<script>window.WIKI_ROOT="{root}";</script>
<script src="{root}wiki.js"></script>
</body></html>
"""
        return h.encode("utf-8")

    def toc(self, page: Page) -> str:
        hs = [h for h in page.headings]
        if not hs:
            return ""
        lvl = min(h[0] for h in hs)
        hs = [h for h in hs if h[0] <= lvl + 1]
        if len(hs) < 3:
            return ""
        if len(hs) > 100:
            hs = [h for h in hs if h[0] == lvl]
        truncated = len(hs) > 100
        hs = hs[:100]
        o = ["<div class=\"toc\"><b>Contents</b><ul>"]
        depth = 0
        for level, hid, text in hs:
            d = level - lvl
            while depth < d:
                o.append("<ul>")
                depth += 1
            while depth > d:
                o.append("</ul>")
                depth -= 1
            o.append(f'<li><a href="#{url_quote(hid)}">{esc(text)}</a></li>')
        while depth > 0:
            o.append("</ul>")
            depth -= 1
        if truncated:
            o.append("<li>...</li>")
        o.append("</ul></div>")
        return "".join(o)

    def article(self, page: Page) -> str:
        site = self.site
        crumbs = (f'<div class="crumbs"><a href="{rel_url(page.out, "index.html")}">Main page</a> &rsaquo; '
                  f'<a href="{rel_url(page.out, f"category/{CAT_SLUG[page.cat]}.html")}">{esc(CAT_NAME[page.cat])}</a></div>')
        date = datetime.date.fromtimestamp(page.mtime).isoformat()
        if not page.mtime:
            meta = ""
        elif SHOW_SOURCE and page.real:
            meta = (f'<p class="meta">Source: <a class="file" href="{attr(page.source_url)}">{esc(page.source_label)}</a>'
                    f' (edit the {"Markdown" if page.kind == "md" else "JSON"} there). Last changed {date}.</p>')
        else:
            meta = f'<p class="meta">Last changed {date}.</p>'
        bl = ""
        srcs = sorted((site.pages[s] for s in site.backlinks.get(page.vpath, ()) if s in site.pages),
                      key=lambda p: p.name.lower())
        if srcs:
            items = "".join(f'<li><a href="{rel_url(page.out, p.out)}">{esc(p.name)}</a></li>' for p in srcs)
            bl = f'<section class="backlinks"><h2>What links here</h2><ul>{items}</ul></section>'
        kind = "notice" if page.notice else page.kind
        return (f'<article data-wiki-kind="{kind}">{crumbs}<h1 class="title">{esc(page.title)}</h1>'
                f'{meta}{self.toc(page)}<div class="body">{page.body}</div>{bl}</article>')

    def box(self, key: str, from_out: str, link_title: bool = True) -> str:
        pages = self.cat_pages(key)
        lis = []
        for p in pages:
            first = f"<small>{esc(p.first)}</small>" if p.first else ""
            lis.append(f'<li><a href="{rel_url(from_out, p.out)}">{esc(p.name)}</a>{first}</li>')
        title = esc(CAT_NAME[key])
        if link_title:
            title = f'<a href="{rel_url(from_out, f"category/{CAT_SLUG[key]}.html")}">{title}</a>'
        return (f'<section class="box"><h2>{title}</h2><p class="blurb">{esc(CAT_BLURB[key])}</p>'
                f'<ul>{"".join(lis)}</ul></section>')

    def notices_html(self, from_out: str) -> str:
        """Highlighted boxes for the notices, newest stop first. Empty when there are none."""
        pages = self.cat_pages(NOTICES_CAT) if NOTICES_DIR is not None else []
        if not pages:
            return ""
        pages = sorted(pages, key=lambda p: (p.meta.get("stopped") or "", p.vpath), reverse=True)
        boxes = []
        for p in pages:
            m = p.meta
            vendor = m.get("vendor") or (re.match(r"(claude|codex|antigravity)-", Path(p.vpath).name, re.I) or [None, ""])[1].lower()
            who = {"claude": "Claude", "codex": "Codex", "antigravity": "Antigravity"}.get(vendor, "Agent")
            when = []
            if m.get("stopped"):
                when.append(f"stopped {local_time(m['stopped'])}")
            else:
                when.append(f"note changed {datetime.date.fromtimestamp(p.mtime).isoformat()}")
            if m.get("reason"):
                when.append(f"on its {esc(m['reason'])}")
            if m.get("resets"):
                when.append(f"resets {local_time(m['resets'])}")
            label, bullets = notice_bullets(p.notice_src)
            items = "".join(f"<li>{simple_inline(b)}</li>" for b in bullets)
            head = f'<span class="vdot"></span><b>{esc(who)}</b> &middot; <a href="{rel_url(from_out, p.out)}">{esc(m.get("chat") or p.title)}</a>'
            boxes.append(f'<div class="notice v-{attr(vendor or "agent")}"><div class="nhead">{head}</div>'
                         f'<div class="nmeta">{" &middot; ".join(when)}</div>'
                         + (f'<div class="nlabel">{esc(label)}</div><ul>{items}</ul>' if items else "") + "</div>")
        title = esc(NOTICES_TITLE)
        return (f"<style>{NOTICE_CSS}</style>"
                f'<section class="notices"><h2><a href="{rel_url(from_out, f"category/{CAT_SLUG[NOTICES_CAT]}.html")}">{title}</a> '
                f'<span class="count">{len(pages)}</span></h2>{"".join(boxes)}</section>')

    def build_extra_pages(self) -> None:
        total = len(self.site.pages)
        intro = (
            f'<article><h1 class="title">{esc(SITE_TITLE)}</h1>'
            + (f'<p class="home-intro">{INTRO_HTML}</p>' if INTRO_HTML else "")
            + f'<p class="meta">{INTRO_NOTE.replace("{pages}", str(total))}</p>'
            + self.notices_html("index.html") +
            '<div class="grid">' + "".join(self.box(k, "index.html") for k, _ in CATEGORIES
                                           if k != NOTICES_CAT and self.cat_pages(k)) +
            '</div></article>')
        self.files["index.html"] = self.wrap("index.html", "Main page", intro, None)
        for key, name in CATEGORIES:
            pages = self.cat_pages(key)
            if not pages:
                continue
            out = f"category/{CAT_SLUG[key]}.html"
            items = []
            last_sub = None
            for p in pages:
                if p.sub != last_sub:
                    last_sub = p.sub
                    if p.sub:
                        items.append(f'<li class="sub-h">{esc(p.sub)}</li>')
                first = f"<small>{esc(p.first)}</small>" if p.first else ""
                items.append(f'<li><a href="{rel_url(out, p.out)}">{esc(p.name)}</a>{first}</li>')
            inner = (f'<article><div class="crumbs"><a href="{rel_url(out, "index.html")}">Main page</a></div>'
                     f'<h1 class="title">Category: {esc(name)}</h1><p class="meta">{esc(CAT_BLURB[key])} {len(pages)} pages.</p>'
                     f'<ul class="catlist">{"".join(items)}</ul></article>')
            fake = Page(out, None)
            fake.cat = key
            self.files[out] = self.wrap(out, "Category: " + name, inner, None)

    def build_search_index(self) -> bytes:
        entries = []
        for p in sorted(self.site.pages.values(), key=lambda p: (p.cat, p.order)):
            if p.notice:
                continue
            hs = [[h[2][:90], h[1]] for h in p.headings[:300]]
            text = p.text if p.title == p.name else p.title + ". " + p.text
            entries.append({"t": p.name, "u": p.out, "c": CAT_NAME[p.cat], "h": hs, "x": text[:5000]})
        data = json.dumps(entries, ensure_ascii=True, separators=(",", ":"))
        return ("window.WIKI_INDEX=" + data + ";\n").encode("utf-8")

    # ---------------- run
    def build(self) -> None:
        self.discover()
        self.render_pages()
        self.resource_pages_build()
        site = self.site
        for page in site.pages.values():
            self.files[page.out] = self.wrap(page.out, page.title, self.article(page), page)
        self.build_extra_pages()
        self.files["wiki.css"] = asset("wiki.css")
        self.files["wiki.js"] = asset("wiki.js") + b"\n" + asset("reader.js")
        self.files["search-index.js"] = self.build_search_index()

    def anchor_problems(self) -> list[tuple[str, str, str]]:
        bad = []
        seen = set()
        for src, tgt, frag in self.site.anchor_checks:
            page = self.site.pages.get(tgt)
            if page is None or (src, tgt, frag) in seen:
                continue
            seen.add((src, tgt, frag))
            if frag not in page.ids and frag.lower() not in {i.lower() for i in page.ids}:
                bad.append((src, tgt, frag))
        return bad


def sync(builder: Builder, check: bool) -> int:
    out = builder.out
    out.mkdir(parents=True, exist_ok=True) if not check else None
    manifest_path = out / MANIFEST
    old: list[str] = []
    if manifest_path.exists():
        try:
            old = json.loads(manifest_path.read_text(encoding="utf-8")).get("files", [])
        except (ValueError, OSError):
            old = []
    wanted: dict[str, bytes | Path] = dict(builder.files)
    for media, src in builder.site.images_copied.items():
        wanted[media] = src
    changed, written = [], 0
    for rel, data in sorted(wanted.items()):
        target = out / rel
        if isinstance(data, Path):
            new = data.read_bytes()
        else:
            new = data
        if not target.exists() or target.read_bytes() != new:
            changed.append(rel)
            if not check:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(new)
                written += 1
    stale = [r for r in old if r not in wanted and (out / r).exists()]
    for rel in stale:
        if check:
            continue
        p = (out / rel).resolve()
        if out.resolve() in p.parents:
            p.unlink()
            d = p.parent
            while d != out.resolve() and d.exists() and not any(d.iterdir()):
                d.rmdir()
                d = d.parent
    new_manifest = json.dumps({"note": "Files generated by the workspace-wiki build_wiki.py; only these are ever deleted.",
                               "files": sorted(wanted)}, indent=1)
    if not check and (not manifest_path.exists() or manifest_path.read_text(encoding="utf-8") != new_manifest):
        manifest_path.write_text(new_manifest, encoding="utf-8")
    if check:
        for r in changed:
            print("out of date:", r)
        for r in stale:
            print("stale (would be removed):", r)
        if not changed and not stale:
            print("Wiki is current.")
        return 1 if (changed or stale) else 0
    print(f"Wrote {written} file(s), removed {len(stale)} stale, {len(wanted)} files in {out}.")
    return 0


def summary(b: Builder) -> None:
    s = b.site
    md_pages = [p for p in s.pages.values() if p.kind == "md"]
    print(f"Pages: {len(md_pages)} Markdown + {len(b.resource_pages)} resource pages "
          f"+ {len([k for k, _ in CATEGORIES if b.cat_pages(k)])} category pages + main page.")
    print("Categories: " + "; ".join(f"{n} {len(b.cat_pages(k))}" for k, n in CATEGORIES))
    print(f"Images: {len(s.images_rel)} linked in place, {len(s.images_copied)} copied to media/, "
          f"{len(s.images_remote)} remote.")
    print(f"Search index: {len(b.files['search-index.js']) // 1024} KB. Resource paths missing on disk: {b.res_missing}.")
    if b.unplaced:
        print("Pages I could not place (put in Game & design):", *b.unplaced, sep="\n  ")
    bl = sorted(set(s.broken_links))
    print(f"BROKEN links: {len(bl)}")
    for src, dest, real in bl:
        print(f"  {src}: ({dest}) -> {real}")
    bi = sorted(set(s.broken_images))
    print(f"BROKEN images: {len(bi)}")
    for src, dest in bi:
        print(f"  {src}: {dest}")
    an = b.anchor_problems()
    print(f"Broken #anchors: {len(an)}")
    for src, tgt, frag in an[:60]:
        print(f"  {src} -> {tgt}#{frag}")
    if len(an) > 60:
        print(f"  ... and {len(an) - 60} more")


def main() -> int:
    ap = argparse.ArgumentParser(description="Build a project wiki (static HTML) from its Markdown docs.")
    ap.add_argument("--config", type=Path, required=True, help="path to wiki.config.json")
    ap.add_argument("--out", type=Path, default=None, help="output folder (default: the config's out, else wiki beside it)")
    ap.add_argument("--check", action="store_true", help="report pages out of date; write nothing")
    ap.add_argument("--page-source", help="Resolve a published article to Markdown without building")
    args = ap.parse_args()
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    config = args.config.resolve()
    if not config.is_file():
        print(f"Config not found: {config}")
        return 2
    configure(json.loads(config.read_text(encoding="utf-8-sig")), config.parent)
    b = Builder(args.out.resolve() if args.out else DEFAULT_OUT)
    if args.page_source:
        b.discover()
        page = next((p for p in b.site.pages.values() if p.out == args.page_source and not p.notice), None)
        print(json.dumps(str(page.real) if page else None))
        return 0
    b.build()
    if not args.check:
        summary(b)
    return sync(b, args.check)


if __name__ == "__main__":
    sys.exit(main())
