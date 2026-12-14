// Builds the Getting started guide wiki (docs/guide -> resources/guide-wiki) with the
// workspace-wiki builder. Without Python it warns and keeps the guide already in
// resources/guide-wiki, so a build never fails just for this.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const args = ['.claude/skills/workspace-wiki/scripts/build_wiki.py', '--config', 'docs/guide/guide.wiki.config.json'];
// A Python that really runs: the Microsoft Store alias stub fails `--version`.
const candidates = process.platform === 'win32' ? [['python'], ['py', '-3'], ['python3']] : [['python3'], ['python']];
const python = candidates.find(([cmd, ...pre]) => {
  const r = spawnSync(cmd, [...pre, '--version'], { encoding: 'utf8', shell: false });
  return r.status === 0 && /Python 3\./.test(`${r.stdout}${r.stderr}`);
});
if (!python) {
  const kept = fs.existsSync('resources/guide-wiki/index.html');
  console.warn(`[build:guide] WARNING: Python 3 not found; ${kept ? 'keeping the guide already in resources/guide-wiki' : 'the app will have no Getting started guide'}.`);
  process.exit(0);
}
const [cmd, ...pre] = python;
const r = spawnSync(cmd, [...pre, ...args], { stdio: 'inherit' });
if (r.status !== 0) {
  console.warn(`[build:guide] WARNING: the guide build failed (exit ${r.status}); keeping resources/guide-wiki as it is.`);
}
process.exit(0);
