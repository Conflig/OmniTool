// Electron-free path helpers shared by the main process and the node checks.
// Keep this module free of `electron` imports so it can be compiled and tested with plain Node.
import fs from 'node:fs';
import path from 'node:path';
import type { ProjectItem } from '../shared/types';

export function stripExtendedWinPrefix(p: string): string {
  let cleaned = (p || '').trim();
  if (cleaned.startsWith('\\\\?\\UNC\\')) {
    cleaned = '\\\\' + cleaned.slice(8);
  } else if (cleaned.startsWith('\\\\?\\')) {
    cleaned = cleaned.slice(4);
  }
  // Malformed two-slash file://E:/... URIs often turn into \\E:\... on Windows; a real UNC host never contains ':'.
  const malformedDrive = cleaned.match(/^\\\\+([a-zA-Z]:(?:[\\/]|$).*)$/);
  if (malformedDrive) {
    cleaned = malformedDrive[1];
  }
  return cleaned;
}

/**
 * Converts a local path or file: URI (including malformed two-slash `file://E:/...` or `file://e%3A/...`
 * URIs written by `agy --new-project` on Windows, and `\\E:\...` paths) into a clean filesystem path.
 */
export function fileUriToFsPath(raw: string): string {
  let cleaned = stripExtendedWinPrefix(raw);
  if (!cleaned) return '';
  if (/^file:/i.test(cleaned)) {
    let rest = cleaned.replace(/^file:\/\//i, '');
    try {
      rest = decodeURIComponent(rest);
    } catch {}
    const winDrive = rest.match(/^\/+([a-zA-Z]:(?:[\\/]|$).*)$/) || rest.match(/^([a-zA-Z]:(?:[\\/]|$).*)$/);
    if (winDrive) {
      cleaned = winDrive[1];
    } else if (rest.startsWith('/')) {
      cleaned = process.platform === 'win32' ? rest.replace(/^\/+/, '') : rest;
    } else if (process.platform === 'win32' && rest.includes('/')) {
      // Real UNC file://server/share/... (host has no ':')
      cleaned = '\\\\' + rest.replace(/\//g, '\\');
    } else {
      cleaned = rest;
    }
  }
  return stripExtendedWinPrefix(cleaned);
}

/** True when a session is a top-level user conversation rather than a spawned subagent or review guardian. */
export function isForegroundChatSession(
  s: { isSubagent?: boolean; workerRole?: 'foreground' | 'subagent' | 'guardian' } | null | undefined
): boolean {
  if (!s) return false;
  return !s.isSubagent && s.workerRole !== 'subagent' && s.workerRole !== 'guardian';
}

export function normalizeFsPath(p: string): string {
  const resolved = path.resolve(stripExtendedWinPrefix(p));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** True when `candidate` equals `root` or lies inside it (case-insensitive on Windows, `\\?\`-safe). */
export function pathsMatchProject(candidate: string | null | undefined, root: string | null | undefined): boolean {
  if (!candidate || !root) return false;
  const normCandidate = normalizeFsPath(candidate);
  const normRoot = normalizeFsPath(root);
  if (normCandidate === normRoot) return true;
  const withSep = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;
  return normCandidate.startsWith(withSep);
}

export function pathsMatchAnyRoot(candidate: string | null | undefined, roots: string[]): boolean {
  return roots.some((r) => pathsMatchProject(candidate, r));
}

/** Folder where chats start (Claude/Codex/Antigravity cwd). Defaults to the project folder. */
export function getProjectWorkDir(project: Pick<ProjectItem, 'rootPath' | 'workDir'>): string {
  const wd = (project.workDir || '').trim();
  return wd || project.rootPath;
}

/** rootPath + workDir (deduplicated): chats whose cwd is inside either belong to the project. */
export function getProjectChatRoots(project: Pick<ProjectItem, 'rootPath' | 'workDir'> | null | undefined): string[] {
  if (!project) return [];
  const out: string[] = [];
  for (const p of [project.rootPath, project.workDir]) {
    const t = (p || '').trim();
    if (t && !out.some((o) => normalizeFsPath(o) === normalizeFsPath(t))) out.push(t);
  }
  return out;
}

/** rootPath + workDir + linked folders: the only places the wiki protocol and native link opening may touch. */
export function getProjectAllowedRoots(project: ProjectItem | null | undefined): string[] {
  if (!project) return [];
  const out = getProjectChatRoots(project);
  for (const lf of project.linkedFolders || []) {
    const t = (lf?.path || '').trim();
    if (t && !out.some((o) => normalizeFsPath(o) === normalizeFsPath(t))) out.push(t);
  }
  return out;
}

function realOrNull(p: string): string | null {
  try {
    return fs.realpathSync.native(stripExtendedWinPrefix(p));
  } catch {
    return null;
  }
}

/**
 * Resolves `target` to its real path and returns it only if it lies inside one of the real `roots`.
 * Junctions/symlinks inside a root that point outside every root are rejected, as are missing files.
 */
export function resolveInsideRoots(target: string, roots: string[]): string | null {
  if (!target || roots.length === 0) return null;
  if (target.includes('\0')) return null;
  const real = realOrNull(path.resolve(stripExtendedWinPrefix(target)));
  if (!real) return null;
  for (const root of roots) {
    const realRoot = realOrNull(root);
    if (realRoot && pathsMatchProject(real, realRoot)) return stripExtendedWinPrefix(real);
  }
  return null;
}

// ---------------------------------------------------------------------------
// omnitool-file: URLs. The URL path mirrors the absolute path so relative links
// (../../other-folder/x.png) resolve the same way they would on disk.
//   Windows: omnitool-file://local/E:/Folder/wiki/index.html
//   POSIX:   omnitool-file://local/home/me/wiki/index.html
// ---------------------------------------------------------------------------
export const OMNI_FILE_SCHEME = 'omnitool-file';
export const OMNI_FILE_HOST = 'local';

export function pathToOmniFileUrl(absPath: string): string {
  const clean = path.resolve(stripExtendedWinPrefix(absPath));
  const segments = clean.split(/[\\/]+/).filter((s) => s.length > 0);
  if (process.platform === 'win32' && clean.startsWith('\\\\')) segments.unshift('_unc');
  const encoded = segments.map((s, i) =>
    i === 0 && /^[a-zA-Z]:$/.test(s) ? s : encodeURIComponent(s)
  );
  return `${OMNI_FILE_SCHEME}://${OMNI_FILE_HOST}/${encoded.join('/')}`;
}

/** Converts an omnitool-file: or file: URL to an absolute path. Returns null for any other shape. */
export function urlToLocalPath(rawUrl: string): string | null {
  // Pre-normalize malformed two-slash Windows drive URLs (file://E:/... or file://e%3A/...) so WHATWG URL does not reject '%3A' in hostname.
  const normalizedUrl = (rawUrl || '').replace(/^file:\/\/([a-zA-Z](?::|%3[aA]))(?=\/|$|#|\?)/i, 'file:///$1');
  let u: URL;
  try {
    u = new URL(normalizedUrl);
  } catch {
    return null;
  }
  let pathname: string;
  if (u.protocol === `${OMNI_FILE_SCHEME}:`) {
    if (u.hostname.toLowerCase() !== OMNI_FILE_HOST) return null;
    pathname = u.pathname;
  } else if (u.protocol === 'file:') {
    if (u.hostname && u.hostname.toLowerCase() !== 'localhost') {
      let hostDecoded = u.hostname;
      try {
        hostDecoded = decodeURIComponent(u.hostname);
      } catch {}
      // Malformed file://E:/foo or file://e%3A/foo treats the drive letter as hostname.
      if (/^[a-zA-Z]:$/.test(hostDecoded)) {
        try {
          return path.normalize(`${hostDecoded}${decodeURIComponent(u.pathname).replace(/\//g, '\\')}`);
        } catch {
          return null;
        }
      }
      // UNC path: file://server/share/x
      if (process.platform !== 'win32') return null;
      try {
        return path.normalize(`\\\\${hostDecoded}${decodeURIComponent(u.pathname).replace(/\//g, '\\')}`);
      } catch {
        return null;
      }
    }
    pathname = u.pathname;
  } else {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  if (process.platform === 'win32') {
    if (u.protocol === OMNI_FILE_SCHEME + ':' && /^\/_unc\/[^/]+\/[^/]+/.test(decoded)) {
      return path.normalize('\\\\' + decoded.slice(6).replace(/\//g, '\\'));
    }
    const m = decoded.match(/^\/([a-zA-Z]:)(\/.*)?$/);
    if (!m) return null;
    return path.normalize(`${m[1]}${(m[2] || '/').replace(/\//g, '\\')}`);
  }
  return path.normalize(decoded || '/');
}

export const WIKI_MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm'
};

export function mimeForPath(p: string): string {
  return WIKI_MIME_BY_EXT[path.extname(p).toLowerCase()] || 'application/octet-stream';
}

// ---------------------------------------------------------------------------
// Projects root
// ---------------------------------------------------------------------------

/** Characters Windows refuses in folder names, plus path separators. */
export function sanitizeProjectFolderName(raw: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = (raw || '').trim().replace(/[. ]+$/, '');
  if (!name) return { ok: false, error: 'Project name is empty.' };
  if (/[<>:"/\\|?*\x00-\x1f]/.test(name)) {
    return { ok: false, error: 'Project name cannot contain < > : " / \\ | ? * or control characters.' };
  }
  if (name === '.' || name === '..') return { ok: false, error: 'Project name cannot be "." or "..".' };
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) {
    return { ok: false, error: `"${name}" is a reserved Windows name.` };
  }
  return { ok: true, name };
}

/**
 * Walks up from each start folder looking for the OmniTool repo (package.json with name "omnitool").
 * Returns the repo root, or null when OmniTool is not running from inside its repo.
 */
export function findOmniToolRepoRoot(startDirs: Array<string | null | undefined>, maxLevels = 6): string | null {
  for (const start of startDirs) {
    if (!start) continue;
    let dir = path.resolve(start);
    for (let i = 0; i <= maxLevels; i++) {
      const pkg = path.join(dir, 'package.json');
      try {
        if (fs.existsSync(pkg) && !dir.toLowerCase().includes('.asar')) {
          const parsed = JSON.parse(fs.readFileSync(pkg, 'utf8')) as { name?: unknown };
          if (typeof parsed.name === 'string' && parsed.name.toLowerCase() === 'omnitool') return dir;
        }
      } catch {}
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

export const GLOBAL_SKILLS_FOLDER_NAME = 'Global skills';

export function defaultGlobalSkillsDir(projectsRoot: string | null | undefined): string | null {
  const r = (projectsRoot || '').trim();
  return r ? path.join(r, GLOBAL_SKILLS_FOLDER_NAME) : null;
}
