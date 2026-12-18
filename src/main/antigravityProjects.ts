// Electron-free, strictly read-only helpers for Antigravity 2.x project metadata
// (`~/.gemini/config/projects/*.json` and `conversation_summaries.db`).
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ProjectItem } from '../shared/types';
import {
  fileUriToFsPath,
  getProjectWorkDir,
  normalizeFsPath,
  pathsMatchProject,
  stripExtendedWinPrefix
} from './projectPaths';

export interface AntigravityLookupOptions {
  geminiDir?: string | null;
  agyDataDir?: string | null;
  includeDefaults?: boolean;
}

export interface AntigravityRegisteredProject {
  registered: boolean;
  projectId?: string;
  projectName?: string;
  hasValidThreeSlashUri?: boolean;
}

function resolveGeminiRoot(opts?: AntigravityLookupOptions): string {
  return (opts?.geminiDir || process.env.GEMINI_DIR || path.join(os.homedir(), '.gemini')).trim();
}

function resolveSummaryDirs(opts?: AntigravityLookupOptions): string[] {
  const includeDefaults = opts?.includeDefaults !== false;
  const geminiRoot = resolveGeminiRoot(opts);
  return Array.from(
    new Set(
      [
        opts?.agyDataDir,
        ...(includeDefaults
          ? [path.join(geminiRoot, 'antigravity'), path.join(geminiRoot, 'antigravity-cli')]
          : [])
      ].filter((d): d is string => Boolean(d && fs.existsSync(d)))
    )
  );
}

/**
 * Checks whether `projectPath` is already registered in Antigravity Desktop (`config/projects/*.json`)
 * or in `conversation_summaries.db` (handling valid `file:///...`, malformed `file://E:/...`, and `\\E:\...` paths).
 */
export function findRegisteredAntigravityProject(
  projectPath: string,
  opts?: AntigravityLookupOptions
): AntigravityRegisteredProject {
  const cleanTarget = fileUriToFsPath(projectPath);
  if (!cleanTarget) return { registered: false };
  const normTarget = normalizeFsPath(cleanTarget);

  // 1. Check ~/.gemini/config/projects/*.json (Antigravity Desktop 2.x project registry)
  const geminiRoot = resolveGeminiRoot(opts);
  const projectsDir = path.join(geminiRoot, 'config', 'projects');
  if ((opts?.includeDefaults !== false || opts?.geminiDir) && fs.existsSync(projectsDir)) {
    let best: AntigravityRegisteredProject | null = null;
    try {
      for (const entry of fs.readdirSync(projectsDir)) {
        if (!entry.endsWith('.json')) continue;
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(projectsDir, entry), 'utf8')) as {
            id?: unknown;
            name?: unknown;
            projectResources?: { resources?: Array<{ folderUri?: unknown; gitFolder?: { folderUri?: unknown } }> };
          };
          const resources = parsed?.projectResources?.resources;
          if (!Array.isArray(resources)) continue;
          for (const res of resources) {
            const rawUri = String(res?.gitFolder?.folderUri || res?.folderUri || '').trim();
            if (!rawUri) continue;
            const fsUriPath = fileUriToFsPath(rawUri);
            if (!fsUriPath) continue;
            const exact = normalizeFsPath(fsUriPath) === normTarget;
            if (!exact && !pathsMatchProject(cleanTarget, fsUriPath)) continue;
            const validThreeSlash = /^file:\/\/\//i.test(rawUri);
            const candidate: AntigravityRegisteredProject = {
              registered: true,
              projectId: typeof parsed.id === 'string' ? parsed.id : undefined,
              projectName: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : undefined,
              hasValidThreeSlashUri: validThreeSlash
            };
            // Prefer exact folder match with a valid three-slash file:/// URI over malformed file://E:/ duplicates
            if (exact && validThreeSlash) return candidate;
            if (!best || (validThreeSlash && !best.hasValidThreeSlashUri)) {
              best = candidate;
            }
          }
        } catch {}
      }
    } catch {}
    if (best) return best;
  }

  // 2. Fallback: check conversation_summaries.db workspace_uris
  for (const dir of resolveSummaryDirs(opts)) {
    const dbPath = path.join(dir, 'conversation_summaries.db');
    if (!fs.existsSync(dbPath)) continue;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare('SELECT workspace_uris FROM conversation_summaries ORDER BY last_modified_time DESC')
        .all() as Array<{ workspace_uris?: string }>;
      for (const r of rows) {
        if (!r.workspace_uris) continue;
        let uris: string[] = [];
        try {
          const parsed = JSON.parse(r.workspace_uris);
          uris = Array.isArray(parsed) ? parsed : [r.workspace_uris];
        } catch {
          uris = [r.workspace_uris];
        }
        for (const raw of uris) {
          const cleaned = fileUriToFsPath(String(raw || '').trim());
          if (cleaned && pathsMatchProject(cleaned, cleanTarget)) {
            return { registered: true };
          }
        }
      }
    } catch {} finally {
      try {
        db?.close();
      } catch {}
    }
  }

  return { registered: false };
}

/**
 * Resolves the exact project display label Antigravity Desktop shows in its `Select project` menu.
 */
export function resolveAntigravityProjectDisplayName(
  project: Pick<ProjectItem, 'name' | 'rootPath' | 'workDir'> | null | undefined,
  projectPath: string,
  opts?: AntigravityLookupOptions
): string {
  const cleanPath = stripExtendedWinPrefix(projectPath || (project ? getProjectWorkDir(project) : ''));
  const reg = findRegisteredAntigravityProject(cleanPath, opts);
  if (reg.projectName && reg.projectName.toLowerCase() !== 'cli project') {
    return reg.projectName;
  }
  const folderBase = path.basename(cleanPath.replace(/[\\/]+$/, ''));
  if (!project) return folderBase;
  const usesSeparateWorkDir = normalizeFsPath(getProjectWorkDir(project)) !== normalizeFsPath(project.rootPath);
  return usesSeparateWorkDir ? folderBase || project.name : project.name || folderBase;
}

/**
 * Read-only lookup of an Antigravity conversation's sidebar/search title (or preview snippet) by ID.
 */
export function lookupAntigravityConversationTitle(
  sessionId: string,
  opts?: AntigravityLookupOptions
): string | null {
  const cleanId = (sessionId || '').trim();
  if (!cleanId) return null;
  let fallbackPreview = '';
  for (const dir of resolveSummaryDirs(opts)) {
    const dbPath = path.join(dir, 'conversation_summaries.db');
    if (!fs.existsSync(dbPath)) continue;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const row = db
        .prepare('SELECT title, preview FROM conversation_summaries WHERE conversation_id = ? LIMIT 1')
        .get(cleanId) as { title?: string; preview?: string } | undefined;
      if (row) {
        const t = String(row.title || '').trim();
        if (t) return t;
        const p = String(row.preview || '').trim().replace(/\s+/g, ' ').slice(0, 64);
        if (p && !fallbackPreview) fallbackPreview = p;
      }
    } catch {} finally {
      try {
        db?.close();
      } catch {}
    }
  }
  return fallbackPreview || null;
}
