import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { app } from 'electron';
import type { DiscoveredEnvironment } from '../shared/types';
import type { UserConfigOverrides } from './typesInternal';

export function stripExtendedWinPrefix(p: string): string {
  let cleaned = (p || '').trim();
  if (cleaned.startsWith('\\\\?\\UNC\\')) {
    cleaned = '\\\\' + cleaned.slice(8);
  } else if (cleaned.startsWith('\\\\?\\')) {
    cleaned = cleaned.slice(4);
  }
  return cleaned;
}

export function normalizeFsPath(p: string): string {
  const resolved = path.resolve(stripExtendedWinPrefix(p));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function pathsMatchProject(candidateCwd: string | null | undefined, projectRoot: string | null | undefined): boolean {
  if (!candidateCwd || !projectRoot) return false;
  const normCandidate = normalizeFsPath(candidateCwd);
  const normRoot = normalizeFsPath(projectRoot);
  return normCandidate === normRoot || normCandidate.startsWith(normRoot + path.sep);
}

export function findExecutable(name: string, override?: string | null, extraDirs: string[] = []): string | null {
  if (override && fs.existsSync(override)) return override;

  const isWin = process.platform === 'win32';
  const locator = isWin ? 'where.exe' : 'which';
  try {
    const out = execFileSync(locator, [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const firstMatch = out.split(/\r?\n/).map(s => s.trim()).find(Boolean);
    if (firstMatch && fs.existsSync(firstMatch)) return firstMatch;
  } catch {
    // Fall through to standard user install locations
  }

  const exts = isWin ? ['.exe', '.cmd', '.ps1', ''] : [''];
  for (const dir of extraDirs) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export function findLatestVersionedSqlite(dir: string, prefix: string): string | null {
  if (!dir || !fs.existsSync(dir)) return null;
  const regex = new RegExp(`^${prefix}_(\\d+)\\.sqlite$`);
  try {
    const matches = fs.readdirSync(dir)
      .map(file => ({ file, match: file.match(regex) }))
      .filter((x): x is { file: string; match: RegExpMatchArray } => Boolean(x.match))
      .sort((a, b) => Number(b.match[1]) - Number(a.match[1]));
    return matches.length > 0 ? path.join(dir, matches[0].file) : null;
  } catch {
    return null;
  }
}

async function isProtocolRegistered(scheme: string): Promise<boolean> {
  try {
    const info = await app.getApplicationInfoForProtocol(`${scheme}://`);
    if (info && (info.name || info.path)) return true;
  } catch {
    // Electron often returns empty/throws for Windows MSIX/Store URL protocol handlers
  }

  if (process.platform === 'win32') {
    for (const key of [`HKCU\\Software\\Classes\\${scheme}`, `HKCR\\${scheme}`]) {
      try {
        const out = execFileSync('reg.exe', ['query', key], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        });
        if (/URL Protocol/i.test(out)) return true;
      } catch {}
    }
  }
  return false;
}

export function findAntigravityDesktopExe(): string | null {
  if (process.platform !== 'win32') return null;

  // 1. Check registered antigravity:// protocol command
  for (const key of [
    'HKCU\\Software\\Classes\\antigravity\\shell\\open\\command',
    'HKCR\\antigravity\\shell\\open\\command'
  ]) {
    try {
      const out = execFileSync('reg.exe', ['query', key, '/ve'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      });
      const match = out.match(/"([^"]+Antigravity\.exe)"/i);
      if (match && fs.existsSync(match[1])) return match[1];
    } catch {}
  }

  // 2. Standard per-user install location
  const localAppData = process.env.LOCALAPPDATA || '';
  const standardPath = path.join(localAppData, 'Programs', 'antigravity', 'Antigravity.exe');
  if (localAppData && fs.existsSync(standardPath)) return standardPath;
  return null;
}

function getLinkTarget(targetPath: string): string | null {
  try {
    const stat = fs.lstatSync(targetPath);
    if (!stat.isSymbolicLink()) return null;
    return fs.realpathSync(targetPath);
  } catch {
    return null;
  }
}

function collectCandidateProjects(claudeHome: string, codexStateDb: string | null, agyDataDir: string): string[] {
  const seen = new Map<string, string>();
  const addPath = (raw: unknown) => {
    if (typeof raw !== 'string' || !raw.trim()) return;
    let cleaned = stripExtendedWinPrefix(raw);
    if (cleaned.startsWith('file:///')) {
      try {
        cleaned = decodeURIComponent(cleaned.replace(/^file:\/\/\//, ''));
        if (process.platform !== 'win32' && !cleaned.startsWith('/')) cleaned = '/' + cleaned;
      } catch {}
    }
    cleaned = stripExtendedWinPrefix(cleaned);
    try {
      if (fs.existsSync(cleaned) && fs.statSync(cleaned).isDirectory()) {
        const key = normalizeFsPath(cleaned);
        if (!seen.has(key)) seen.set(key, path.resolve(cleaned));
      }
    } catch {}
  };

  // 1. Claude live/recent session files
  const claudeSessionsDir = path.join(claudeHome, 'sessions');
  if (fs.existsSync(claudeSessionsDir)) {
    try {
      for (const f of fs.readdirSync(claudeSessionsDir).slice(0, 30)) {
        if (!f.endsWith('.json')) continue;
        const parsed = JSON.parse(fs.readFileSync(path.join(claudeSessionsDir, f), 'utf8'));
        addPath(parsed?.cwd);
      }
    } catch {}
  }

  // 2. Codex state_*.sqlite projects & threads
  if (codexStateDb && fs.existsSync(codexStateDb)) {
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(codexStateDb, { readOnly: true });
      try {
        const rows = db.prepare('SELECT DISTINCT cwd FROM threads WHERE cwd IS NOT NULL ORDER BY updated_at DESC LIMIT 20').all() as Array<{ cwd?: string }>;
        for (const r of rows) addPath(r.cwd);
      } catch {}
    } catch {} finally {
      try { db?.close(); } catch {}
    }
  }

  // 3. Antigravity last_conversations.json
  const agyLast = path.join(agyDataDir, 'cache', 'last_conversations.json');
  if (fs.existsSync(agyLast)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(agyLast, 'utf8'));
      for (const workspaceKey of Object.keys(parsed || {})) {
        addPath(workspaceKey);
      }
    } catch {}
  }

  return Array.from(seen.values()).slice(0, 15);
}

export async function discoverEnvironment(
  hubConfigPath: string,
  overrides: UserConfigOverrides = {}
): Promise<DiscoveredEnvironment> {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || '';
  const roamingAppData = process.env.APPDATA || '';

  const claudeHome = overrides.claudeDir || process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codexHome = overrides.codexDir || process.env.CODEX_HOME || path.join(home, '.codex');
  const geminiBase = process.env.GEMINI_DIR || path.join(home, '.gemini');
  const agyDataDir = overrides.agyDir || path.join(geminiBase, 'antigravity-cli');

  const claudeBinary = findExecutable('claude', overrides.claudeBin, [
    path.join(home, '.local', 'bin'),
    path.join(roamingAppData, 'npm')
  ]);
  const codexBinary = findExecutable('codex', overrides.codexBin, [
    path.join(roamingAppData, 'npm'),
    path.join(home, '.local', 'bin')
  ]);
  const agyBinary = findExecutable('agy', overrides.agyBin, [
    path.join(localAppData, 'agy', 'bin'),
    path.join(home, '.local', 'bin')
  ]);

  const [claudeProto, codexProto, agyProto] = await Promise.all([
    isProtocolRegistered('claude'),
    isProtocolRegistered('codex'),
    isProtocolRegistered('antigravity')
  ]);

  const stateDb = findLatestVersionedSqlite(codexHome, 'state');
  const historyDb = findLatestVersionedSqlite(codexHome, 'thread_history');

  return {
    platform: process.platform,
    hubConfigPath,
    globalSkillsSuggested: path.join(home, 'ai-global', 'skills'),
    globalSkillsLinked: {
      claudeLinked: Boolean(getLinkTarget(path.join(claudeHome, 'skills'))),
      agentsLinked: Boolean(getLinkTarget(path.join(home, '.agents', 'skills'))),
      claudeTarget: getLinkTarget(path.join(claudeHome, 'skills')),
      agentsTarget: getLinkTarget(path.join(home, '.agents', 'skills'))
    },
    claude: {
      binary: claudeBinary,
      protocolRegistered: claudeProto,
      dataDir: claudeHome,
      planLimitsExists: fs.existsSync(path.join(claudeHome, 'state', 'plan-limits.json'))
    },
    codex: {
      binary: codexBinary,
      protocolRegistered: codexProto,
      dataDir: codexHome,
      stateDb,
      historyDb
    },
    antigravity: {
      binary: agyBinary,
      protocolRegistered: agyProto,
      dataDir: agyDataDir,
      summariesDbExists: fs.existsSync(path.join(agyDataDir, 'conversation_summaries.db'))
    },
    candidateProjectPaths: collectCandidateProjects(claudeHome, stateDb, agyDataDir)
  };
}
