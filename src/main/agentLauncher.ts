import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { clipboard, shell } from 'electron';
import type { HubConfig, LaunchRequest, LaunchResult } from '../shared/types';
import { DesktopDockManager } from './desktopDockManager';
import { findAntigravityDesktopExe } from './resolveEnvironment';
import { getProjectWorkDir, normalizeFsPath, pathsMatchProject } from './projectPaths';
import { findClaudeDesktopChat } from './claudeDesktopSessions';

export function isProjectRegisteredInAntigravity(projectPath: string, agyDataDir?: string | null): boolean {
  if (!projectPath) return false;
  const dirs = Array.from(
    new Set(
      [
        path.join(os.homedir(), '.gemini', 'antigravity'),
        agyDataDir,
        path.join(os.homedir(), '.gemini', 'antigravity-cli')
      ].filter((d): d is string => Boolean(d && fs.existsSync(d)))
    )
  );
  for (const dir of dirs) {
    const dbPath = path.join(dir, 'conversation_summaries.db');
    if (!fs.existsSync(dbPath)) continue;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare('SELECT workspace_uris FROM conversation_summaries ORDER BY last_modified_time DESC LIMIT 120')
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
          let cleaned = String(raw || '').trim();
          if (cleaned.startsWith('file:///')) {
            try {
              cleaned = decodeURIComponent(cleaned.replace(/^file:\/\/\//, ''));
            } catch {}
          }
          if (pathsMatchProject(cleaned, projectPath)) return true;
        }
      }
    } catch {} finally {
      try { db?.close(); } catch {}
    }
  }
  return false;
}

export function registerProjectInAntigravityCli(agyBinary: string | null | undefined, projectPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!agyBinary || !fs.existsSync(agyBinary) || !projectPath || !fs.existsSync(projectPath)) {
      resolve(false);
      return;
    }
    execFile(
      agyBinary,
      ['--new-project', '--model', 'flash_lite', '-p', 'Initialize project registration. Reply OK.'],
      { cwd: projectPath, timeout: 45_000, windowsHide: true },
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
      // Claude Desktop only switches to a chat it already has when the link carries its own chat id
      // ("local_..."); with the transcript id it stays on the chat that was open. Look the id up in
      // Claude Desktop's chat list. Chats it does not have (started in a terminal) keep the transcript id.
      let desktopChat: ReturnType<typeof findClaudeDesktopChat> = null;
      if (req.sessionId) {
        try {
          desktopChat = findClaudeDesktopChat(req.sessionId);
        } catch {}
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
      // --remote-control: the chat can be continued from the Claude phone/web app (Jakub, 2026-12-14).
      const cliArgs = [...(req.sessionId ? ['--resume', req.sessionId] : []), '--remote-control'];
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
        let workspaceResult: { ok: boolean; detail: string } = { ok: false, detail: '' };
        let cliRegistered = false;
        if (dockStatus.attached && !req.sessionId) {
          // 1. If Antigravity has never seen this project yet, register it automatically via agy CLI (--new-project)
          if (
            req.projectPath &&
            agentCfg.binaryPath &&
            !isProjectRegisteredInAntigravity(req.projectPath, agentCfg.dataDir)
          ) {
            cliRegistered = await registerProjectInAntigravityCli(agentCfg.binaryPath, req.projectPath);
          }

          // 2. Automate Antigravity's New Conversation -> "No Project ⌄" picker -> select project or fill Open Folder dialog
          // req.projectPath is the project's work folder (chats start there); match either folder.
          const reqNorm = req.projectPath ? normalizeFsPath(req.projectPath) : '';
          const activeProj = config.projects.find(
            (p) =>
              Boolean(reqNorm) &&
              (normalizeFsPath(getProjectWorkDir(p)) === reqNorm || normalizeFsPath(p.rootPath) === reqNorm)
          );
          // Antigravity lists projects by folder name. When chats start in a separate work folder, the
          // OmniTool display name (e.g. "SNOW") may not match it, so use the work folder's name.
          const usesSeparateWorkDir =
            activeProj && normalizeFsPath(getProjectWorkDir(activeProj)) !== normalizeFsPath(activeProj.rootPath);
          workspaceResult = await this.dockManager.setAntigravityProject(
            req.projectPath,
            usesSeparateWorkDir || !activeProj ? path.basename(req.projectPath || '') : activeProj.name
          );
          if (!workspaceResult.ok && !req.prompt && req.projectPath) {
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
              ? workspaceResult.ok
                ? `Started new Antigravity chat with project set to ${path.basename(req.projectPath)}${cliRegistered ? ' (auto-registered via agy CLI)' : ''}`
                : `Opened Antigravity${cliRegistered ? ' (project registered via agy CLI)' : ''} — path "${req.projectPath}" copied to clipboard (${workspaceResult.detail})`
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
      // --remote-control: "Create a remote connection for the CLI session on start up", so the chat
      // can be continued remotely (Jakub, 2026-12-14).
      const cliArgs = [...(req.sessionId ? ['--conversation', req.sessionId] : []), '--remote-control'];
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
