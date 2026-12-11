import path from 'node:path';
import { spawn } from 'node:child_process';
import { clipboard, shell } from 'electron';
import type { HubConfig, LaunchRequest, LaunchResult } from '../shared/types';
import { DesktopDockManager } from './desktopDockManager';
import { findAntigravityDesktopExe } from './resolveEnvironment';

export class AgentLauncher {
  private dockManager: DesktopDockManager;

  constructor(dockManager: DesktopDockManager) {
    this.dockManager = dockManager;
  }

  public async launch(req: LaunchRequest, config: HubConfig): Promise<LaunchResult> {
    if (req.vendor === 'claude') {
      return this.launchClaude(req, config);
    }
    if (req.vendor === 'codex') {
      return this.launchCodex(req, config);
    }
    return this.launchAntigravity(req, config);
  }

  private async launchClaude(req: LaunchRequest, config: HubConfig): Promise<LaunchResult> {
    const agentCfg = config.agents.claude;

    // Prefer native Claude Desktop deep links (claude://) and dock the desktop window
    if (agentCfg.protocolRegistered || agentCfg.launchMode === 'deeplink') {
      let deepLink: string;
      if (req.sessionId) {
        const params = new URLSearchParams({ session: req.sessionId });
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
        if (dockStatus.attached && req.sessionTitle && !/^Claude\s+[0-9a-f]{6,}/i.test(req.sessionTitle)) {
          selectedViaUi = await this.dockManager.selectChatByTitle(req.sessionTitle);
        }
        return {
          ok: true,
          mode: 'desktop-dock',
          dockedVendor: 'claude',
          sessionId: req.sessionId,
          message: dockStatus.attached
            ? selectedViaUi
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
      const cliArgs = req.sessionId ? ['--resume', req.sessionId] : [];
      if (process.platform === 'win32') {
        const child = spawn('cmd.exe', ['/c', 'start', '""', agentCfg.binaryPath, ...cliArgs], {
          cwd: req.projectPath,
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      } else {
        const child = spawn(agentCfg.binaryPath, cliArgs, {
          cwd: req.projectPath,
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      }
      return {
        ok: true,
        mode: 'cli',
        message: `Launched Claude CLI in ${req.projectPath}`
      };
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
      const cliArgs = req.sessionId ? ['resume', req.sessionId] : ['-C', req.projectPath];
      if (process.platform === 'win32') {
        const child = spawn('cmd.exe', ['/c', 'start', '""', agentCfg.binaryPath, ...cliArgs], {
          cwd: req.projectPath,
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      } else {
        const child = spawn(agentCfg.binaryPath, cliArgs, {
          cwd: req.projectPath,
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      }
      return {
        ok: true,
        mode: 'cli',
        message: `Launched Codex CLI in ${req.projectPath}`
      };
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
          // Launch installed Antigravity Desktop app
          if (desktopExe) {
            const child = spawn(desktopExe, req.projectPath ? [req.projectPath] : [], {
              cwd: req.projectPath || undefined,
              detached: true,
              stdio: 'ignore'
            });
            child.unref();
          } else {
            await shell.openExternal('antigravity://');
          }
          dockStatus = await this.dockManager.dockVendor('antigravity', 14, 450);
        } else if (desktopExe && !req.sessionId && req.projectPath) {
          // Already docked & user clicked "+ Antigravity" for a workspace — pass folder to focus/open workspace
          const child = spawn(desktopExe, [req.projectPath], {
            cwd: req.projectPath,
            detached: true,
            stdio: 'ignore'
          });
          child.unref();
          dockStatus = await this.dockManager.dockVendor('antigravity', 4, 300);
        }

        let selectedViaUi = false;
        let workspaceMatched = false;
        if (dockStatus.attached && !req.sessionId) {
          // 1. Try matching an existing workspace entry in Antigravity's UI if present
          const folderName = req.projectPath ? path.basename(req.projectPath) : '';
          if (folderName) {
            workspaceMatched = await this.dockManager.selectChatByTitle(folderName);
          }
          // 2. Click "+ New Conversation" in Antigravity Desktop's sidebar to start a fresh chat
          selectedViaUi = await this.dockManager.selectChatByTitle('New Conversation');
          // 3. Antigravity Desktop currently has no folder deep-link URI; copy project path for fast Workspace -> Open Folder -> Ctrl+V (unless a handoff prompt is already on clipboard)
          if (!workspaceMatched && !req.prompt && req.projectPath) {
            clipboard.writeText(req.projectPath);
          }
        } else if (
          dockStatus.attached &&
          req.sessionId &&
          req.sessionTitle &&
          !/^Antigravity\s+[0-9a-f]{6,}/i.test(req.sessionTitle)
        ) {
          selectedViaUi = await this.dockManager.selectChatByTitle(req.sessionTitle);
        }

        return {
          ok: true,
          mode: 'desktop-dock',
          dockedVendor: 'antigravity',
          sessionId: req.sessionId,
          message: dockStatus.attached
            ? !req.sessionId
              ? workspaceMatched
                ? `Started new Antigravity chat in ${req.projectPath}`
                : selectedViaUi
                  ? `Started new Antigravity chat — path "${req.projectPath}" copied to clipboard (Antigravity requires Workspace → Open Folder → Ctrl+V for new folders)`
                  : `Docked Antigravity Desktop — path "${req.projectPath}" copied to clipboard (Workspace → Open Folder → Ctrl+V)`
              : selectedViaUi
                ? `Selected "${req.sessionTitle}" in docked Antigravity Desktop`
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
      const cliArgs = req.sessionId ? ['--conversation', req.sessionId] : [];
      if (process.platform === 'win32') {
        const child = spawn('cmd.exe', ['/c', 'start', '""', agentCfg.binaryPath, ...cliArgs], {
          cwd: req.projectPath,
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      } else {
        const child = spawn(agentCfg.binaryPath, cliArgs, {
          cwd: req.projectPath,
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      }
      return {
        ok: true,
        mode: 'cli',
        message: `Antigravity Desktop not found; launched agy CLI in ${req.projectPath}`
      };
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
