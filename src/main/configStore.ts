import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { app } from 'electron';
import type { HubConfig, ProjectDocsPayload, ProjectItem } from '../shared/types';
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
  applyTemplate('Workspace Board.html', path.join(docsPath, 'Workspace Board.html'));
  applyTemplate('AGENTS.md', path.join(project.rootPath, 'AGENTS.md'));
  applyTemplate('CLAUDE.md', path.join(project.rootPath, 'CLAUDE.md'));
}

export function readProjectDocs(project: ProjectItem): ProjectDocsPayload {
  const docsPath = path.join(project.rootPath, project.docsDir || 'docs');
  const overviewPath = path.join(docsPath, 'Overview.md');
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
    overviewMarkdown: safeRead(
      overviewPath,
      `# ${project.name}\n\nNo \`docs/Overview.md\` file exists in this project yet. Click **Initialize Docs Scaffold** or save edits here to create it.`
    ),
    agentsMdPath,
    agentsMarkdown: safeRead(
      agentsMdPath,
      `# ${project.name} — AGENTS.md\n\nNo \`AGENTS.md\` file found in \`${project.rootPath}\` yet.`
    ),
    workspaceBoardPath,
    workspaceBoardHtml: safeRead(
      workspaceBoardPath,
      `<html><body style="background:#0d1420;color:#9bb2ce;font-family:sans-serif;padding:24px;"><h3>No Workspace Board.html yet</h3><p>Click <b>Scaffold Docs</b> in OmniTool or ask any agent to generate <code>docs/Workspace Board.html</code>.</p></body></html>`
    ),
    extraFiles: extraFiles.sort((a, b) => b.updatedAt - a.updatedAt)
  };
}

export function linkSharedGlobalSkills(globalSkillsDir: string, claudeDataDir?: string | null): { ok: boolean; details: string[] } {
  const logs: string[] = [];
  fs.mkdirSync(globalSkillsDir, { recursive: true });

  // Install starter workspace-board-author skill if absent
  const starterSkillSrc = path.join(getTemplatesRoot(), 'global-skills', 'workspace-board-author');
  const starterSkillDest = path.join(globalSkillsDir, 'workspace-board-author');
  if (fs.existsSync(starterSkillSrc) && !fs.existsSync(starterSkillDest)) {
    fs.cpSync(starterSkillSrc, starterSkillDest, { recursive: true });
    logs.push('Installed workspace-board-author skill into shared global skills folder.');
  }

  const home = os.homedir();
  const claudeRoot = claudeDataDir || process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const targets = [
    path.join(claudeRoot, 'skills'),
    path.join(home, '.agents', 'skills')
  ];

  for (const linkPath of targets) {
    try {
      fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      if (fs.existsSync(linkPath)) {
        const lstat = fs.lstatSync(linkPath);
        if (lstat.isSymbolicLink()) {
          logs.push(`Already linked: ${linkPath}`);
          continue;
        }
        // Preserve existing skills by copying into shared directory and backing up folder
        fs.cpSync(linkPath, globalSkillsDir, { recursive: true, force: false });
        const backup = `${linkPath}.backup-${Date.now()}`;
        fs.renameSync(linkPath, backup);
        logs.push(`Merged existing skills from ${linkPath} (backup at ${backup})`);
      }

      if (process.platform === 'win32') {
        execFileSync('cmd.exe', ['/c', 'mklink', '/J', linkPath, globalSkillsDir], { stdio: 'ignore' });
      } else {
        fs.symlinkSync(globalSkillsDir, linkPath, 'dir');
      }
      logs.push(`Linked ${linkPath} -> ${globalSkillsDir}`);
    } catch (err) {
      logs.push(`Failed linking ${linkPath}: ${(err as Error).message}`);
    }
  }

  return { ok: true, details: logs };
}
