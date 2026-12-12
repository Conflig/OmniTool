import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { app } from 'electron';
import type { HubConfig, ProjectDocsPayload, ProjectItem, ProjectSkillsStatus, VendorId } from '../shared/types';
import { discoverEnvironment } from './resolveEnvironment';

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

export async function loadOrCreateDefaultConfig(): Promise<{ config: HubConfig; isFirstRun: boolean; configPath: string }> {
  const { configPath, isFirstRun } = resolveConfigFilePath();

  if (!isFirstRun && fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as HubConfig;
      // Auto-heal stale protocolRegistered/launchMode (e.g. MSIX protocols previously missed)
      const liveEnv = await discoverEnvironment(configPath, {
        claudeBin: parsed.agents?.claude?.binaryPath,
        codexBin: parsed.agents?.codex?.binaryPath,
        agyBin: parsed.agents?.antigravity?.binaryPath,
        claudeDir: parsed.agents?.claude?.dataDir,
        codexDir: parsed.agents?.codex?.dataDir,
        agyDir: parsed.agents?.antigravity?.dataDir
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
        if (entry && !entry.binaryPath && liveEnv[vendor].binary) {
          entry.binaryPath = liveEnv[vendor].binary;
          healed = true;
        }
      }
      if (healed) {
        saveHubConfig(parsed);
      }
      return { config: parsed, isFirstRun: false, configPath };
    } catch {
      // Fall back to fresh discovery if corrupted
    }
  }

  const env = await discoverEnvironment(configPath);
  const defaultConfig: HubConfig = {
    schemaVersion: 1,
    theme: 'antigravity',
    globalSkillsDir: env.globalSkillsSuggested,
    demoTelemetry: true,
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

export function saveHubConfig(config: HubConfig): string {
  const { configPath } = resolveConfigFilePath();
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

export function inspectProjectSkills(projectRoot: string): ProjectSkillsStatus {
  const claudeSkills = path.join(projectRoot, '.claude', 'skills');
  const agentsSkills = path.join(projectRoot, '.agents', 'skills');
  const hasClaude = fs.existsSync(claudeSkills);
  const hasAgents = fs.existsSync(agentsSkills);

  if (!hasClaude && !hasAgents) {
    return {
      hasClaudeSkills: false,
      hasAgentsSkills: false,
      synced: true,
      needsSync: false,
      skillCount: 0,
      summary: 'No project-local skills'
    };
  }

  let sameRealPath = false;
  if (hasClaude && hasAgents) {
    try {
      const r1 = fs.realpathSync(claudeSkills).toLowerCase();
      const r2 = fs.realpathSync(agentsSkills).toLowerCase();
      sameRealPath = r1 === r2;
    } catch {}
  }

  let count = 0;
  try {
    const dirToCount = hasAgents ? agentsSkills : claudeSkills;
    count = fs.readdirSync(dirToCount, { withFileTypes: true }).filter((d) => !d.name.startsWith('.')).length;
  } catch {}

  if (hasClaude && hasAgents && sameRealPath) {
    return {
      hasClaudeSkills: true,
      hasAgentsSkills: true,
      synced: true,
      needsSync: false,
      skillCount: count,
      summary: `${count} project skill${count === 1 ? '' : 's'} synced (.claude ↔ .agents)`
    };
  }

  if (hasClaude && !hasAgents) {
    return {
      hasClaudeSkills: true,
      hasAgentsSkills: false,
      synced: false,
      needsSync: true,
      skillCount: count,
      summary: `${count} skill${count === 1 ? '' : 's'} in .claude/skills only (Codex & Antigravity miss them)`
    };
  }

  if (!hasClaude && hasAgents) {
    return {
      hasClaudeSkills: false,
      hasAgentsSkills: true,
      synced: false,
      needsSync: true,
      skillCount: count,
      summary: `${count} skill${count === 1 ? '' : 's'} in .agents/skills only (Claude misses them)`
    };
  }

  return {
    hasClaudeSkills: true,
    hasAgentsSkills: true,
    synced: false,
    needsSync: true,
    skillCount: count,
    summary: 'Separate .claude/skills and .agents/skills folders (not linked)'
  };
}

export function syncProjectSkills(projectRoot: string): { ok: boolean; message: string; status: ProjectSkillsStatus } {
  const claudeSkills = path.join(projectRoot, '.claude', 'skills');
  const agentsSkills = path.join(projectRoot, '.agents', 'skills');
  const hasClaude = fs.existsSync(claudeSkills);
  const hasAgents = fs.existsSync(agentsSkills);

  const linkDir = (linkPath: string, targetPath: string) => {
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    if (process.platform === 'win32') {
      execFileSync('cmd.exe', ['/c', 'mklink', '/J', linkPath, targetPath], { stdio: 'ignore' });
    } else {
      fs.symlinkSync(targetPath, linkPath, 'dir');
    }
  };

  try {
    if (!hasClaude && !hasAgents) {
      return { ok: true, message: 'No project-local skills folders found to sync.', status: inspectProjectSkills(projectRoot) };
    }

    if (hasClaude && !hasAgents) {
      linkDir(agentsSkills, claudeSkills);
      return {
        ok: true,
        message: 'Linked .agents/skills -> .claude/skills (now visible to Claude, Codex & Antigravity).',
        status: inspectProjectSkills(projectRoot)
      };
    }

    if (!hasClaude && hasAgents) {
      linkDir(claudeSkills, agentsSkills);
      return {
        ok: true,
        message: 'Linked .claude/skills -> .agents/skills (now visible to Claude, Codex & Antigravity).',
        status: inspectProjectSkills(projectRoot)
      };
    }

    // Both exist — check if already linked
    const current = inspectProjectSkills(projectRoot);
    if (current.synced) {
      return { ok: true, message: 'Project skills are already synced.', status: current };
    }

    // Merge missing skills from .claude/skills -> .agents/skills, back up .claude/skills, and link
    fs.cpSync(claudeSkills, agentsSkills, { recursive: true, force: false });
    const backup = `${claudeSkills}.backup-${Date.now()}`;
    fs.renameSync(claudeSkills, backup);
    linkDir(claudeSkills, agentsSkills);
    return {
      ok: true,
      message: `Merged & linked .claude/skills -> .agents/skills (backup saved at ${path.basename(backup)}).`,
      status: inspectProjectSkills(projectRoot)
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed syncing project skills: ${(err as Error).message}`,
      status: inspectProjectSkills(projectRoot)
    };
  }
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
  const handoffsDir = path.join(project.rootPath, '.hub', 'handoffs');
  fs.mkdirSync(handoffsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const handoffPath = path.join(handoffsDir, `handoff-${stamp}.md`);
  const overview = resolveProjectOverviewPath(project);

  const lines = [
    `# Cross-Agent Handoff — ${project.name}`,
    '',
    `- **Project Root:** \`${project.rootPath}\``,
    `- **Rules File:** \`AGENTS.md\` (read first)`,
    `- **Main Visual Overview:** \`docs/Workspace Board.html\``,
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
    `1. Read \`AGENTS.md\` and \`docs/Workspace Board.html\` (plus \`${overview.label}\` if present) in \`${project.rootPath}\` first.`,
    '2. Inspect git status or recent files in the workspace to verify current state before editing.',
    '3. Continue the task cleanly and link any new docs, diagrams, or durable notes on `docs/Workspace Board.html`.'
  );

  fs.writeFileSync(handoffPath, lines.join('\n') + '\n', 'utf8');
  const prompt = `Read "${handoffPath}" and AGENTS.md to continue "${info.sourceTitle}" in ${project.rootPath}.`;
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

  applyTemplate('Workspace Board.html', path.join(docsPath, 'Workspace Board.html'));
  applyTemplate('AGENTS.md', path.join(project.rootPath, 'AGENTS.md'));
  applyTemplate('CLAUDE.md', path.join(project.rootPath, 'CLAUDE.md'));
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif'
};

function resolveLocalAssetToDataUri(rawRef: string, projectRoot: string, docsPath: string): string | null {
  const trimmed = (rawRef || '').trim();
  if (
    !trimmed ||
    /^(https?:|data:|blob:|mailto:|javascript:|#|\/\/)/i.test(trimmed)
  ) {
    return null;
  }

  let cleaned = trimmed.split('#')[0].split('?')[0];
  try {
    cleaned = decodeURIComponent(cleaned);
  } catch {}
  if (cleaned.startsWith('file:///')) {
    cleaned = cleaned.replace(/^file:\/\/\//, '');
  }

  const ext = path.extname(cleaned).toLowerCase();
  const mime = IMAGE_MIME_BY_EXT[ext];
  if (!mime) return null;

  const candidates = path.isAbsolute(cleaned)
    ? [cleaned]
    : [path.resolve(docsPath, cleaned), path.resolve(projectRoot, cleaned)];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const stat = fs.statSync(candidate);
        if (stat.isFile() && stat.size <= 15 * 1024 * 1024) {
          const b64 = fs.readFileSync(candidate).toString('base64');
          return `data:${mime};base64,${b64}`;
        }
      }
    } catch {}
  }
  return null;
}

function inlineLocalBoardAssets(html: string, projectRoot: string, docsPath: string): string {
  if (!html) return html;
  // 1. Inline <img src="..."> / <source srcset="..."> local image references
  let out = html.replace(
    /(<(?:img|source)\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
    (full, prefix: string, quote: string, srcVal: string) => {
      const dataUri = resolveLocalAssetToDataUri(srcVal, projectRoot, docsPath);
      return dataUri ? `${prefix}${quote}${dataUri}${quote}` : full;
    }
  );
  // 2. Inline CSS url(...) local image references
  out = out.replace(
    /url\(\s*(["']?)([^)"']+)\1\s*\)/gi,
    (full, quote: string, urlVal: string) => {
      const dataUri = resolveLocalAssetToDataUri(urlVal, projectRoot, docsPath);
      return dataUri ? `url(${quote}${dataUri}${quote})` : full;
    }
  );
  return out;
}

export function readProjectDocs(project: ProjectItem): ProjectDocsPayload {
  const docsPath = path.join(project.rootPath, project.docsDir || 'docs');
  const resolvedOverview = resolveProjectOverviewPath(project);
  const overviewPath = resolvedOverview.fullPath;
  const workspaceBoardPath = path.join(docsPath, 'Workspace Board.html');
  const agentsMdPath = path.join(project.rootPath, 'AGENTS.md');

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
    overviewPath,
    overviewLabel: resolvedOverview.label,
    overviewMarkdown: safeRead(
      overviewPath,
      `# ${project.name}\n\nNo \`docs/Overview.md\`, \`docs/README.md\`, or \`README.md\` exists in this project yet. Click **Scaffold Missing Docs** or save edits here to create \`docs/Overview.md\`.`
    ),
    agentsMdPath,
    agentsMarkdown: safeRead(
      agentsMdPath,
      `# ${project.name} — AGENTS.md\n\nNo \`AGENTS.md\` file found in \`${project.rootPath}\` yet.`
    ),
    workspaceBoardPath,
    workspaceBoardHtml: inlineLocalBoardAssets(
      safeRead(
        workspaceBoardPath,
        `<html><body style="background:#0b0b0c;color:#9898a0;font-family:sans-serif;padding:24px;"><h3>No Workspace Board.html yet</h3><p>Click <b>Scaffold Missing Docs</b> in OmniTool or ask any agent to generate <code>docs/Workspace Board.html</code>.</p></body></html>`
      ),
      project.rootPath,
      docsPath
    ),
    projectSkills: inspectProjectSkills(project.rootPath),
    extraFiles: extraFiles.sort((a, b) => b.updatedAt - a.updatedAt)
  };
}

export function linkSharedGlobalSkills(globalSkillsDir: string, claudeDataDir?: string | null): { ok: boolean; details: string[] } {
  const logs: string[] = [];
  const targetDir = path.resolve((globalSkillsDir || '').trim());
  if (!targetDir) {
    return { ok: false, details: ['Global skills folder path is empty.'] };
  }

  try {
    fs.mkdirSync(targetDir, { recursive: true });
  } catch (err) {
    return { ok: false, details: [`Cannot create folder "${targetDir}": ${(err as Error).message}`] };
  }

  // Install starter workspace-board-author skill if absent
  try {
    const starterSkillSrc = path.join(getTemplatesRoot(), 'global-skills', 'workspace-board-author');
    const starterSkillDest = path.join(targetDir, 'workspace-board-author');
    if (fs.existsSync(starterSkillSrc) && !fs.existsSync(starterSkillDest)) {
      fs.cpSync(starterSkillSrc, starterSkillDest, { recursive: true });
      logs.push('Installed workspace-board-author skill into shared global skills folder.');
    }
  } catch (err) {
    logs.push(`Note: skipped starter skill copy (${(err as Error).message})`);
  }

  const home = os.homedir();
  const claudeRoot = claudeDataDir || process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const targets = [
    path.join(claudeRoot, 'skills'),
    path.join(home, '.agents', 'skills')
  ];

  let allOk = true;
  for (const linkPath of targets) {
    try {
      fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      if (fs.existsSync(linkPath)) {
        const lstat = fs.lstatSync(linkPath);
        if (lstat.isSymbolicLink()) {
          let currentTarget = '';
          try {
            currentTarget = path.resolve(fs.realpathSync(linkPath));
          } catch {}
          if (currentTarget && currentTarget.toLowerCase() === targetDir.toLowerCase()) {
            logs.push(`Already linked: ${linkPath} -> ${targetDir}`);
            continue;
          }
          // Re-pointing existing junction/symlink to a new global skills directory
          if (currentTarget && fs.existsSync(currentTarget)) {
            try {
              fs.cpSync(currentTarget, targetDir, { recursive: true, force: false });
              logs.push(`Copied skills from previous target ${currentTarget} -> ${targetDir}`);
            } catch {}
          }
          if (process.platform === 'win32') {
            fs.rmdirSync(linkPath);
          } else {
            fs.unlinkSync(linkPath);
          }
        } else {
          // Real folder: preserve existing skills by copying into shared directory and backing up folder
          fs.cpSync(linkPath, targetDir, { recursive: true, force: false });
          const backup = `${linkPath}.backup-${Date.now()}`;
          fs.renameSync(linkPath, backup);
          logs.push(`Merged existing skills from ${linkPath} (backup at ${backup})`);
        }
      }

      if (process.platform === 'win32') {
        execFileSync('cmd.exe', ['/c', 'mklink', '/J', linkPath, targetDir], { stdio: 'ignore' });
      } else {
        fs.symlinkSync(targetDir, linkPath, 'dir');
      }
      logs.push(`Linked ${linkPath} -> ${targetDir}`);
    } catch (err) {
      allOk = false;
      logs.push(`Failed linking ${linkPath}: ${(err as Error).message}`);
    }
  }

  return { ok: allOk, details: logs };
}
