/// <reference types="vite/client" />
// omnitool-file: protocol for the project Wiki tab.
//
// URL path mirrors the absolute path (omnitool-file://local/E:/Projects/X/wiki/index.html), so a wiki
// page's relative links such as ../../../Other/x.png resolve exactly as they would on disk. Only files
// inside the active project's allowed roots (rootPath, workDir, linkedFolders; real paths) are served.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { protocol } from 'electron';
import readerScript from '../../.claude/skills/workspace-wiki/assets/reader.js?raw';
import {
  OMNI_FILE_SCHEME,
  mimeForPath,
  normalizeFsPath,
  resolveInsideRoots,
  urlToLocalPath
} from './projectPaths';

/** Must run before app `ready`. */
export function registerOmniFileSchemePrivileged(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: OMNI_FILE_SCHEME,
      privileges: {
        standard: true, // relative URLs + ../ resolve like http
        secure: true, // localStorage, crypto etc. for the wiki's own JS
        supportFetchAPI: true, // the wiki search can fetch its index
        stream: true
      }
    }
  ]);
}

const HTML_EXT = /\.(html?|xhtml)$/i;

export function isWikiHtmlUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return HTML_EXT.test(decodeURIComponent(u.pathname));
  } catch {
    return false;
  }
}

// Injected into every HTML page served through the protocol (never written to disk). It reports the
// current page to OmniTool, keeps wiki-to-wiki navigation inside the frame and hands every other
// link (files, folders, file:///, http) to OmniTool so it can open them natively.
const BRIDGE_SCRIPT = `<script data-omnitool-wiki-bridge>
${readerScript}
(function () {
  if (window.top === window) return;
  function post(m) { try { m.__omnitoolWiki = true; window.parent.postMessage(m, '*'); } catch (e) {} }
  function report() {
    var article = document.querySelector('main article');
    var kind = article && article.getAttribute('data-wiki-kind');
    var editable = kind ? kind === 'md' : !!(article && article.querySelector('.body'));
    post({ type: 'location', href: location.href, title: document.title || '', editable: editable });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', report); else report();
  window.addEventListener('hashchange', report);
  window.addEventListener('popstate', report);
  var HTML = /\\.(html?|xhtml)$/i;
  window.addEventListener('click', function (ev) {
    if (ev.defaultPrevented || ev.button !== 0) return;
    var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a) return;
    var raw = a.getAttribute('href') || '';
    if (!raw || raw.charAt(0) === '#' || /^javascript:/i.test(raw)) return;
    var u;
    try { u = new URL(raw, location.href); } catch (e) { return; }
    if (u.protocol === '${OMNI_FILE_SCHEME}:') {
      var p = '';
      try { p = decodeURIComponent(u.pathname); } catch (e) { p = u.pathname; }
      if (HTML.test(p)) {
        if (a.target && a.target !== '_self') { ev.preventDefault(); location.href = u.href; }
        return;
      }
      ev.preventDefault();
      post({ type: 'open-native', href: u.href });
      return;
    }
    ev.preventDefault();
    if (u.protocol === 'file:') post({ type: 'open-native', href: u.href });
    else if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:') post({ type: 'open-external', href: u.href });
  });
  window.addEventListener('message', function (ev) {
    if (ev.source !== window.parent || !ev.data || ev.data.__omnitoolWikiCmd !== 'reload') return;
    location.reload();
  });
})();
</script>`;

function injectBridge(html: string): string {
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}\n${BRIDGE_SCRIPT}`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => `${m}\n${BRIDGE_SCRIPT}`);
  return `${BRIDGE_SCRIPT}\n${html}`;
}

function notFound(): Response {
  return new Response('Not found (or outside this project\'s folders)', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
  });
}

/**
 * Serves omnitool-file: URLs. `getAllowedRoots` returns the active project's allowed folders at
 * request time, so switching projects immediately changes what may be read.
 */
export function installOmniFileProtocol(getAllowedRoots: () => string[]): void {
  protocol.handle(OMNI_FILE_SCHEME, async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405 });
    }
    const requested = urlToLocalPath(request.url);
    if (!requested) return notFound();
    const roots = getAllowedRoots();
    let real = resolveInsideRoots(requested, roots);
    if (!real) return notFound();

    let stat: fs.Stats;
    try {
      stat = fs.statSync(real);
    } catch {
      return notFound();
    }
    if (stat.isDirectory()) {
      const idx = resolveInsideRoots(path.join(real, 'index.html'), roots);
      if (!idx) return notFound();
      real = idx;
      try {
        stat = fs.statSync(real);
      } catch {
        return notFound();
      }
    }
    if (!stat.isFile()) return notFound();

    const mime = mimeForPath(real);
    const headers: Record<string, string> = {
      'content-type': mime,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    };

    if (mime.startsWith('text/html')) {
      let html = '';
      try {
        html = fs.readFileSync(real, 'utf8');
      } catch {
        return notFound();
      }
      return new Response(request.method === 'HEAD' ? null : injectBridge(html), { status: 200, headers });
    }

    headers['content-length'] = String(stat.size);
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
    const body = Readable.toWeb(fs.createReadStream(real)) as unknown as ReadableStream;
    return new Response(body, { status: 200, headers });
  });
}

/** Watches <rootPath>/wiki recursively and calls back (debounced) when anything in it changes. */
export class WikiWatcher {
  private watcher: fs.FSWatcher | null = null;
  private watchedKey = '';
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly onChange: () => void, private readonly debounceMs = 600) {}

  /** Point the watcher at `dir` (or stop with null). Cheap to call on every poll tick. */
  public sync(dir: string | null): void {
    const exists = Boolean(dir && fs.existsSync(dir));
    const key = exists && dir ? normalizeFsPath(dir) : '';
    if (key === this.watchedKey && (this.watcher || !key)) return;
    this.close();
    if (!key || !dir) return;
    try {
      this.watcher = fs.watch(dir, { recursive: true }, () => this.schedule());
      this.watcher.on('error', () => this.close());
      this.watchedKey = key;
    } catch {
      this.watcher = null;
      this.watchedKey = '';
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onChange();
    }, this.debounceMs);
  }

  public close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      this.watcher?.close();
    } catch {}
    this.watcher = null;
    this.watchedKey = '';
  }
}
