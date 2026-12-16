import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { checkTable, classify, readBaseline, recordChecks, type Versions } from './integrationHealth';
import { readClaudeScope } from './claudeDesktopSessions';
import type { HubConfig, VendorId } from '../shared/types';
import { DatabaseSync } from 'node:sqlite';
import { app } from 'electron';
import type { DiscoveredEnvironment } from '../shared/types';
import type { UserConfigOverrides } from './typesInternal';
import { defaultGlobalSkillsDir, findOmniToolRepoRoot, normalizeFsPath, stripExtendedWinPrefix } from './projectPaths';
import { linkGlobalSkills, summarizeGlobalSkillsStatus } from './globalSkills';

export { stripExtendedWinPrefix, normalizeFsPath, pathsMatchProject, pathsMatchAnyRoot } from './projectPaths';

/**
 * Suggested projects root = parent folder of the OmniTool repo.
 * Dev: app path is the repo root. Packaged: walk up from the exe / portable exe folder until a
 * package.json named "omnitool" is found (dist/win-unpacked lives inside the repo). Null = ask the user.
 */
export function resolveOmniToolRepoRoot(): string | null {
  const starts: Array<string | undefined> = app.isPackaged
    ? [process.env.PORTABLE_EXECUTABLE_DIR, path.dirname(process.execPath)]
    : [app.getAppPath(), process.cwd()];
  return findOmniToolRepoRoot(starts);
}

export function suggestProjectsRoot(): string | null {
  const repoRoot = resolveOmniToolRepoRoot();
  return repoRoot ? path.dirname(repoRoot) : null;
}

/** OmniTool-owned skills (<repo>/.claude/skills). Null when OmniTool is not running from its repo. */
export function resolveOmniToolSkillsDir(): string | null {
  const repoRoot = resolveOmniToolRepoRoot();
  if (!repoRoot) return null;
  const dir = path.join(repoRoot, '.claude', 'skills');
  return fs.existsSync(dir) ? dir : null;
}

/** <repo>/.claude/skills/workspace-wiki (wiki builder + config template), when present. */
export function resolveWorkspaceWikiSkillDir(): string | null {
  const skills = resolveOmniToolSkillsDir();
  for (const root of [skills, process.resourcesPath]) {
    if (!root) continue;
    const dir = path.join(root, 'workspace-wiki');
    if (fs.existsSync(path.join(dir, 'scripts', 'build_wiki.py'))) return dir;
  }
  return null;
}

/** First usable python on PATH (where.exe / which). Skips the Microsoft Store stub. */
// A Python that really runs: `--version` must answer "Python 3.x". This tells the Microsoft Store
// "App execution alias" stub (WindowsApps\python.exe, which only opens the Store) from a working
// Python, including one installed by the Store's Python install manager, whose alias does run.
function pythonRuns(exe: string): boolean {
  try {
    const out = execFileSync(exe, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000, windowsHide: true });
    return /Python 3\./.test(out);
  } catch (error) {
    // Some Pythons print the version on stderr.
    const err = error as { stderr?: string; stdout?: string };
    return /Python 3\./.test(`${err.stdout || ''}${err.stderr || ''}`) && !/Microsoft Store/i.test(`${err.stderr || ''}`);
  }
}

export function findPython(): string | null {
  const isWin = process.platform === 'win32';
  // `py` (the Python launcher / Store install manager) comes after python and python3.
  for (const name of isWin ? ['python', 'python3', 'py'] : ['python3', 'python']) {
    try {
      const out = execFileSync(isWin ? 'where.exe' : 'which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const hit = out
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean)
        .find((x) => fs.existsSync(x) && pythonRuns(x));
      if (hit) return hit;
    } catch {}
  }
  return null;
}

export function resolveClaudeHome(claudeDir?: string | null): string {
  return claudeDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

export function resolveGlobalSkillsDir(globalSkillsDir: string | null | undefined, projectsRoot: string | null | undefined): string {
  const explicit = (globalSkillsDir || '').trim();
  if (explicit) return explicit;
  return defaultGlobalSkillsDir(projectsRoot) || '';
}

export function findExecutable(name: string, override?: string | null, extraDirs: string[] = []): string | null {
  if (override && fs.existsSync(override)) {
    if (process.platform === 'win32' && !path.extname(override) && fs.existsSync(override + '.cmd')) return override + '.cmd';
    return override;
  }

  const isWin = process.platform === 'win32';
  const locator = isWin ? 'where.exe' : 'which';
  try {
    const out = execFileSync(locator, [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const hits = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const firstMatch = isWin ? hits.find(p => /\.(exe|cmd|bat)$/i.test(p)) : hits[0];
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

export function findGitHubCli(): string | null {
  const candidates = [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')];
  for (const root of candidates) {
    if (!root) continue;
    const exe = path.join(root, 'GitHub CLI', 'gh.exe');
    if (fs.existsSync(exe)) return exe;
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const exe = path.join(dir, 'gh.exe');
    if (fs.existsSync(exe)) return exe;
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

  const claudeHome = resolveClaudeHome(overrides.claudeDir);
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

  const projectsRootSuggested = suggestProjectsRoot();
  const globalDir = resolveGlobalSkillsDir(overrides.globalSkillsDir, overrides.projectsRoot || projectsRootSuggested);
  // Check-only pass (dryRun): reports per-skill link status without touching anything.
  const skillsCheck = summarizeGlobalSkillsStatus(
    linkGlobalSkills({
      globalDir,
      claudeSkillsDir: path.join(claudeHome, 'skills'),
      agentsSkillsDir: path.join(home, '.agents', 'skills'),
      omnitoolSkillsDir: resolveOmniToolSkillsDir(),
      dryRun: true
    })
  );

  return {
    platform: process.platform,
    hubConfigPath,
    projectsRootSuggested,
    globalSkillsSuggested: globalDir,
    globalSkillsLinked: {
      claudeLinked: skillsCheck.claudeLinked,
      agentsLinked: skillsCheck.agentsLinked,
      claudeTarget: globalDir || null,
      agentsTarget: globalDir || null,
      skillCount: skillsCheck.skillCount,
      issues: skillsCheck.issues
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
    candidateProjectPaths: collectCandidateProjects(claudeHome, stateDb, agyDataDir),
    python: findPython(),
    dataDirsFound: { claude: fs.existsSync(claudeHome), codex: fs.existsSync(codexHome), antigravity: fs.existsSync(agyDataDir) },
    claudeRemoteControl: readClaudeRemoteControl(claudeHome)
  };
}

/**
 * Claude's "remoteControlAtStartup" from <claude home>/settings.json, read only (shown in Setup
 * check). null = no settings file or no such key.
 */
function readClaudeRemoteControl(claudeHome: string): boolean | null {
  try {
    const file = path.join(claudeHome, 'settings.json');
    if (!fs.existsSync(file)) return null;
    const value = (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>).remoteControlAtStartup;
    return typeof value === 'boolean' ? value : null;
  } catch {
    return null;
  }
}

async function desktopVersions(antigravity: string | null): Promise<Versions> {
  if (process.platform !== 'win32') return {};
  const script = [
    "function Get-DesktopVersion($package, $processName, $file) {",
    "  if ($package) { $pkg = Get-AppxPackage -Name $package -ErrorAction SilentlyContinue | Select-Object -First 1; if ($pkg) { return [string]$pkg.Version } }",
    "  if (!$file) { $file = (Get-Process -Name $processName -ErrorAction SilentlyContinue | Select-Object -First 1).Path }",
    "  if ($file) { return (Get-Item -LiteralPath $file -ErrorAction SilentlyContinue).VersionInfo.ProductVersion }",
    "}",
    "@{ claude = Get-DesktopVersion 'Claude' 'Claude'; codex = Get-DesktopVersion 'OpenAI.Codex' 'ChatGPT'; antigravity = Get-DesktopVersion '' 'Antigravity' $env:OMNI_AGY_APP } | ConvertTo-Json -Compress"
  ].join('\n');
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, OMNI_AGY_APP: antigravity || '' }, windowsHide: true, timeout: 15000
    }, (error, stdout) => {
      try { resolve(error ? {} : JSON.parse(stdout)); } catch { resolve({}); }
    });
  });
}

export async function inspectIntegrations(config: HubConfig, confirm?: { vendor: VendorId; version: string }) {
  const agy = findAntigravityDesktopExe();
  const [versions, claude, codex] = await Promise.all([
    desktopVersions(agy), isProtocolRegistered('claude'), isProtocolRegistered('codex')
  ]);
  const dir = app.getPath('userData');
  const previous = readBaseline(dir);
  const detected = { claude, codex, antigravity: Boolean(agy) };
  const checks = (Object.keys(detected) as VendorId[]).filter(v => config.agents[v].enabled).map(v => {
    const issues: string[] = [];
    const desktop = config.agents[v].launchMode !== 'cli';
    const bin = config.agents[v].binaryPath;
    const broken = desktop ? !detected[v] : !bin || !fs.existsSync(bin);
    if (broken) issues.push(desktop ? 'Desktop launch handler missing' : 'CLI missing');
    if (!versions[v] && desktop) issues.push('Desktop version unavailable');
    const folder = config.agents[v].dataDir;
    if (v === 'claude') {
      const profile = readClaudeScope();
      if (desktop && (!profile || profile.key === 'unknown')) issues.push('Desktop account unavailable');
      if (profile && !profile.quota.updatedAt) issues.push('No Desktop usage sample');
    } else {
      const gemini = process.env.GEMINI_DIR || path.join(os.homedir(), '.gemini');
      const issue = v === 'codex'
        ? checkTable(findLatestVersionedSqlite(folder || process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'state'),
            'SELECT id, cwd, updated_at, rollout_path, title, model FROM threads LIMIT 1')
        : checkTable([folder, path.join(gemini, 'antigravity'), path.join(gemini, 'antigravity-cli')]
            .map(d => d && path.join(d, 'conversation_summaries.db')).find(file => file && fs.existsSync(file)) || null,
            'SELECT conversation_id, title, preview, workspace_uris, status, not_fully_idle, last_modified_time FROM conversation_summaries LIMIT 1');
      if (issue) issues.push(issue);
    }
    return classify(v, versions[v], previous, issues, broken);
  });
  const saved = recordChecks(dir, checks, confirm);
  return checks.map(c => classify(c.vendor, versions[c.vendor], saved, c.issues, c.state === 'Broken'));
}
