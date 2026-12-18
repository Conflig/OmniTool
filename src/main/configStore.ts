import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { inspectProjectSkills } from './projectSkills';
export { syncProjectSkills } from './projectSkills';
import { app } from 'electron';
import type { GlobalSkillsReport, HubConfig, ProjectDocsPayload, ProjectItem, ProjectSkillsStatus, VendorId } from '../shared/types';
import {
  discoverEnvironment,
  resolveClaudeHome,
  resolveGlobalSkillsDir,
  resolveOmniToolSkillsDir,
  resolveWorkspaceWikiSkillDir,
  suggestProjectsRoot
} from './resolveEnvironment';
import { getProjectWorkDir, normalizeFsPath, pathToOmniFileUrl } from './projectPaths';
import { linkGlobalSkills } from './globalSkills';
import { mergeProjectsFromDisk, newProjectMergeState, type ProjectMergeState } from './configMerge';
import { listNotes, NOTES_DIR_PARTS } from './usageNotes';

// What the app knew at its last load or save, so a save keeps projects added to the file from
// outside and still lets a project removed in the app stay removed (configMerge.ts).
let projectMergeState: ProjectMergeState | null = null;

function getTemplatesRoot(): string {
  const packaged = path.join(process.resourcesPath || '', 'templates');
  if (fs.existsSync(packaged)) return packaged;
  return path.join(app.getAppPath(), 'templates');
}

export function resolveConfigFilePath(): { configPath: string; isFirstRun: boolean } {
  // 1. Side-by-side portable mode next to Portable EXE
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir) {
    const sideBySide = path.join(portableDir, '.hub', 'config.local.json');
    if (fs.existsSync(sideBySide)) {
      return { configPath: sideBySide, isFirstRun: false };
    }
  }

  // 2. Repo-local .hub/config.local.json (created by SETUP.md or dev mode)
  const repoLocal = path.join(process.cwd(), '.hub', 'config.local.json');
  if (fs.existsSync(repoLocal)) {
    return { configPath: repoLocal, isFirstRun: false };
  }

  // 3. Persistent OS userData (%APPDATA%/OmniTool/config.local.json)
  const userDataCfg = path.join(app.getPath('userData'), 'config.local.json');
  return { configPath: userDataCfg, isFirstRun: !fs.existsSync(userDataCfg) };
}

/**
 * Fills fields added after a config was written (projectsRoot, workDir, linkedFolders ...).
 * In memory only: the file is rewritten the next time the user saves something.
 */
export function normalizeHubConfig(cfg: HubConfig): HubConfig {
  const projects = Array.isArray(cfg.projects) ? cfg.projects : [];
  return {
    ...cfg,
    schemaVersion: 1,
    projectsRoot: typeof cfg.projectsRoot === 'string' ? cfg.projectsRoot : '',
    globalSkillsDir: typeof cfg.globalSkillsDir === 'string' ? cfg.globalSkillsDir : '',
    antigravityTurboPermissions: Boolean(cfg.antigravityTurboPermissions),
    projects: projects
      .filter((p) => p && typeof p.rootPath === 'string')
      .map((p) => ({
        ...p,
        docsDir: p.docsDir || 'docs',
        workDir: typeof p.workDir === 'string' && p.workDir.trim() ? p.workDir.trim() : undefined,
        linkedFolders: Array.isArray(p.linkedFolders)
          ? p.linkedFolders
              .filter((lf) => lf && typeof lf.path === 'string' && lf.path.trim())
              .map((lf) => ({ label: String(lf.label || '').trim() || path.basename(lf.path.trim()), path: lf.path.trim() }))
          : []
      })),
    activeProjectId: projects.some(p => p?.id === cfg.activeProjectId) ? cfg.activeProjectId : projects[0]?.id ?? null
  };
}

export async function loadOrCreateDefaultConfig(): Promise<{ config: HubConfig; isFirstRun: boolean; configPath: string }> {
  const { configPath, isFirstRun } = resolveConfigFilePath();

  if (!isFirstRun && fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as HubConfig;
      projectMergeState = newProjectMergeState(parsed);
      // Auto-heal stale protocolRegistered/launchMode (e.g. MSIX protocols previously missed)
      const liveEnv = await discoverEnvironment(configPath, {
        claudeBin: parsed.agents?.claude?.binaryPath,
        codexBin: parsed.agents?.codex?.binaryPath,
        agyBin: parsed.agents?.antigravity?.binaryPath,
        claudeDir: parsed.agents?.claude?.dataDir,
        codexDir: parsed.agents?.codex?.dataDir,
        agyDir: parsed.agents?.antigravity?.dataDir,
        projectsRoot: parsed.projectsRoot,
        globalSkillsDir: parsed.globalSkillsDir
      });
      let healed = false;
      for (const vendor of ['claude', 'codex', 'antigravity'] as const) {
        const entry = parsed.agents?.[vendor];
        const liveProto = liveEnv[vendor].protocolRegistered;
        if (entry && liveProto && !entry.protocolRegistered) {
          entry.protocolRegistered = true;
          entry.launchMode = 'deeplink';
          healed = true;
        }
        if (entry && liveEnv[vendor].binary && entry.binaryPath !== liveEnv[vendor].binary) {
          entry.binaryPath = liveEnv[vendor].binary;
          healed = true;
        }
      }
      if (healed) {
        saveHubConfig(parsed);
      }
      return { config: normalizeHubConfig(parsed), isFirstRun: false, configPath };
    } catch {
      // Fall back to fresh discovery if corrupted
    }
  }

  const env = await discoverEnvironment(configPath);
  const defaultConfig: HubConfig = {
    schemaVersion: 1,
    theme: 'antigravity',
    // Suggestion only (parent of the OmniTool repo); saved when the user confirms Setup & Paths.
    projectsRoot: env.projectsRootSuggested || '',
    // Empty = <projectsRoot>/Global skills
    globalSkillsDir: '',
    // Off by default: a new user should never mistake simulated agents for real ones.
    demoTelemetry: false,
    launchAgentsOnStart: true,
    antigravityTurboPermissions: false,
    agents: {
      claude: {
        enabled: Boolean(env.claude.protocolRegistered || env.claude.binary),
        launchMode: env.claude.protocolRegistered ? 'deeplink' : 'cli',
        binaryPath: env.claude.binary,
        dataDir: env.claude.dataDir,
        protocolRegistered: env.claude.protocolRegistered
      },
      codex: {
        enabled: Boolean(env.codex.protocolRegistered || env.codex.binary),
        launchMode: env.codex.protocolRegistered ? 'deeplink' : 'cli',
        binaryPath: env.codex.binary,
        dataDir: env.codex.dataDir,
        protocolRegistered: env.codex.protocolRegistered
      },
      antigravity: {
        enabled: Boolean(env.antigravity.binary || env.antigravity.protocolRegistered),
        launchMode: env.antigravity.protocolRegistered ? 'deeplink' : 'embedded-rc',
        binaryPath: env.antigravity.binary,
        dataDir: env.antigravity.dataDir,
        protocolRegistered: env.antigravity.protocolRegistered
      }
    },
    projects: [],
    activeProjectId: null
  };

  return { config: defaultConfig, isFirstRun: true, configPath };
}

function readConfigOnDisk(configPath: string): HubConfig | null {
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8')) as HubConfig;
  } catch {
    return null;
  }
}

/**
 * Writes the whole config. Before writing it re-reads the file and keeps projects that were
 * added there from outside while OmniTool ran (they are added to `config` in memory too), unless
 * the user removed that project in the app. Other fields are written as OmniTool holds them.
 */
export function saveHubConfig(config: HubConfig, removedId?: string): string {
  const { configPath } = resolveConfigFilePath();
  if (!Array.isArray(config.projects)) config.projects = [];
  if (!projectMergeState) projectMergeState = newProjectMergeState(config);
  if (removedId) projectMergeState.removed.add(removedId);
  mergeProjectsFromDisk(config, readConfigOnDisk(configPath), projectMergeState);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmp = `${configPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmp, configPath);
  return configPath;
}

export function resolveProjectOverviewPath(project: ProjectItem): { fullPath: string; label: string } {
  const docsDirName = project.docsDir || 'docs';
  const docsPath = path.join(project.rootPath, docsDirName);
  const candidates = [
    { fullPath: path.join(docsPath, 'Overview.md'), label: `${docsDirName}/Overview.md` },
    { fullPath: path.join(docsPath, 'README.md'), label: `${docsDirName}/README.md` },
    { fullPath: path.join(project.rootPath, 'README.md'), label: 'README.md' }
  ];
  for (const c of candidates) {
    if (fs.existsSync(c.fullPath)) return c;
  }
  return candidates[0];
}

/** rootPath/AGENTS.md, else workDir/AGENTS.md (when the work folder is a separate repo with its own rules). */
export function resolveAgentsMdPath(project: ProjectItem): { fullPath: string; source: 'root' | 'workDir' | 'none' } {
  const rootFile = path.join(project.rootPath, 'AGENTS.md');
  if (fs.existsSync(rootFile)) return { fullPath: rootFile, source: 'root' };
  const workDir = getProjectWorkDir(project);
  const workFile = path.join(workDir, 'AGENTS.md');
  if (normalizeFsPath(workDir) !== normalizeFsPath(project.rootPath) && fs.existsSync(workFile)) {
    return { fullPath: workFile, source: 'workDir' };
  }
  return { fullPath: rootFile, source: 'none' };
}

export function resolveWikiIndexPath(project: ProjectItem): string | null {
  const p = path.join(project.rootPath, 'wiki', 'index.html');
  try {
    return fs.statSync(p).isFile() ? p : null;
  } catch {
    return null;
  }
}

export function resolveWikiConfigPath(project: ProjectItem): string | null {
  const p = path.join(project.rootPath, 'wiki.config.json');
  return fs.existsSync(p) ? p : null;
}

/**
 * New projects under the projects root get <project>/wiki.config.json from the workspace-wiki skill's
 * template (only when the template exists and the target is absent). Only the title is filled in.
 */
export function scaffoldWikiConfigIfMissing(project: ProjectItem): string | null {
  const skillDir = resolveWorkspaceWikiSkillDir();
  if (!skillDir) return null;
  const tpl = path.join(skillDir, 'templates', 'wiki.config.json');
  const dest = path.join(project.rootPath, 'wiki.config.json');
  if (!fs.existsSync(tpl) || fs.existsSync(dest)) return null;
  const raw = fs.readFileSync(tpl, 'utf8');
  let out = raw;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    parsed.title = project.name;
    out = JSON.stringify(parsed, null, 2) + '\n';
  } catch {
    // Template is not plain JSON: copy it unchanged rather than guess.
  }
  fs.writeFileSync(dest, out, 'utf8');
  return dest;
}

export function createSessionHandoffFile(
  project: ProjectItem,
  info: {
    sourceVendor: VendorId;
    sourceSessionId: string;
    sourceTitle: string;
    sourceModel?: string;
    sourceActivity?: string;
    sourceThinking?: string;
    targetVendor: VendorId;
    extraNote?: string;
  }
): { handoffPath: string; prompt: string } {
  // Always the OmniTool project folder, never the work folder (a separate repo must stay clean).
  const handoffsDir = path.join(project.rootPath, '.hub', 'handoffs');
  const workDir = getProjectWorkDir(project);
  const agentsMd = resolveAgentsMdPath(project);
  const wikiIndex = resolveWikiIndexPath(project);
  fs.mkdirSync(handoffsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const handoffPath = path.join(handoffsDir, `handoff-${stamp}.md`);
  const overview = resolveProjectOverviewPath(project);

  const lines = [
    `# Cross-Agent Handoff — ${project.name}`,
    '',
    `- **Work Folder (chats start here):** \`${workDir}\``,
    `- **OmniTool Project Folder:** \`${project.rootPath}\``,
    `- **Rules File:** \`${agentsMd.source === 'none' ? 'AGENTS.md' : agentsMd.fullPath}\` (read first)`,
    ...(wikiIndex ? [`- **Project Wiki:** \`${wikiIndex}\``] : []),
    `- **From Agent:** ${info.sourceVendor.toUpperCase()} (${info.sourceModel || 'default'}) — "${info.sourceTitle}"`,
    `- **Target Agent:** ${info.targetVendor.toUpperCase()}`,
    `- **Created:** ${new Date().toISOString()}`,
    ''
  ];

  if (info.extraNote && info.extraNote.trim()) {
    lines.push('## Handoff Goal / Note', '', info.extraNote.trim(), '');
  }

  if (info.sourceActivity && info.sourceActivity.trim() && info.sourceActivity !== 'Idle' && info.sourceActivity !== 'Ready') {
    lines.push('## Last Observed Step', '', `- \`${info.sourceActivity.trim()}\``, '');
  }

  if (info.sourceThinking && info.sourceThinking.trim() && !info.sourceThinking.startsWith('Waiting for') && !info.sourceThinking.startsWith('Plaintext planner')) {
    lines.push('## Latest Reasoning Context', '', info.sourceThinking.trim().slice(0, 2000), '');
  }

  lines.push(
    '## Instructions for Receiving Agent',
    '',
    `1. Read the rules file above first${wikiIndex ? ', then skim the project wiki' : ''} (plus \`${overview.label}\` in the project folder if present).`,
    `2. Work in \`${workDir}\`. Inspect git status or recent files there to verify the current state before editing.`,
    '3. Check docs/PLAN.md and docs/ARCHITECTURE.md in the project folder. Flag missing goals, conflicts and risks.',
    '4. Verify the feature against the plan, update docs/features/<feature>.md and link it from docs/ARCHITECTURE.md. Record evidence and gaps.',
    '5. Update the current reader instructions and Resources as needed, then rebuild the wiki.'
  );

  fs.writeFileSync(handoffPath, lines.join('\n') + '\n', 'utf8');
  const prompt = `Read "${handoffPath}" and AGENTS.md to continue "${info.sourceTitle}" in ${workDir}.`;
  return { handoffPath, prompt };
}

export function scaffoldProjectDocsIfMissing(project: ProjectItem): void {
  const templatesDir = path.join(getTemplatesRoot(), 'project-docs');
  const docsPath = path.join(project.rootPath, project.docsDir || 'docs');
  fs.mkdirSync(docsPath, { recursive: true });
  fs.mkdirSync(path.join(docsPath, 'assets'), { recursive: true });

  const applyTemplate = (srcName: string, destPath: string) => {
    if (fs.existsSync(destPath)) return;
    const tplPath = path.join(templatesDir, srcName);
    if (!fs.existsSync(tplPath)) return;
    const content = fs.readFileSync(tplPath, 'utf8')
      .replaceAll('{{PROJECT_NAME}}', project.name)
      .replaceAll('{{PROJECT_PATH}}', project.rootPath);
    fs.writeFileSync(destPath, content, 'utf8');
  };

  applyTemplate('Overview.md', path.join(docsPath, 'Overview.md'));
  const projectDocs = path.join(project.rootPath, 'docs');
  fs.mkdirSync(path.join(projectDocs, 'features'), { recursive: true });
  applyTemplate('PLAN.md', path.join(projectDocs, 'PLAN.md'));
  applyTemplate('ARCHITECTURE.md', path.join(projectDocs, 'ARCHITECTURE.md'));
  // Scaffolding only ever writes into rootPath. When the work folder is a separate repo with its own
  // AGENTS.md, a template AGENTS.md in rootPath would shadow the real rules, so skip both rule files.
  if (resolveAgentsMdPath(project).source !== 'workDir') {
    applyTemplate('AGENTS.md', path.join(project.rootPath, 'AGENTS.md'));
    applyTemplate('CLAUDE.md', path.join(project.rootPath, 'CLAUDE.md'));
  }
}

export function readProjectDocs(project: ProjectItem): ProjectDocsPayload {
  const docsPath = path.join(project.rootPath, project.docsDir || 'docs');
  const resolvedOverview = resolveProjectOverviewPath(project);
  const overviewPath = resolvedOverview.fullPath;
  const agentsMd = resolveAgentsMdPath(project);
  const agentsMdPath = agentsMd.fullPath;
  const workDir = getProjectWorkDir(project);
  const wikiIndexPath = resolveWikiIndexPath(project);

  const safeRead = (p: string, fallback: string) => {
    try {
      return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : fallback;
    } catch {
      return fallback;
    }
  };

  const extraFiles: Array<{ name: string; relativePath: string; updatedAt: number }> = [];
  if (fs.existsSync(docsPath)) {
    try {
      for (const entry of fs.readdirSync(docsPath, { withFileTypes: true })) {
        if (entry.isFile()) {
          const full = path.join(docsPath, entry.name);
          const stat = fs.statSync(full);
          extraFiles.push({
            name: entry.name,
            relativePath: path.join(project.docsDir || 'docs', entry.name),
            updatedAt: stat.mtimeMs
          });
        }
      }
    } catch {}
  }

  return {
    projectId: project.id,
    rootPath: project.rootPath,
    workDir,
    overviewPath,
    overviewLabel: resolvedOverview.label,
    overviewMarkdown: safeRead(
      overviewPath,
      `# ${project.name}\n\nNo \`docs/Overview.md\`, \`docs/README.md\`, or \`README.md\` exists in this project yet. Click **Scaffold Missing Docs** or save edits here to create \`docs/Overview.md\`.`
    ),
    agentsMdPath,
    agentsMdSource: agentsMd.source,
    agentsMdUrl: pathToOmniFileUrl(agentsMdPath),
    agentsMarkdown: safeRead(
      agentsMdPath,
      `# ${project.name} — AGENTS.md\n\nNo \`AGENTS.md\` file found in \`${project.rootPath}\`${
        workDir !== project.rootPath ? ` or \`${workDir}\`` : ''
      } yet.`
    ),
    wikiIndexPath,
    wikiConfigPath: resolveWikiConfigPath(project),
    wikiBuildAvailable: Boolean(resolveWorkspaceWikiSkillDir()),
    wikiIndexUrl: wikiIndexPath ? pathToOmniFileUrl(wikiIndexPath) : null,
    // Agents load project skills from where the chat starts, so inspect the work folder.
    projectSkills: inspectProjectSkills(workDir),
    extraFiles: extraFiles.sort((a, b) => b.updatedAt - a.updatedAt),
    unfinishedNotes: listNotes(project.rootPath).map((note) => {
      // The wiki builds docs/unfinished/<name>.md as wiki/docs/unfinished/<name>.html (or under the
      // "unfinished" mount when the folder is outside every source of the config).
      const stem = note.fileName.replace(/\.md$/i, '.html');
      const page = [path.join(project.rootPath, 'wiki', ...NOTES_DIR_PARTS, stem), path.join(project.rootPath, 'wiki', 'unfinished', stem)].find(
        (p) => wikiIndexPath && fs.existsSync(p)
      );
      return { ...note, wikiUrl: page ? pathToOmniFileUrl(page) : null };
    })
  };
}

/**
 * Per-skill links from <projectsRoot>/Global skills (or the configured folder) into
 * <claude config dir>/skills and ~/.agents/skills. Never replaces the skills folders themselves.
 */
export function linkSharedGlobalSkills(
  config: HubConfig,
  opts: { repoint?: boolean; dryRun?: boolean } = {}
): GlobalSkillsReport {
  const globalDir = resolveGlobalSkillsDir(config.globalSkillsDir, config.projectsRoot || suggestProjectsRoot());
  return linkGlobalSkills({
    globalDir,
    claudeSkillsDir: path.join(resolveClaudeHome(config.agents.claude.dataDir), 'skills'),
    agentsSkillsDir: path.join(os.homedir(), '.agents', 'skills'),
    omnitoolSkillsDir: resolveOmniToolSkillsDir(),
    repoint: opts.repoint,
    dryRun: opts.dryRun
  });
}
