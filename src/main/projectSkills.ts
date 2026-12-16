import fs from 'node:fs';
import path from 'node:path';
import type { ProjectSkillsStatus } from '../shared/types';
import { listGlobalSkillNames } from './globalSkills';
import { normalizeFsPath } from './projectPaths';

function entry(file: string) {
  return fs.lstatSync(file, { throwIfNoEntry: false });
}

function compare(root: string, apply: boolean): ProjectSkillsStatus {
  const dirs = ['.claude', '.agents'].map(name => path.join(root, name, 'skills'));
  const [hasClaudeSkills, hasAgentsSkills] = dirs.map(dir => !!entry(dir));
  const names = new Set<string>();
  const issues: string[] = [];
  let missing = 0;
  try {
    const same = (left: string, right: string) =>
      normalizeFsPath(fs.realpathSync.native(left)) === normalizeFsPath(fs.realpathSync.native(right));
    const shared = hasClaudeSkills && hasAgentsSkills && same(dirs[0], dirs[1]);
    if (!shared && dirs.some(dir => entry(dir)?.isSymbolicLink() || entry(path.dirname(dir))?.isSymbolicLink())) {
      issues.push('Existing folder link left unchanged');
    } else {
      for (const dir of dirs) for (const name of listGlobalSkillNames(dir).skills) names.add(name);
      for (const name of names) {
        const [left, right] = dirs.map(dir => path.join(dir, name));
        if (entry(left) && entry(right)) {
          if (!same(left, right)) issues.push(name + ' exists separately on both sides');
          continue;
        }
        const [target, link] = entry(left) ? [left, right] : [right, left];
        if (!apply) { missing++; continue; }
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.symlinkSync(fs.realpathSync.native(target), link, process.platform === 'win32' ? 'junction' : 'dir');
      }
    }
  } catch (e) { issues.push((e as Error).message); }
  const synced = missing === 0 && !issues.length;
  const summary = [missing ? missing + ' missing links' : '', ...issues].filter(Boolean).join(' · ') ||
    (names.size ? names.size + ' project skills synced' : 'No project skills');
  return { hasClaudeSkills, hasAgentsSkills, synced, needsSync: !synced, skillCount: names.size, summary };
}

export const inspectProjectSkills = (root: string) => compare(root, false);
export function syncProjectSkills(root: string) {
  const result = compare(root, true);
  return { ok: result.synced, message: result.summary, status: inspectProjectSkills(root) };
}
