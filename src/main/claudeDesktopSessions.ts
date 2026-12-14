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
      if (fs.statSync(path.join(dir, SESSIONS_FOLDER)).isDirectory()) out.push(dir);
    } catch {}
  }
  return out;
}

function listChatRecordFiles(dataDir: string): string[] {
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 3) walk(full, depth + 1);
      } else if (/^local_.+\.json$/i.test(e.name)) {
        files.push(full);
      }
    }
  };
  walk(path.join(dataDir, SESSIONS_FOLDER), 0);
  return files;
}

/**
 * Find the Claude Desktop chat that belongs to a Claude Code transcript id.
 * Returns null when Claude Desktop has no such chat (for example a chat started in a terminal).
 * When several records match, an open (not archived) one wins, then the most recently active.
 */
export function findClaudeDesktopChat(cliSessionId: string, dataDirs?: string[]): ClaudeDesktopChat | null {
  const wanted = (cliSessionId || '').trim().toLowerCase();
  if (!/^[0-9a-f-]{8,}$/.test(wanted)) return null;

  let best: ClaudeDesktopChat | null = null;
  for (const dataDir of dataDirs ?? findClaudeDesktopDataDirs()) {
    for (const file of listChatRecordFiles(dataDir)) {
      let text: string;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      // Cheap pre-check: most records are for other chats.
      if (!text.toLowerCase().includes(wanted)) continue;
      let rec: any;
      try {
        rec = JSON.parse(text);
      } catch {
        continue; // Claude Desktop may be in the middle of writing it
      }
      const ids = [rec?.cliSessionId, rec?.lastAssistantCliSessionId]
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.toLowerCase());
      if (!ids.includes(wanted)) continue;
      if (typeof rec.sessionId !== 'string' || !/^local_[0-9a-z-]+$/i.test(rec.sessionId)) continue;

      const chat: ClaudeDesktopChat = {
        desktopId: rec.sessionId,
        title: typeof rec.title === 'string' ? rec.title : '',
        archived: rec.isArchived === true,
        lastActivityAt: Number(rec.lastActivityAt) || 0
      };
      if (
        !best ||
        (best.archived && !chat.archived) ||
        (best.archived === chat.archived && chat.lastActivityAt > best.lastActivityAt)
      ) {
        best = chat;
      }
    }
  }
  return best;
}
