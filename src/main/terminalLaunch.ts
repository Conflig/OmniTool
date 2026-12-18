import fs from 'node:fs';
import { spawn } from 'node:child_process';
import type { LaunchRequest, LaunchResult } from '../shared/types';

export function terminalArgs(req: LaunchRequest): string[] {
  const prompt = req.prompt?.trim();
  if (req.vendor === 'codex') return req.sessionId
    ? ['resume', req.sessionId] : ['-C', req.projectPath, ...(prompt ? [prompt] : [])];
  if (req.vendor === 'claude') return [
    ...(req.sessionId ? ['--resume', req.sessionId] : prompt ? [prompt] : []), '--remote-control'
  ];
  // Antigravity handoffs use the clipboard.
  return [
    ...(req.sessionId ? ['--conversation', req.sessionId] : []),
    ...(req.antigravityTurbo ? ['--dangerously-skip-permissions'] : []),
    '--remote-control'
  ];
}

export async function startTerminal(binary: string, req: LaunchRequest): Promise<LaunchResult> {
  try {
    if (!fs.statSync(binary).isFile() || !fs.statSync(req.projectPath).isDirectory()) throw new Error('Missing CLI or work folder.');
    const args = terminalArgs(req);
    const options = { cwd: req.projectPath, detached: true, stdio: 'ignore' as const };
    // Use a fixed command. The project path and prompt are data, never PowerShell source.
    const child = process.platform === 'win32'
      ? spawn('powershell.exe', ['-NoProfile', '-NoExit', '-Command',
          '$a = @(ConvertFrom-Json -InputObject $env:OMNI_ARGV); $bin = $env:OMNI_CLI; $env:OMNI_ARGV = $null; & $bin @a'],
          { ...options, env: { ...process.env, OMNI_CLI: binary, OMNI_ARGV: JSON.stringify(args) } })
      : spawn(binary, args, options);
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
    return { ok: true, mode: 'cli', message: 'Opened terminal for ' + req.vendor + ' in ' + req.projectPath };
  } catch (e) {
    return { ok: false, mode: 'cli', message: 'Could not open ' + req.vendor + '. ' + (e as Error).message };
  }
}
