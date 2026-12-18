import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { clipboard, shell } from 'electron';
import type { HubConfig, LaunchRequest, LaunchResult, ProjectItem } from '../shared/types';
import { DesktopDockManager } from './desktopDockManager';
import { findAntigravityDesktopExe } from './resolveEnvironment';
import { getProjectWorkDir, normalizeFsPath, stripExtendedWinPrefix } from './projectPaths';
import {
  findRegisteredAntigravityProject,
  lookupAntigravityConversationTitle,
  resolveAntigravityProjectDisplayName
} from './antigravityProjects';
import { startTerminal } from './terminalLaunch';
import { readClaudeScope, type ClaudeDesktopChat } from './claudeDesktopSessions';

export function isProjectRegisteredInAntigravity(projectPath: string, agyDataDir?: string | null): boolean {
  return findRegisteredAntigravityProject(projectPath, { agyDataDir }).registered;
}

export function registerProjectInAntigravityCli(agyBinary: string | null | undefined, projectPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const cleanProjectPath = stripExtendedWinPrefix(projectPath || '');
    if (!agyBinary || !fs.existsSync(agyBinary) || !cleanProjectPath || !fs.existsSync(cleanProjectPath)) {
      resolve(false);
      return;
    }
    const resolvedPath = path.resolve(cleanProjectPath);
    execFile(
      agyBinary,
      ['--new-project', '--model', 'flash_lite', '-p', 'Initialize project registration. Reply OK.'],
      { cwd: resolvedPath, timeout: 45_000, windowsHide: true },
      (err) => {
        resolve(!err);
      }
    );
  });
}

export class AgentLauncher {
  private dockManager: DesktopDockManager;

  constructor(dockManager: DesktopDockManager) {
    this.dockManager = dockManager;
  }

  public async launch(req: LaunchRequest, config: HubConfig): Promise<LaunchResult> {
    const cleanReq: LaunchRequest = {
      ...req,
      projectPath: req.projectPath ? path.resolve(stripExtendedWinPrefix(req.projectPath)) : '',
      antigravityTurbo: req.antigravityTurbo ?? Boolean(config.antigravityTurboPermissions)
    };
    if (cleanReq.vendor === 'claude') {
      return this.launchClaude(cleanReq, config);
    }
    if (cleanReq.vendor === 'codex') {
      return this.launchCodex(cleanReq, config);
    }
    return this.launchAntigravity(cleanReq, config);
  }

  /**
   * Synchronizes the active project in Antigravity Desktop when the user switches projects in OmniTool
   * while Antigravity is the docked vendor (or queues the switch if Antigravity is temporarily parked).
   */
  public async syncDockedAntigravityProject(
    project: ProjectItem | null,
    config: HubConfig
  ): Promise<{ ok: boolean; switched: boolean; message: string }> {
    if (!project || this.dockManager.getActiveVendor() !== 'antigravity') {
      return { ok: true, switched: false, message: '' };
    }
    const agentCfg = config.agents.antigravity;
    const forceTurbo = Boolean(config.antigravityTurboPermissions);
    const workDir = path.resolve(stripExtendedWinPrefix(getProjectWorkDir(project)));
    const targetName = resolveAntigravityProjectDisplayName(project, workDir, { agyDataDir: agentCfg.dataDir });

    let res = await this.dockManager.syncAntigravityProject(workDir, targetName, forceTurbo);
    if (
      !res.ok &&
      this.dockManager.isAttached() &&
      agentCfg.binaryPath &&
      !isProjectRegisteredInAntigravity(workDir, agentCfg.dataDir)
    ) {
      const cliOk = await registerProjectInAntigravityCli(agentCfg.binaryPath, workDir);
      if (cliOk) {
        const retry = await this.dockManager.setAntigravityProject(workDir, targetName, forceTurbo);
        res = { ok: retry.ok, switched: retry.ok, detail: retry.detail };
      }
    }
    return {
      ok: res.ok,
      switched: res.switched,
      message: res.switched
        ? `Switched docked Antigravity Desktop to project "${targetName}"`
        : res.detail === 'QUEUED_WHILE_PARKED'
          ? `Queued Antigravity project switch to "${targetName}"`
          : ''
    };
  }

  private async launchClaude(req: LaunchRequest, config: HubConfig): Promise<LaunchResult> {
    const agentCfg = config.agents.claude;

    // Prefer native Claude Desktop deep links (claude://) and dock the desktop window
    if (agentCfg.protocolRegistered || agentCfg.launchMode === 'deeplink') {
      let deepLink: string;
      // Claude Desktop only switches to a chat it already has when the link carries its own chat id
      // ("local_..."); with the transcript id it stays on the chat that was open. Look the id up in
      // Claude Desktop's chat list. Chats it does not have (started in a terminal) keep the transcript id.
      let desktopChat: ClaudeDesktopChat | null = null;
      if (req.sessionId) {
        const scope = readClaudeScope();
        desktopChat = scope?.chats.get(req.sessionId.toLowerCase()) ?? null;
        if (scope && !desktopChat) return { ok: false, mode: 'deeplink', message: 'This chat is unavailable in the active Claude Desktop account.' };
        const params = new URLSearchParams({ session: desktopChat?.desktopId || req.sessionId });
        deepLink = `claude://code/continue?${params.toString()}`;
      } else {
        const params = new URLSearchParams();
        params.append('folder', req.projectPath);
        // Stay in the docked Claude Desktop window (do not force window=new)
        if (req.prompt && !req.prompt.trim().startsWith('/')) {
          params.set('q', req.prompt.trim());
        }
        deepLink = `claude://code/new?${params.toString()}`;
      }

      try {
        await shell.openExternal(deepLink);
        const dockStatus = await this.dockManager.dockVendor('claude', 12, 400);
        let selectedViaUi = false;
        // The link already opened the right chat when its desktop id was found. Clicking by title is
        // only the fallback: two chats can share a title, and the click could pick the wrong one.
        if (
          !desktopChat &&
          dockStatus.attached &&
          req.sessionTitle &&
          !/^Claude\s+[0-9a-f]{6,}/i.test(req.sessionTitle)
        ) {
          selectedViaUi = await this.dockManager.selectChatByTitle(req.sessionTitle);
        }
        return {
          ok: true,
          mode: 'desktop-dock',
          dockedVendor: 'claude',
          sessionId: req.sessionId,
          message: dockStatus.attached
            ? desktopChat
              ? `Opened "${desktopChat.title || req.sessionTitle || 'chat'}" in Claude Desktop`
              : selectedViaUi
              ? `Opened & selected "${req.sessionTitle}" in Claude Desktop`
              : `Opened Claude Desktop & docked in split view (${deepLink})`
            : `Opened Claude Desktop (${deepLink})`
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          mode: 'deeplink',
          message: `Failed to open Claude Desktop (${deepLink}): ${msg}`
        };
      }
    }

    // Visible interactive terminal fallback if Claude Desktop isn't installed
    if (agentCfg.binaryPath) {
      return startTerminal(agentCfg.binaryPath, req);
    }

    return {
      ok: false,
      mode: 'deeplink',
      message: 'Claude Desktop protocol (claude://) and claude CLI binary were not found.'
    };
  }

  private async launchCodex(req: LaunchRequest, config: HubConfig): Promise<LaunchResult> {
    const agentCfg = config.agents.codex;

    // Prefer native Codex Desktop deep links (codex://) and dock ChatGPT.exe/Codex Desktop
    if (agentCfg.protocolRegistered || agentCfg.launchMode === 'deeplink') {
      let deepLink: string;
      if (req.sessionId) {
        const base = `codex://threads/${encodeURIComponent(req.sessionId)}`;
        deepLink = req.reviewMode ? `${base}?view=review&diffFilter=last-turn` : base;
      } else {
        const params = new URLSearchParams({
          path: req.projectPath,
          mode: 'codex'
        });
        if (req.prompt && req.prompt.trim()) {
          params.set('prompt', req.prompt.trim());
        }
        deepLink = `codex://threads/new?${params.toString()}`;
      }

      try {
        await shell.openExternal(deepLink);
        const dockStatus = await this.dockManager.dockVendor('codex', 12, 400);
        return {
          ok: true,
          mode: 'desktop-dock',
          dockedVendor: 'codex',
          sessionId: req.sessionId,
          message: dockStatus.attached
            ? `Opened Codex Desktop & docked in split view (${deepLink})`
            : `Opened Codex Desktop (${deepLink})`
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          mode: 'deeplink',
          message: `Failed to open Codex Desktop (${deepLink}): ${msg}`
        };
      }
    }

    // Visible interactive terminal fallback if Codex Desktop isn't installed
    if (agentCfg.binaryPath) {
      return startTerminal(agentCfg.binaryPath, req);
    }

    return {
      ok: false,
      mode: 'deeplink',
      message: 'Codex Desktop protocol (codex://) and codex CLI binary were not found.'
    };
  }

  private async launchAntigravity(req: LaunchRequest, config: HubConfig): Promise<LaunchResult> {
    const agentCfg = config.agents.antigravity;
    const desktopExe = findAntigravityDesktopExe();

    // 1. Always prefer the real installed Antigravity Desktop app & dock it into split view
    if (desktopExe || agentCfg.protocolRegistered) {
      try {
        // First try docking if Antigravity Desktop is already open
        let dockStatus = await this.dockManager.dockVendor('antigravity', 0, 0);

        if (!dockStatus.attached) {
          // Launch installed Antigravity Desktop app (no folder argv: Antigravity Hub selects projects via UI / deep links)
          if (desktopExe) {
            const child = spawn(desktopExe, [], {
              cwd: req.projectPath && fs.existsSync(req.projectPath) ? req.projectPath : path.dirname(desktopExe),
              detached: true,
              stdio: 'ignore'
            });
            await new Promise<void>((ok, fail) => { child.once('spawn', ok); child.once('error', fail); });
            child.unref();
          } else {
            await shell.openExternal('antigravity://');
          }
          dockStatus = await this.dockManager.dockVendor('antigravity', 14, 450);
        }

        const reqNorm = req.projectPath ? normalizeFsPath(req.projectPath) : '';
        const activeProj = config.projects.find(
          (p) =>
            Boolean(reqNorm) &&
            (normalizeFsPath(getProjectWorkDir(p)) === reqNorm || normalizeFsPath(p.rootPath) === reqNorm)
        );
        const targetProjectName = resolveAntigravityProjectDisplayName(activeProj, req.projectPath, {
          agyDataDir: agentCfg.dataDir
        });

        const forceTurbo = Boolean(req.antigravityTurbo ?? config.antigravityTurboPermissions);
        let selectedViaUi = false;
        let workspaceResult: { ok: boolean; detail: string } = { ok: false, detail: '' };
        let cliRegistered = false;
        if (dockStatus.attached && !req.sessionId) {
          // 1. Select existing project in Antigravity 2.x ("Select project, current: ...") or add it cleanly via "New Project" -> Open workspace dialog
          if (req.projectPath) {
            workspaceResult = await this.dockManager.setAntigravityProject(
              req.projectPath,
              targetProjectName,
              forceTurbo
            );
          }

          // 2. Fallback: if UIA could not find/open the project and Antigravity has never seen it yet, register via agy CLI and retry selection
          if (
            !workspaceResult.ok &&
            req.projectPath &&
            agentCfg.binaryPath &&
            !isProjectRegisteredInAntigravity(req.projectPath, agentCfg.dataDir)
          ) {
            cliRegistered = await registerProjectInAntigravityCli(agentCfg.binaryPath, req.projectPath);
            if (cliRegistered) {
              workspaceResult = await this.dockManager.setAntigravityProject(
                req.projectPath,
                targetProjectName,
                forceTurbo
              );
            }
          }

          if (!workspaceResult.ok && !req.prompt && req.projectPath) {
            clipboard.writeText(req.projectPath);
          }
        } else if (dockStatus.attached && req.sessionId) {
          const explicitTitle =
            req.sessionTitle && !/^Antigravity\s+([0-9a-f]{6,}|Chat|Subagent)$/i.test(req.sessionTitle.trim())
              ? req.sessionTitle.trim()
              : null;
          const chatTitle =
            explicitTitle || lookupAntigravityConversationTitle(req.sessionId, { agyDataDir: agentCfg.dataDir });
          if (chatTitle) {
            selectedViaUi = await this.dockManager.selectChatByTitle(chatTitle, targetProjectName);
          }
          // If the chat was not found in sidebar or Search Conversations, still switch Antigravity to the target project
          if (!selectedViaUi && req.projectPath) {
            workspaceResult = await this.dockManager.setAntigravityProject(
              req.projectPath,
              targetProjectName,
              forceTurbo
            );
          }
        }

        return {
          ok: true,
          mode: 'desktop-dock',
          dockedVendor: 'antigravity',
          sessionId: req.sessionId,
          message: dockStatus.attached
            ? !req.sessionId
              ? workspaceResult.ok
                ? `Started new Antigravity chat with project set to ${targetProjectName || path.basename(req.projectPath)}${cliRegistered ? ' (auto-registered via agy CLI)' : ''}`
                : `Opened Antigravity${cliRegistered ? ' (project registered via agy CLI)' : ''} — path "${req.projectPath}" copied to clipboard (${workspaceResult.detail})`
              : selectedViaUi
                ? `Selected "${req.sessionTitle || targetProjectName}" in docked Antigravity Desktop`
                : workspaceResult.ok
                  ? `Switched docked Antigravity Desktop to project "${targetProjectName}" ("${req.sessionTitle || req.sessionId}" not found in chat list)`
                  : req.sessionTitle
                    ? `Docked Antigravity Desktop ("${req.sessionTitle}" not visible in sidebar — scroll/expand sidebar and click again)`
                    : `Docked installed Antigravity Desktop in split view (${dockStatus.windowTitle || 'Antigravity'})`
            : `Launched installed Antigravity Desktop app.`
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          mode: 'desktop-dock',
          message: `Failed to launch/dock Antigravity Desktop: ${msg}`
        };
      }
    }

    // 2. Fallback: open visible terminal with agy CLI if Antigravity Desktop is not installed
    if (agentCfg.binaryPath) {
      return startTerminal(agentCfg.binaryPath, req);
    }

    return {
      ok: false,
      mode: 'desktop-dock',
      message: 'Antigravity Desktop app and agy CLI were not found on this machine.'
    };
  }

  public shutdownAll(): void {
    // Nothing to kill — installed desktop apps keep running safely when OmniTool exits
  }
}
