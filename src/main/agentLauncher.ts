import { spawn, ChildProcess } from 'node:child_process';
import { shell } from 'electron';
import type { HubConfig, LaunchRequest, LaunchResult } from '../shared/types';
import { EmbeddedViewManager } from './embeddedViewManager';

interface ManagedAgyTunnel {
  proc: ChildProcess;
  projectPath: string;
  url: string;
}

export class AgentLauncher {
  private embedManager: EmbeddedViewManager;
  private agyTunnels = new Map<string, ManagedAgyTunnel>();

  constructor(embedManager: EmbeddedViewManager) {
    this.embedManager = embedManager;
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

    // Verified claude:// routes from Claude Desktop app.asar protocol handler
    if (agentCfg.protocolRegistered || agentCfg.launchMode === 'deeplink') {
      let deepLink: string;
      if (req.sessionId) {
        const params = new URLSearchParams({ session: req.sessionId });
        deepLink = `claude://code/continue?${params.toString()}`;
      } else {
        const params = new URLSearchParams();
        params.append('folder', req.projectPath);
        params.set('window', 'new');
        // Claude Desktop handler rejects prompts starting with '/'
        if (req.prompt && !req.prompt.trim().startsWith('/')) {
          params.set('q', req.prompt.trim());
        }
        deepLink = `claude://code/new?${params.toString()}`;
      }

      await shell.openExternal(deepLink);
      return {
        ok: true,
        mode: 'deeplink',
        message: `Opened Claude Desktop (${deepLink})`
      };
    }

    if (agentCfg.binaryPath) {
      const args = req.sessionId ? ['--desktop', '--resume', req.sessionId] : ['--desktop'];
      const child = spawn(agentCfg.binaryPath, args, {
        cwd: req.projectPath,
        detached: true,
        stdio: 'ignore',
        shell: process.platform === 'win32' && agentCfg.binaryPath.endsWith('.cmd')
      });
      child.unref();
      return {
        ok: true,
        mode: 'cli',
        message: `Launched Claude CLI with --desktop in ${req.projectPath}`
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

    // Verified codex:// routes from OpenAI.Codex early-bootstrap route parser
    // Note: parser does NOT accept ?model= or ?window=new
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

      await shell.openExternal(deepLink);
      return {
        ok: true,
        mode: 'deeplink',
        message: `Opened Codex Desktop (${deepLink})`
      };
    }

    if (agentCfg.binaryPath) {
      const args = req.sessionId ? ['resume', req.sessionId] : ['-C', req.projectPath];
      const child = spawn(agentCfg.binaryPath, args, {
        cwd: req.projectPath,
        detached: true,
        stdio: 'ignore',
        shell: process.platform === 'win32'
      });
      child.unref();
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
    const tunnelKey = `${req.projectPath}::${req.sessionId || 'latest'}`;
    const existing = this.agyTunnels.get(tunnelKey);
    if (existing && !existing.proc.killed && existing.url) {
      this.embedManager.loadUrl(existing.url);
      return {
        ok: true,
        mode: 'embedded-rc',
        embeddedUrl: existing.url,
        message: 'Reused active Antigravity Remote Control tunnel inside OmniTool.'
      };
    }

    if (!agentCfg.binaryPath) {
      const fallbackUrl = 'https://antigravity.google.com';
      this.embedManager.loadUrl(fallbackUrl);
      return {
        ok: true,
        mode: 'embedded-rc',
        embeddedUrl: fallbackUrl,
        message: 'agy CLI binary not configured; opened antigravity.google.com dashboard in embedded view.'
      };
    }

    const args = ['--remote-control'];
    if (req.sessionId) {
      args.push('--conversation', req.sessionId);
    }

    return new Promise<LaunchResult>((resolve) => {
      let settled = false;
      let combinedOutput = '';

      const proc = spawn(agentCfg.binaryPath!, args, {
        cwd: req.projectPath,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });

      const checkOutputForUrl = (chunk: Buffer) => {
        combinedOutput += chunk.toString('utf8');
        const match = combinedOutput.match(/https:\/\/antigravity\.google\.com\/r\/[^\s"'<>]+/i);
        if (match && !settled) {
          settled = true;
          const url = match[0];
          this.agyTunnels.set(tunnelKey, { proc, projectPath: req.projectPath, url });
          this.embedManager.loadUrl(url);
          resolve({
            ok: true,
            mode: 'embedded-rc',
            embeddedUrl: url,
            message: `Connected Antigravity session in embedded WebContentsView (${url})`
          });
        }
      };

      proc.stdout?.on('data', checkOutputForUrl);
      proc.stderr?.on('data', checkOutputForUrl);

      proc.on('error', (err) => {
        if (!settled) {
          settled = true;
          resolve({
            ok: false,
            mode: 'embedded-rc',
            message: `Failed to start agy --remote-control: ${err.message}`
          });
        }
      });

      // Fallback timeout if CLI already uses daemon dashboard or waits on login
      setTimeout(() => {
        if (!settled) {
          settled = true;
          const fallbackUrl = 'https://antigravity.google.com';
          this.embedManager.loadUrl(fallbackUrl);
          resolve({
            ok: true,
            mode: 'embedded-rc',
            embeddedUrl: fallbackUrl,
            message: 'Started agy --remote-control; opened antigravity.google.com in embedded view.'
          });
        }
      }, 6500);
    });
  }

  public shutdownAll(): void {
    for (const tunnel of this.agyTunnels.values()) {
      try {
        tunnel.proc.kill();
      } catch {}
    }
    this.agyTunnels.clear();
  }
}
