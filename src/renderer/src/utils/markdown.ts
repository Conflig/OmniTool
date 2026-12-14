// Small, safe Markdown renderer for AGENTS.md / overview docs.
// Everything is HTML-escaped; raw HTML in the Markdown is shown as text, never rendered.
// Supports: headings h1-h6, paragraphs, fenced code, inline code, bold/italic/strike, links, images,
// autolinks, blockquotes, horizontal rules, ordered/unordered nested lists and pipe tables.

export interface MarkdownOptions {
  /**
   * Absolute URL of the Markdown file (e.g. omnitool-file://local/E:/proj/AGENTS.md).
   * Relative links and images resolve against it; without it they render as plain text.
   */
  baseUrl?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Allow-list for link/image targets. Returns null for anything unsafe (javascript:, data:, ...). */
function safeUrl(raw: string, kind: 'link' | 'img', opts: MarkdownOptions): string | null {
  const t = (raw || '').trim();
  if (!t) return null;
  if (t.startsWith('#')) return kind === 'link' ? t : null;
  if (/^https?:\/\//i.test(t)) return t;
  if (kind === 'link' && /^mailto:/i.test(t)) return t;
  if (kind === 'link' && /^file:\/\//i.test(t)) return t;
  if (/^omnitool-file:\/\//i.test(t)) return t;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null; // javascript:, data:, vbscript:, other schemes
  if (!opts.baseUrl) return null;
  try {
    const resolved = new URL(t, opts.baseUrl).href;
    return /^(omnitool-file|file|https?):/i.test(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z#0-9]+;/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

const MARK = '\u0000';

function formatInline(text: string, opts: MarkdownOptions): string {
  const tokens: string[] = [];
  const stash = (html: string) => {
    tokens.push(html);
    return `${MARK}${tokens.length - 1}${MARK}`;
  };
  let t = (text || '').split(MARK).join('');

  // Backslash escapes for markdown punctuation
  t = t.replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, (_m, ch: string) => stash(escapeHtml(ch)));
  // Code spans first so nothing inside them is formatted
  t = t.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_m, _ticks: string, code: string) =>
    stash(`<code>${escapeHtml(code.trim())}</code>`)
  );
  // Images ![alt](src "title")
  t = t.replace(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)/g, (m, alt: string, src: string, title?: string) => {
    const u = safeUrl(src, 'img', opts);
    if (!u) return stash(escapeHtml(alt ? `[image: ${alt}]` : m));
    return stash(
      `<img src="${escapeHtml(u)}" alt="${escapeHtml(alt)}"${title ? ` title="${escapeHtml(title)}"` : ''} loading="lazy">`
    );
  });
  // Links [label](href "title")
  t = t.replace(/\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)/g, (_m, label: string, href: string, title?: string) => {
    const u = safeUrl(href, 'link', opts);
    // Labels may already hold stashed tokens (an image or code inside the link text).
    const inner = label.includes(MARK)
      ? label
          .split(new RegExp(`(${MARK}\\d+${MARK})`))
          .map((part) => {
            const m = part.match(new RegExp(`^${MARK}(\\d+)${MARK}$`));
            return m ? tokens[Number(m[1])] ?? '' : formatInline(part, opts);
          })
          .join('')
      : formatInline(label, opts);
    if (!u) return stash(inner);
    return stash(`<a href="${escapeHtml(u)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${inner}</a>`);
  });
  // Autolinks <https://...>
  t = t.replace(/<(https?:\/\/[^>\s]+)>/g, (_m, u: string) => stash(`<a href="${escapeHtml(u)}">${escapeHtml(u)}</a>`));

  t = escapeHtml(t);
  t = t
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\s][^_]*?)_(?![_\w])/g, '$1<em>$2</em>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>');

  return t.replace(new RegExp(`${MARK}(\\d+)${MARK}`, 'g'), (_m, i: string) => tokens[Number(i)] ?? '');
}

/** Splits a table row on unescaped pipes outside code spans. */
function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '\\|';
      i++;
      continue;
    }
    if (ch === '`') inCode = !inCode;
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

function indentWidth(ws: string): number {
  let n = 0;
  for (const ch of ws) n += ch === '\t' ? 4 : 1;
  return n;
}

export function renderMarkdownToHtml(md: string, opts: MarkdownOptions = {}): string {
  const lines = (md || '').replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const usedIds = new Map<string, number>();

  // List state: stack of open lists (each has an open <li>)
  const listStack: Array<{ indent: number; tag: 'ul' | 'ol' }> = [];
  const closeTopList = () => {
    const top = listStack.pop();
    if (top) out.push(`</li></${top.tag}>`);
  };
  const closeAllLists = () => {
    while (listStack.length) closeTopList();
  };

  let para: string[] = [];
  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${formatInline(para.join(' '), opts)}</p>`);
      para = [];
    }
  };

  let i = 0;
  let pendingBlank = false;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code
    const fence = line.match(FENCE);
    if (fence) {
      flushPara();
      closeAllLists();
      pendingBlank = false;
      const marker = fence[1];
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) {
        buf.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }

    if (!trimmed) {
      flushPara();
      if (listStack.length) pendingBlank = true;
      i++;
      continue;
    }

    // Lists (nested by indentation)
    const li = line.match(LIST_ITEM);
    if (li && !HR.test(line)) {
      flushPara();
      pendingBlank = false;
      const indent = indentWidth(li[1]);
      const marker = li[2];
      const tag: 'ul' | 'ol' = /\d/.test(marker) ? 'ol' : 'ul';
      while (listStack.length && indent < listStack[listStack.length - 1].indent) closeTopList();
      const top = listStack[listStack.length - 1];
      if (top && indent === top.indent && tag !== top.tag) closeTopList();
      const cur = listStack[listStack.length - 1];
      if (!cur || indent > cur.indent) {
        const start = tag === 'ol' ? parseInt(marker, 10) : 1;
        out.push(tag === 'ol' && start !== 1 ? `<ol start="${start}">` : `<${tag}>`);
        listStack.push({ indent, tag });
      } else {
        out.push('</li>');
      }
      let content = li[3];
      const task = content.match(/^\[([ xX])\]\s+(.*)$/);
      if (task) content = `${task[1].trim() ? '☑' : '☐'} ${task[2]}`;
      out.push(`<li>${formatInline(content, opts)}`);
      i++;
      continue;
    }

    // Continuation line of the current list item
    if (listStack.length) {
      const lead = indentWidth(line.match(/^\s*/)?.[0] || '');
      if (lead > listStack[listStack.length - 1].indent) {
        out.push(`${pendingBlank ? '<br>' : ' '}${formatInline(trimmed, opts)}`);
        pendingBlank = false;
        i++;
        continue;
      }
      closeAllLists();
      pendingBlank = false;
    }

    // Horizontal rule
    if (HR.test(line)) {
      flushPara();
      out.push('<hr>');
      i++;
      continue;
    }

    // Headings
    const h = line.match(HEADING);
    if (h) {
      flushPara();
      const level = h[1].length;
      const inner = formatInline(h[2], opts);
      let id = slugify(h[2]) || `section-${out.length}`;
      const seen = usedIds.get(id) || 0;
      usedIds.set(id, seen + 1);
      if (seen) id = `${id}-${seen}`;
      out.push(`<h${level} id="${escapeHtml(id)}">${inner}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote (rendered recursively)
    if (/^\s{0,3}>/.test(line)) {
      flushPara();
      const buf: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
        i++;
      }
      out.push(`<blockquote>${renderMarkdownToHtml(buf.join('\n'), opts)}</blockquote>`);
      continue;
    }

    // Pipe tables
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      flushPara();
      const header = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1]).map((c) => {
        const l = c.startsWith(':');
        const r = c.endsWith(':');
        return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
      });
      const alignAttr = (idx: number) => (aligns[idx] ? ` style="text-align:${aligns[idx]}"` : '');
      const rows: string[] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitTableRow(lines[i]);
        const tds = header.map((_h, idx) => `<td${alignAttr(idx)}>${formatInline(cells[idx] ?? '', opts)}</td>`);
        rows.push(`<tr>${tds.join('')}</tr>`);
        i++;
      }
      out.push(
        `<div class="md-table-wrap"><table><thead><tr>${header
          .map((c, idx) => `<th${alignAttr(idx)}>${formatInline(c, opts)}</th>`)
          .join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
      );
      continue;
    }

    para.push(trimmed);
    i++;
  }

  flushPara();
  closeAllLists();
  return out.join('\n');
}
