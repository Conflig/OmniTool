// Starts the installed agent desktop apps (Claude Desktop, the Codex app = ChatGPT.exe, Antigravity)
// when OmniTool starts, so their chats can be docked without waiting. Setting:
// HubConfig.launchAgentsOnStart (default true, "Start agent apps with OmniTool" in Setup & Paths).
//
// Rules: only desktop apps (a CLI-only agent would open a terminal window, so it is skipped); an
// app that is already running is left alone (never a second instance); the plain protocol/exe
// launch is used, so no chat or project is created; each window is parked behind OmniTool with
// the dock manager instead of staying on top; apps start one after another with a gap.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { shell, type BrowserWindow } from 'electron';
import type { AgentStartEntry, AgentStartReport, DiscoveredEnvironment, HubConfig, VendorId } from '../shared/types';
import type { DesktopDockManager } from './desktopDockManager';
import { findAntigravityDesktopExe } from './resolveEnvironment';

const ORDER: VendorId[] = ['claude', 'codex', 'antigravity'];
const NAMES: Record<VendorId, string> = { claude: 'Claude Desktop', codex: 'Codex app', antigravity: 'Antigravity' };
// Gap between two app starts: each is an Electron app that loads for a few seconds; starting them
// together made OmniTool's first seconds stutter.
const START_GAP_MS = 2500;
// How long to look for the new window to park it (Claude Desktop needs ~3-6 s on a cold start).
const PARK_TRIES = 24;
const PARK_EVERY_MS = 500;

/** Running agent desktop processes by vendor. CLI processes share the exe names (claude.exe,
 * codex.exe), so they are told apart by path: the CLIs live in .local\bin, npm folders or the
 * Claude Code data folder; the desktop apps in WindowsApps / Program Files / AppData\Local\Programs. */
function runningDesktopApps(): Promise<Record<VendorId, boolean> | null> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    const ps =
      "Get-CimInstance Win32_Process -Filter \"Name='Claude.exe' OR Name='ChatGPT.exe' OR Name='Antigravity.exe'\" | ForEach-Object { $_.Name + '|' + $_.ExecutablePath }";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 15000 }, (err, stdout) => {
      if (err) return resolve(null);
      const found: Record<VendorId, boolean> = { claude: false, codex: false, antigravity: false };
      for (const line of String(stdout).split(/\r?\n/)) {
        const [name = '', exe = ''] = line.trim().split('|');
        const low = exe.toLowerCase();
        if (!name) continue;
        if (/node_modules|\\\.local\\bin\\|\\npm\\|claude-code/.test(low)) continue;
        const n = name.toLowerCase();
        if (n === 'claude.exe') found.claude = true;
        else if (n === 'chatgpt.exe') found.codex = true;
        else if (n === 'antigravity.exe') found.antigravity = true;
      }
      resolve(found);
    });
  });
}

let report: AgentStartReport = { enabled: false, done: false, entries: [], at: 0 };
export const getAgentStartReport = (): AgentStartReport => report;

export async function startAgentAppsOnLaunch(opts: {
  config: HubConfig;
  env: DiscoveredEnvironment;
  dock: DesktopDockManager;
  mainWindow: BrowserWindow;
  onDone: (r: AgentStartReport) => void;
}): Promise<AgentStartReport> {
  const { config, env, dock, mainWindow } = opts;
  const enabled = config.launchAgentsOnStart !== false;
  report = { enabled, done: false, entries: [], at: Date.now() };
  const log = (e: AgentStartEntry) => {
    report.entries.push(e);
    console.log(`[agent-autostart] ${e.vendor}: ${e.state}${e.detail ? ` (${e.detail})` : ''}`);
  };
  if (!enabled) {
    for (const v of ORDER) log({ vendor: v, state: 'off', detail: 'Start agent apps with OmniTool is off' });
    report.done = true;
    opts.onDone(report);
    return report;
  }

  const running = await runningDesktopApps();
  let first = true;
  for (const v of ORDER) {
    const desktopExe = v === 'antigravity' ? findAntigravityDesktopExe() : null;
    const hasDesktop = env[v].protocolRegistered || Boolean(desktopExe && fs.existsSync(desktopExe));
    if (config.agents[v] && config.agents[v].enabled === false) {
      log({ vendor: v, state: 'disabled', detail: 'turned off in the agent settings' });
      continue;
    }
    if (!hasDesktop) {
      log({ vendor: v, state: 'not-installed', detail: env[v].binary ? 'only the CLI is installed (not started: it would open a terminal)' : 'no desktop app found' });
      continue;
    }
    if (running === null) {
      // Could not list processes: starting could make a second window, so do nothing.
      log({ vendor: v, state: 'skipped', detail: 'could not check whether it is running' });
      continue;
    }
    if (running[v]) {
      log({ vendor: v, state: 'running', detail: `${NAMES[v]} was already running` });
      continue;
    }
    if (!first) await new Promise((r) => setTimeout(r, START_GAP_MS));
    first = false;
    if (mainWindow.isDestroyed()) break;
    const hadFocus = mainWindow.isFocused();
    try {
      if (desktopExe) {
        // No folder argument: that would open a project in it.
        const child = spawn(desktopExe, [], { cwd: path.dirname(desktopExe), detached: true, stdio: 'ignore' });
        child.unref();
      } else {
        await shell.openExternal(`${v}://`, { activate: false });
      }
    } catch (err) {
      log({ vendor: v, state: 'failed', detail: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const parked = await dock.parkVendor(v, PARK_TRIES, PARK_EVERY_MS);
    if (hadFocus && !mainWindow.isDestroyed()) mainWindow.focus();
    log({ vendor: v, state: 'started', detail: parked ? `${NAMES[v]} started and parked behind OmniTool` : `${NAMES[v]} started (window not found to park)` });
  }
  report.done = true;
  opts.onDone(report);
  return report;
}
