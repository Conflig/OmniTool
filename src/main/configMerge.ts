// Electron-free merge of the config on disk into the config OmniTool is about to save.
// OmniTool keeps its settings in memory and writes the whole file on every save. Without this
// merge, a project added to config.local.json from outside while OmniTool runs (by another
// tool, an agent, or by hand) was wiped by the next save. Keep this module free of `electron`
// imports so it can be compiled and tested with plain Node.
import type { HubConfig, ProjectItem } from '../shared/types';

const key = (p: ProjectItem) => (p.rootPath || '').trim().replace(/[\\/]+$/, '').toLowerCase();

export interface ProjectMergeState {
  /** Project ids OmniTool had in memory at its last load or save. */
  known: Set<string>;
  /** Ids the user removed in this run: never brought back from disk. */
  removed: Set<string>;
}

export function newProjectMergeState(config: HubConfig | null): ProjectMergeState {
  return { known: new Set((config?.projects || []).map((p) => p.id)), removed: new Set() };
}

/**
 * Adds to `next.projects` every project that is on disk, is not in `next` (by id or folder)
 * and was not removed in the app.
 * Returns the projects that were kept from disk. Mutates `next` and `state`.
 */
export function mergeProjectsFromDisk(next: HubConfig, disk: HubConfig | null, state: ProjectMergeState): ProjectItem[] {
  next.projects = next.projects.filter(p => !state.removed.has(p.id));
  if (next.activeProjectId && state.removed.has(next.activeProjectId)) next.activeProjectId = next.projects[0]?.id ?? null;
  const ids = new Set(next.projects.map((p) => p.id));
  // Only an explicit remove action creates a tombstone. A renderer snapshot can be stale.
  const kept: ProjectItem[] = [];
  const folders = new Set(next.projects.map(key));
  for (const p of Array.isArray(disk?.projects) ? disk!.projects : []) {
    if (!p || typeof p.id !== 'string' || typeof p.rootPath !== 'string') continue;
    if (ids.has(p.id) || state.removed.has(p.id) || folders.has(key(p))) continue;
    next.projects.push(p);
    ids.add(p.id);
    folders.add(key(p));
    kept.push(p);
  }
  state.known = new Set(next.projects.map((p) => p.id));
  return kept;
}
