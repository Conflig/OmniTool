// Per-skill skills linking. Electron-free so it can be tested with plain Node on a temp folder.
//
// Two sources are linked, one junction per skill:
//   - OmniTool skills: <OmniTool repo>/.claude/skills/<skill> (source of truth stays in the repo)
//   - Global skills:   <projectsRoot>/Global skills/<skill>/SKILL.md
// into <claude config dir>/skills/<skill> and ~/.agents/skills/<skill>, so every project's chats see
// them. The skills folders themselves are never renamed, moved, backed up or replaced: Claude keeps
// its own `synced/` and `.trash/` there, and the user may keep private real folders.
import fs from 'node:fs';
import path from 'node:path';
import type { GlobalSkillLinkItem, GlobalSkillsReport, SkillSourceGroup } from '../shared/types';
import { normalizeFsPath, pathsMatchProject, stripExtendedWinPrefix } from './projectPaths';

export interface LinkGlobalSkillsOptions {
  /** Shared global skills folder ('' = none). */
  globalDir: string;
  /** OmniTool repo skills folder ('' / undefined = none). Linked first; wins over a same-named global skill. */
  omnitoolSkillsDir?: string | null;
  /** <claude config dir>/skills */
  claudeSkillsDir: string;
  /** ~/.agents/skills (Codex + Antigravity) */
  agentsSkillsDir: string;
  /** Re-point same-named links that point somewhere else. Only after the user confirms. */
  repoint?: boolean;
  /** Inspect only: report what would happen, change nothing. */
  dryRun?: boolean;
}

const ISSUE_STATUSES = new Set(['missing', 'stale', 'conflict', 'skipped-real-folder', 'blocked', 'duplicate', 'error']);

function samePath(a: string, b: string): boolean {
  return normalizeFsPath(a) === normalizeFsPath(b);
}

function realOr(p: string): string {
  try {
    return stripExtendedWinPrefix(fs.realpathSync.native(p));
  } catch {
    return p;
  }
}

/** Reads a junction/symlink target as an absolute path (works for dangling links too). */
function readLinkTarget(linkPath: string): string | null {
  try {
    const raw = stripExtendedWinPrefix(fs.readlinkSync(linkPath));
    return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(path.dirname(linkPath), raw);
  } catch {
    return null;
  }
}

function lstatOrNull(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function createDirLink(linkPath: string, targetPath: string): void {
  // Junctions need no admin rights or Developer Mode on Windows.
  fs.symlinkSync(targetPath, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

/** Removes a junction/symlink only. unlink refuses real directories, so data is never deleted. */
function removeDirLink(linkPath: string): void {
  const st = fs.lstatSync(linkPath);
  if (!st.isSymbolicLink()) throw new Error(`Refusing to remove ${linkPath}: not a link`);
  fs.unlinkSync(linkPath);
}

/** Skill folders (non-hidden folders holding a SKILL.md) in a source folder. */
export function listGlobalSkillNames(sourceDir: string): { skills: string[]; ignored: string[] } {
  const skills: string[] = [];
  const ignored: string[] = [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(sourceDir, { withFileTypes: true });
  } catch {
    return { skills, ignored };
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(sourceDir, e.name);
    if (!e.isDirectory() && !(e.isSymbolicLink() && isDirectory(full))) continue;
    if (fs.existsSync(path.join(full, 'SKILL.md'))) skills.push(e.name);
    else ignored.push(e.name);
  }
  skills.sort((a, b) => a.localeCompare(b));
  return { skills, ignored };
}

export function linkGlobalSkills(opts: LinkGlobalSkillsOptions): GlobalSkillsReport {
  const dryRun = Boolean(opts.dryRun);
  const rawGlobal = (opts.globalDir || '').trim();
  const rawOmni = (opts.omnitoolSkillsDir || '').trim();
  const globalDir = rawGlobal ? path.resolve(stripExtendedWinPrefix(rawGlobal)) : '';
  const omnitoolSkillsDir = rawOmni ? path.resolve(stripExtendedWinPrefix(rawOmni)) : '';
  const report: GlobalSkillsReport = {
    ok: true,
    dryRun,
    globalDir,
    omnitoolSkillsDir,
    skillNames: [],
    omnitoolSkillNames: [],
    items: [],
    conflicts: 0,
    issues: 0,
    details: []
  };

  // Sources in priority order: OmniTool's own skills first, then the shared global folder.
  const sources: Array<{ group: SkillSourceGroup; dir: string; real: string }> = [];
  if (omnitoolSkillsDir) {
    if (isDirectory(omnitoolSkillsDir)) sources.push({ group: 'omnitool', dir: omnitoolSkillsDir, real: realOr(omnitoolSkillsDir) });
    else report.details.push(`OmniTool skills folder not found: ${omnitoolSkillsDir}`);
  } else {
    report.details.push('OmniTool skills: not running from the OmniTool repo, so its skills are not linked.');
  }
  if (globalDir) {
    if (isDirectory(globalDir)) sources.push({ group: 'global', dir: globalDir, real: realOr(globalDir) });
    else {
      report.ok = false;
      report.details.push(`Global skills folder not found: ${globalDir}`);
    }
  } else {
    report.details.push('Global skills folder is not set (set the projects root or pick a folder).');
  }
  if (sources.length === 0) {
    report.ok = false;
    return report;
  }

  // Wanted links: name -> source. A name already taken by an earlier source is reported, not linked.
  const wanted: Array<{ group: SkillSourceGroup; skill: string; target: string }> = [];
  const duplicates: Array<{ group: SkillSourceGroup; skill: string; target: string; takenBy: SkillSourceGroup }> = [];
  for (const src of sources) {
    const { skills, ignored } = listGlobalSkillNames(src.dir);
    if (src.group === 'global') report.skillNames = skills;
    else report.omnitoolSkillNames = skills;
    if (ignored.length > 0) {
      report.details.push(`Ignored folders without SKILL.md (${src.group}): ${ignored.join(', ')}`);
    }
    for (const skill of skills) {
      const taken = wanted.find((w) => w.skill.toLowerCase() === skill.toLowerCase());
      const target = path.join(src.dir, skill);
      if (taken) duplicates.push({ group: src.group, skill, target, takenBy: taken.group });
      else wanted.push({ group: src.group, skill, target });
    }
  }

  const locations: Array<{ location: 'claude' | 'agents'; dir: string }> = [
    { location: 'claude', dir: path.resolve(opts.claudeSkillsDir) },
    { location: 'agents', dir: path.resolve(opts.agentsSkillsDir) }
  ];
  const push = (item: GlobalSkillLinkItem) => {
    report.items.push(item);
  };

  for (const { location, dir } of locations) {
    const dirStat = lstatOrNull(dir);
    if (dirStat && dirStat.isSymbolicLink()) {
      // Legacy whole-folder junction (older OmniTool versions linked the entire skills folder).
      // Writing through it would put links inside another folder, so stop and let the user decide.
      const t = readLinkTarget(dir);
      push({
        group: 'global',
        skill: '*',
        location,
        linkPath: dir,
        status: 'blocked',
        currentTarget: t,
        detail: `${dir} is itself a link (to ${t || '?'}). Replace it with a real folder by hand, then link again.`
      });
      continue;
    }
    if (dirStat && !dirStat.isDirectory()) {
      push({ group: 'global', skill: '*', location, linkPath: dir, status: 'error', detail: `${dir} exists but is not a folder.` });
      continue;
    }
    if (!dirStat && !dryRun) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch (err) {
        push({ group: 'global', skill: '*', location, linkPath: dir, status: 'error', detail: `Cannot create ${dir}: ${(err as Error).message}` });
        continue;
      }
    }

    // 1. One junction per skill
    for (const { group, skill, target } of wanted) {
      const linkPath = path.join(dir, skill);
      const st = lstatOrNull(linkPath);
      const base = { group, skill, location, linkPath };
      try {
        if (!st) {
          if (dryRun) {
            push({ ...base, status: 'missing', detail: 'Not linked yet' });
          } else {
            createDirLink(linkPath, target);
            push({ ...base, status: 'created', detail: `Linked -> ${target}` });
          }
          continue;
        }
        if (st.isSymbolicLink()) {
          const current = readLinkTarget(linkPath);
          const pointsHere =
            current !== null && (samePath(current, target) || samePath(realOr(current), realOr(target)));
          if (pointsHere) {
            push({ ...base, status: 'ok', currentTarget: current, detail: 'Already linked' });
            continue;
          }
          if (opts.repoint && !dryRun) {
            removeDirLink(linkPath);
            createDirLink(linkPath, target);
            push({ ...base, status: 'repointed', currentTarget: target, detail: `Re-pointed from ${current || '?'} -> ${target}` });
          } else {
            report.conflicts += 1;
            push({
              ...base,
              status: 'conflict',
              currentTarget: current,
              detail: `A link with this name points to ${current || '?'} (use "Repoint" to change it)`
            });
          }
          continue;
        }
        push({ ...base, status: 'skipped-real-folder', detail: 'A real folder with this name exists here; left untouched' });
      } catch (err) {
        push({ ...base, status: 'error', detail: (err as Error).message });
      }
    }

    for (const d of duplicates) {
      push({
        group: d.group,
        skill: d.skill,
        location,
        linkPath: path.join(dir, d.skill),
        status: 'duplicate',
        detail: `Same name as an ${d.takenBy === 'omnitool' ? 'OmniTool' : 'earlier'} skill; that one is linked instead. Rename one of them.`
      });
    }

    // 2. Remove dangling links that point INTO a source folder (skill deleted or renamed there)
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const e of entries) {
      const linkPath = path.join(dir, e.name);
      const st = lstatOrNull(linkPath);
      if (!st || !st.isSymbolicLink()) continue;
      const current = readLinkTarget(linkPath);
      if (!current) continue;
      const src = sources.find((s) => pathsMatchProject(current, s.dir) || pathsMatchProject(current, s.real));
      if (!src || fs.existsSync(current)) continue;
      const base = { group: src.group, skill: e.name, location, linkPath, currentTarget: current };
      if (dryRun) {
        push({ ...base, status: 'stale', detail: `Points to missing ${current}` });
      } else {
        try {
          removeDirLink(linkPath);
          push({ ...base, status: 'stale-removed', detail: `Removed dangling link to ${current}` });
        } catch (err) {
          push({ ...base, status: 'error', detail: (err as Error).message });
        }
      }
    }
  }

  report.issues = report.items.filter((i) => ISSUE_STATUSES.has(i.status)).length;
  if (report.items.some((i) => i.status === 'error' || i.status === 'blocked')) report.ok = false;
  const count = (st: string) => report.items.filter((i) => i.status === st).length;
  report.details.unshift(
    `${report.omnitoolSkillNames.length} OmniTool + ${report.skillNames.length} global skill(s); ` +
      `${count('created')} linked, ${count('repointed')} re-pointed, ${count('stale-removed')} dangling removed, ` +
      `${report.conflicts} conflict(s), ${count('skipped-real-folder')} real-folder clash(es)${dryRun ? ' (check only)' : ''}.`
  );
  return report;
}

/** Summary for the env status chip: is every skill linked on each side? */
export function summarizeGlobalSkillsStatus(report: GlobalSkillsReport): {
  claudeLinked: boolean;
  agentsLinked: boolean;
  skillCount: number;
  issues: number;
} {
  const total = report.skillNames.length + report.omnitoolSkillNames.length;
  const sideOk = (loc: 'claude' | 'agents') =>
    report.ok &&
    total > 0 &&
    report.items.filter((i) => i.location === loc).every((i) => i.status === 'ok');
  return {
    claudeLinked: sideOk('claude'),
    agentsLinked: sideOk('agents'),
    skillCount: total,
    issues: report.issues
  };
}
