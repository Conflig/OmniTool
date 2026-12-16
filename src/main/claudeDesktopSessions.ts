import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Claude Desktop's own chat list (read-only). Electron-free, so it can be tested with plain Node.
 *
 * Claude Desktop keeps one record per Code-tab chat in
 * `<its data folder>/claude-code-sessions/<account>/<org>/local_<uuid>.json`. Each record links the
 * desktop chat id (`sessionId`, "local_...") to the Claude Code transcript id (`cliSessionId`).
 * `claude://code/continue?session=` only switches chats when it gets the desktop id; with the
 * transcript id of a chat that Claude Desktop already has, it does nothing (measured 2026-12-14).
 */

const SESSIONS_FOLDER = 'claude-code-sessions';

export interface ClaudeDesktopChat {
  /** Claude Desktop's chat id, "local_<uuid>". */
  desktopId: string;
  title: string;
  archived: boolean;
  lastActivityAt: number;
}

function listDirs(parent: string): string[] {
  try {
    return fs
      .readdirSync(parent, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(parent, d.name));
  } catch {
    return [];
  }
}

/** Every Claude Desktop data folder on this machine that holds a chat list. */
export function findClaudeDesktopDataDirs(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string[] {
  const candidates: string[] = [];
  const local = env.LOCALAPPDATA || '';
  const roaming = env.APPDATA || '';
  if (local) {
    // Store (MSIX) install: data moved out of the package, one folder per package name.
    candidates.push(...listDirs(path.join(local, 'Claude-Data')));
    // Store install, older layout: inside the package's own redirected Roaming folder.
    for (const pkg of listDirs(path.join(local, 'Packages'))) {
      if (/^claude_/i.test(path.basename(pkg))) {
        candidates.push(path.join(pkg, 'LocalCache', 'Roaming', 'Claude'));
      }
    }
  }
  if (roaming) candidates.push(path.join(roaming, 'Claude'));
  candidates.push(path.join(home, 'Library', 'Application Support', 'Claude'));
  candidates.push(path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude'));

  const seen = new Set<string>();
  const out: string[] = [];
  for (const dir of candidates) {
    const key = dir.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (fs.existsSync(path.join(dir, 'config.json')) || fs.statSync(path.join(dir, SESSIONS_FOLDER)).isDirectory()) out.push(dir);
    } catch {}
  }
  return out;
}

export interface ClaudeScope {
  chats: Map<string, ClaudeDesktopChat>;
  quota: import('../shared/types').VendorQuotaState['claude'];
  key: string;
}

const recordCache = new Map<string, { stamp: string; ids: string[]; chat: ClaudeDesktopChat }>();
function readChat(file: string) {
  const stat = fs.statSync(file);
  const stamp = stat.mtimeMs + ':' + stat.size;
  const cached = recordCache.get(file);
  if (cached?.stamp === stamp) return cached;
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!/^local_[0-9a-z-]+$/i.test(rec.sessionId)) return;
  const ids = [rec.cliSessionId, rec.lastAssistantCliSessionId]
    .filter((id): id is string => typeof id === 'string').map(id => id.toLowerCase());
  const chat = { desktopId: rec.sessionId, title: typeof rec.title === 'string' ? rec.title : '',
    archived: rec.isArchived === true, lastActivityAt: Number(rec.lastActivityAt) || 0 };
  const entry = { stamp, ids, chat };
  if (recordCache.size > 2000) recordCache.clear();
  recordCache.set(file, entry);
  return entry;
}

function usageWindow(label: string, value: unknown) {
  const available = typeof value === 'number' && value >= 0 && value <= 100;
  return { label, available, usedPercent: available ? value : 0, resetsAtIso: null };
}

// An unreadable Desktop profile must never fall back to listing chats from every account.
export function readClaudeScope(dirs = findClaudeDesktopDataDirs()): ClaudeScope | null {
  if (!dirs.length) return null;
  const scope: ClaudeScope = {
    key: 'unknown', chats: new Map(),
    quota: { updatedAt: null, fiveHour: usageWindow('5-hour window', null), sevenDay: usageWindow('Weekly', null),
      sourceNote: 'Claude Desktop account unavailable. Chats hidden until the profile can be verified.' }
  };
  try {
    const dir = dirs.map(folder => ({ folder, time: fs.statSync(path.join(folder, 'config.json'), { throwIfNoEntry: false })?.mtimeMs || 0 }))
      .sort((a,b) => b.time - a.time)[0].folder;
    const { lastKnownAccountUuid: account, lastActiveOrgUuid: org } = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    const valid = (s: unknown) => typeof s === 'string' && /^[a-z0-9_-]+$/i.test(s);
    if (!valid(account) || !valid(org)) return scope;
    const folder = path.join(dir, SESSIONS_FOLDER, account, org);
    scope.key = account + ':' + org;
    scope.quota.sourceNote = 'Claude Desktop · waiting for usage for the active organization.';
    if (fs.existsSync(folder)) for (const name of fs.readdirSync(folder)) {
      if (!/^local_.+\.json$/i.test(name)) continue;
      try {
        const entry = readChat(path.join(folder, name));
        if (!entry || entry.chat.archived) continue;
        for (const id of entry.ids) {
          const prev = scope.chats.get(id);
          if (!prev || prev.lastActivityAt < entry.chat.lastActivityAt) scope.chats.set(id, entry.chat);
        }
      } catch { /* A record being written can be retried on the next poll. */ }
    }
    const history = JSON.parse(fs.readFileSync(path.join(dir, 'plan-usage-history.json'), 'utf8'));
    for (const sample of history.samples || []) {
      if (sample?.org !== org || !Number.isFinite(sample.t) || sample.t <= (scope.quota.updatedAt || 0)) continue;
      const fiveHour = usageWindow('5-hour window', sample.u?.fh);
      const sevenDay = usageWindow('Weekly', sample.u?.sd);
      if (!fiveHour.available && !sevenDay.available) continue;
      scope.quota = { updatedAt: sample.t, fiveHour, sevenDay,
        sourceNote: 'Claude Desktop · active organization. Desktop history does not provide reset times.' };
    }
  } catch { /* On a missing or changing file keep only verified records. */ }
  return scope;
}

export function findClaudeDesktopChat(cliSessionId: string, dirs?: string[]): ClaudeDesktopChat | null {
  const best = readClaudeScope(dirs)?.chats.get(cliSessionId.trim().toLowerCase()) ?? null;
  return best;
}
