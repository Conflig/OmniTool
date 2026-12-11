import { BrowserWindow, WebContentsView, session, shell } from 'electron';
import type { EmbedBoundsPayload } from '../shared/types';

export class EmbeddedViewManager {
  private mainWindow: BrowserWindow;
  private view: WebContentsView | null = null;
  private currentUrl = '';
  private lastBounds: EmbedBoundsPayload = { x: 0, y: 0, width: 0, height: 0, visible: false };

  constructor(mainWindow: BrowserWindow) {
    this.mainWindow = mainWindow;
  }

  private ensureView(): WebContentsView {
    if (this.view) return this.view;

    const agySession = session.fromPartition('persist:antigravity');
    // Strip Electron token from UA so Google Account OAuth works cleanly inside WebContentsView
    const defaultUa = agySession.getUserAgent();
    const chromeCompatibleUa = defaultUa
      .replace(/\s*Electron\/[\d.]+/i, '')
      .replace(/\s*omnitool\/[\d.]+/i, '');
    agySession.setUserAgent(chromeCompatibleUa);

    this.view = new WebContentsView({
      webPreferences: {
        session: agySession,
        contextIsolation: true,
        sandbox: true
      }
    });

    this.view.webContents.setWindowOpenHandler(({ url }) => {
      // Allow Google OAuth sign-in popups within the same persistent session partition
      if (url.includes('accounts.google.com') || url.includes('antigravity.google.com')) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520,
            height: 680,
            autoHideMenuBar: true,
            webPreferences: {
              session: agySession
            }
          }
        };
      }
      shell.openExternal(url);
      return { action: 'deny' };
    });

    this.mainWindow.contentView.addChildView(this.view);
    this.view.setVisible(false);
    return this.view;
  }

  public loadUrl(url: string): void {
    const view = this.ensureView();
    if (this.currentUrl !== url) {
      this.currentUrl = url;
      view.webContents.loadURL(url);
    }
    this.applyBounds(this.lastBounds);
  }

  public getCurrentUrl(): string {
    return this.currentUrl;
  }

  public reload(): void {
    this.view?.webContents.reload();
  }

  public openCurrentInBrowser(): void {
    if (this.currentUrl) {
      shell.openExternal(this.currentUrl);
    }
  }

  public applyBounds(bounds: EmbedBoundsPayload): void {
    this.lastBounds = bounds;
    if (!this.view) return;

    const shouldShow = Boolean(bounds.visible && this.currentUrl && bounds.width > 40 && bounds.height > 40);
    this.view.setVisible(shouldShow);
    if (shouldShow) {
      this.view.setBounds({
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height)
      });
    }
  }

  public destroy(): void {
    if (this.view) {
      try {
        this.mainWindow.contentView.removeChildView(this.view);
        this.view.webContents.close();
      } catch {}
      this.view = null;
    }
  }
}
