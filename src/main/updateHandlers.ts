import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { findGitHubCli } from './resolveEnvironment';
import { latest, download } from './releaseUpdate';
import type { UpdateInfo } from '../shared/types';

export function registerUpdateHandlers(window: () => BrowserWindow | null) {
  const installed = app.isPackaged && process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_DIR &&
    fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall OmniTool.exe'));
  let offered: Awaited<ReturnType<typeof latest>> = null;
  let busy = false;
  function sender(e: IpcMainInvokeEvent) {
    const win = window();
    if (!win || win.isDestroyed() || win.webContents !== e.sender || e.senderFrame !== win.webContents.mainFrame)
      throw new Error('Only the main window can manage updates.');
    return win;
  }
  ipcMain.handle('hub:update:releases', e => {
    sender(e);
    return shell.openExternal('https://github.com/Conflig/OmniTool/releases/latest');
  });
  ipcMain.handle('hub:update:check', async (e): Promise<UpdateInfo> => {
    sender(e);
    const empty = { installed, version: null, notes: '' };
    if (busy) return { ...empty, error: 'Update check already running.' };
    busy = true;
    offered = null;
    try {
      const gh = findGitHubCli();
      if (!gh) return { ...empty, error: 'Install GitHub CLI and sign in, or open Releases in your browser.' };
      offered = await latest(gh, app.getVersion());
      return offered ? { installed, version: offered.version, notes: offered.notes } : empty;
    } catch (error) {
      return { ...empty, error: (error as Error).message };
    } finally { busy = false; }
  });
  ipcMain.handle('hub:update:install', async (e, version: string) => {
    const win = sender(e);
    const gh = findGitHubCli();
    const release = offered;
    if (!installed || !gh || !release || version !== release.version || busy) throw new Error('Check for updates again.');
    busy = true;
    try {
      const answer = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Cancel', 'Update and restart'], defaultId: 0, cancelId: 0,
        message: 'Install OmniTool ' + version + '?',
        detail: 'Save your edits first. OmniTool will download the unsigned Windows installer from Conflig/OmniTool, verify its SHA-256 checksum and close for setup.'
      });
      if (answer.response !== 1) return false;
      const fresh = await latest(gh, app.getVersion());
      if (!fresh || fresh.version !== version || fresh.digest !== release.digest)
        throw new Error('Release changed. Check for updates again.');
      const file = await download(gh, app.getPath('temp'), release);
      sender(e);
      const child = spawn(file, [], { detached: true, cwd: path.dirname(file), stdio: 'ignore' });
      await new Promise<void>((resolve, reject) => {
        child.once('error', reject);
        child.once('spawn', resolve);
      });
      child.unref();
      app.quit();
      return true;
    } finally { busy = false; }
  });
}
