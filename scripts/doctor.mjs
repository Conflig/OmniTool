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

const localCfg = path.join(process.cwd(), '.hub', 'config.local.json');
if (fs.existsSync(localCfg)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(localCfg, 'utf8'));
    console.log(`[OK]   .hub/config.local.json valid (${(parsed.projects || []).length} project(s) configured)`);
  } catch (err) {
    console.error('[ERR]  .hub/config.local.json failed JSON parse:', err.message);
    process.exitCode = 1;
  }
} else {
  console.log('[INFO] .hub/config.local.json not created yet. Run SETUP.md with an agent or start `npm run dev` to use the GUI wizard.');
}
