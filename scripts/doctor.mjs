import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

console.log('=== OmniTool Environment Doctor ===');
console.log('OS:      ', process.platform, process.arch);
console.log('Node.js: ', process.version);

const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
  console.warn('[WARN] Node 22.5+ or Node 24+ is recommended for built-in node:sqlite.');
} else {
  console.log('[OK]   Built-in node:sqlite supported by Node runtime.');
}

function findBin(name, extraDirs) {
  const isWin = process.platform === 'win32';
  try {
    const out = execFileSync(isWin ? 'where.exe' : 'which', [name], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const first = out.split(/\r?\n/).map(s => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  } catch {}
  const exts = isWin ? ['.exe', '.cmd', '.ps1', ''] : [''];
  for (const dir of extraDirs) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

const home = os.homedir();
const localApp = process.env.LOCALAPPDATA || '';
const roamApp = process.env.APPDATA || '';

const claudeBin = findBin('claude', [path.join(home, '.local', 'bin'), path.join(roamApp, 'npm')]);
const codexBin = findBin('codex', [path.join(roamApp, 'npm'), path.join(home, '.local', 'bin')]);
const agyBin = findBin('agy', [path.join(localApp, 'agy', 'bin'), path.join(home, '.local', 'bin')]);

console.log('Claude CLI:      ', claudeBin || 'Not found on PATH / default user dirs');
console.log('Codex CLI:       ', codexBin || 'Not found on PATH / default user dirs');
console.log('Antigravity CLI: ', agyBin || 'Not found on PATH / default user dirs');

// Config: repo-local .hub/config.local.json first, then %APPDATA%/OmniTool/config.local.json
const candidates = [
  path.join(process.cwd(), '.hub', 'config.local.json'),
  roamApp ? path.join(roamApp, 'OmniTool', 'config.local.json') : ''
].filter(Boolean);
const localCfg = candidates.find((p) => fs.existsSync(p));

const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const skillNames = (dir) => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.') && fs.existsSync(path.join(dir, d.name, 'SKILL.md')))
      .map((d) => d.name);
  } catch { return []; }
};

if (!localCfg) {
  console.log('[INFO] No config.local.json yet. Run SETUP.md with an agent or start `npm run dev` to use the GUI wizard.');
} else {
  try {
    const cfg = JSON.parse(fs.readFileSync(localCfg, 'utf8'));
    const projects = cfg.projects || [];
    console.log(`[OK]   ${localCfg} valid (${projects.length} project(s))`);

    const repoRoot = process.cwd();
    const projectsRoot = (cfg.projectsRoot || '').trim();
    const suggested = path.dirname(repoRoot);
    if (projectsRoot) {
      console.log(`${fs.existsSync(projectsRoot) ? '[OK]  ' : '[WARN]'} projectsRoot: ${projectsRoot}`);
    } else {
      console.log(`[INFO] projectsRoot not set (suggestion: ${suggested})`);
    }

    const globalDir = (cfg.globalSkillsDir || '').trim() || path.join(projectsRoot || suggested, 'Global skills');
    const claudeSkills = path.join(cfg.agents?.claude?.dataDir || process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'skills');
    const agentsSkills = path.join(home, '.agents', 'skills');
    const sources = [
      ['OmniTool skills', path.join(repoRoot, '.claude', 'skills')],
      ['Global skills', globalDir]
    ];
    for (const [label, dir] of sources) {
      const names = skillNames(dir);
      if (!fs.existsSync(dir)) { console.log(`[WARN] ${label} folder missing: ${dir}`); continue; }
      const notLinked = names.filter((n) => !isLink(path.join(claudeSkills, n)) || !isLink(path.join(agentsSkills, n)));
      console.log(`${notLinked.length ? '[WARN]' : '[OK]  '} ${label}: ${names.length} skill(s) in ${dir}` +
        (notLinked.length ? ` — not linked in both skills folders: ${notLinked.join(', ')} (Setup & Paths -> Save & Link Skills)` : ''));
    }
    for (const d of [claudeSkills, agentsSkills]) {
      if (isLink(d)) console.log(`[WARN] ${d} is itself a link (old whole-folder link). Per-skill linking skips it.`);
    }

    for (const p of projects) {
      const issues = [];
      if (!fs.existsSync(p.rootPath)) issues.push('project folder missing');
      if (p.workDir && !fs.existsSync(p.workDir)) issues.push(`work folder missing (${p.workDir})`);
      for (const lf of p.linkedFolders || []) if (!fs.existsSync(lf.path)) issues.push(`linked folder "${lf.label}" missing`);
      const wiki = fs.existsSync(path.join(p.rootPath, 'wiki', 'index.html')) ? ' + wiki' : '';
      console.log(`${issues.length ? '[WARN]' : '[OK]  '} ${p.name}: ${p.rootPath}${p.workDir ? ` (work: ${p.workDir})` : ''}${wiki}${issues.length ? ' — ' + issues.join('; ') : ''}`);
    }
  } catch (err) {
    console.error(`[ERR]  ${localCfg} failed JSON parse:`, err.message);
    process.exitCode = 1;
  }
}
