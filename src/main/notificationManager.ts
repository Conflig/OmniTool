import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, Notification, nativeImage, type NativeImage } from 'electron';
import type { HubConfig, TelemetrySnapshot, VendorId } from '../shared/types';
import { isForegroundChatSession } from './projectPaths';

export type TaskbarVisualState = 'idle' | 'working' | 'reply' | 'asking';

export interface NotificationAlertEvent {
  kind: 'asking' | 'reply';
  vendor: VendorId;
  sessionId: string;
  title: string;
  rawTitle?: string;
  body: string;
  projectName: string;
  timestamp: number;
}

export function resolveIconsDir(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'icons'),
    path.join(app.getAppPath(), 'resources', 'icons'),
    path.join(process.cwd(), 'resources', 'icons')
  ];
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'idle.ico'))) return dir;
  }
  return candidates[candidates.length - 1];
}

export function resolveMainIconPath(): string | undefined {
  const icoPath = path.join(resolveIconsDir(), 'idle.ico');
  return fs.existsSync(icoPath) ? icoPath : undefined;
}

function loadImageSafe(filePath: string): NativeImage | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const img = nativeImage.createFromPath(filePath);
    return img && !img.isEmpty() ? img : null;
  } catch {
    return null;
  }
}

interface SeenSessionState {
  status: 'working' | 'waiting' | 'idle';
  updatedAt: number;
  lastActivity: string;
}

export class NotificationManager {
  private mainWindow: BrowserWindow;
  private onAlertClick: (ev: NotificationAlertEvent) => void;

  private iconPaths: Record<TaskbarVisualState, string>;
  private icons: Record<TaskbarVisualState, NativeImage | null>;
  private badges: Record<'working' | 'reply' | 'asking', NativeImage | null>;

  private seeded = false;
  private profileKey?: string;
  private prevSessions = new Map<string, SeenSessionState>();
  private lastNotifiedAt = new Map<string, number>();
  private unreadKeys = new Set<string>();
  private currentState: TaskbarVisualState | null = null;
  private lastKnownWorking = false;
  private lastKnownWaiting = false;

  constructor(mainWindow: BrowserWindow, onAlertClick: (ev: NotificationAlertEvent) => void) {
    this.mainWindow = mainWindow;
    this.onAlertClick = onAlertClick;

    const dir = resolveIconsDir();
    this.iconPaths = {
      idle: path.join(dir, 'idle.ico'),
      working: path.join(dir, 'working.ico'),
      reply: path.join(dir, 'reply.ico'),
      asking: path.join(dir, 'asking.ico')
    };

    this.icons = {
      idle: loadImageSafe(this.iconPaths.idle),
      working: loadImageSafe(this.iconPaths.working),
      reply: loadImageSafe(this.iconPaths.reply),
      asking: loadImageSafe(this.iconPaths.asking)
    };

    this.badges = {
      working: loadImageSafe(path.join(dir, 'badge-working.png')),
      reply: loadImageSafe(path.join(dir, 'badge-reply.png')),
      asking: loadImageSafe(path.join(dir, 'badge-asking.png'))
    };

    this.applyTaskbarVisual('idle', false);

    this.mainWindow.on('focus', () => {
      this.clearUnread();
    });
  }

  public getUnreadKeys(): string[] {
    return Array.from(this.unreadKeys);
  }

  public clearUnread(specificKey?: string): void {
    if (specificKey) {
      this.unreadKeys.delete(specificKey);
    } else {
      this.unreadKeys.clear();
    }
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.flashFrame(false);
    }
    this.recomputeVisualFromCurrent();
  }

  private recomputeVisualFromCurrent(): void {
    if (this.lastKnownWaiting) {
      this.applyTaskbarVisual('asking', false);
    } else if (this.unreadKeys.size > 0) {
      this.applyTaskbarVisual('reply', false);
    } else if (this.lastKnownWorking) {
      this.applyTaskbarVisual('working', false);
    } else {
      this.applyTaskbarVisual('idle', false);
    }
  }

  private applyTaskbarVisual(state: TaskbarVisualState, flash: boolean): void {
    if (this.mainWindow.isDestroyed()) return;

    if (this.currentState !== state) {
      this.currentState = state;
      const ico = this.icons[state];
      if (ico && !ico.isEmpty()) {
        try {
          this.mainWindow.setIcon(ico);
        } catch {}
      }

      if (process.platform === 'win32') {
        try {
          if (state === 'idle') {
            this.mainWindow.setOverlayIcon(null, '');
          } else {
            const badge = this.badges[state];
            if (badge && !badge.isEmpty()) {
              const desc =
                state === 'working'
                  ? 'Agents working'
                  : state === 'reply'
                    ? 'New agent reply'
                    : 'Agent needs your input';
              this.mainWindow.setOverlayIcon(badge, desc);
            }
          }
        } catch {}
      }
    }

    if (flash && !this.mainWindow.isFocused()) {
      try {
        this.mainWindow.flashFrame(true);
      } catch {}
    }
  }

  public processSnapshot(
    snap: TelemetrySnapshot,
    config: HubConfig
  ): { unreadKeys: string[]; alerts: NotificationAlertEvent[] } {
    if (snap.profileKey !== this.profileKey) {
      this.profileKey = snap.profileKey;
      this.prevSessions.clear();
      this.unreadKeys.clear();
      this.lastNotifiedAt.clear();
      this.seeded = false;
    }
    const activeProject = config.projects.find((p) => p.id === config.activeProjectId) || config.projects[0];
    const projectName = activeProject?.name || 'OmniTool';
    const notificationsEnabled = config.notificationsEnabled !== false;
    const isFocused = !this.mainWindow.isDestroyed() && this.mainWindow.isFocused();

    if (!this.seeded) {
      for (const s of snap.sessions) {
        if (!isForegroundChatSession(s)) continue;
        this.prevSessions.set(`${s.vendor}:${s.id}`, {
          status: s.status,
          updatedAt: s.updatedAt,
          lastActivity: s.lastActivity
        });
      }
      this.seeded = true;
    }

    const now = Date.now();
    const alerts: NotificationAlertEvent[] = [];
    let anyWorking = false;
    let anyWaiting = false;

    for (const s of snap.sessions) {
      const key = `${s.vendor}:${s.id}`;
      // Spawned subagents and review guardians never create sidebar unread badges or reply/asking toasts.
      if (!isForegroundChatSession(s)) {
        this.unreadKeys.delete(key);
        continue;
      }
      if (s.status === 'working') anyWorking = true;
      if (s.status === 'waiting') anyWaiting = true;

      const prev = this.prevSessions.get(key);
      const lastNotif = this.lastNotifiedAt.get(key) || 0;
      const cooledDown = now - lastNotif > 8000;

      if (prev && cooledDown) {
        if (s.status === 'waiting' && prev.status !== 'waiting') {
          const ev: NotificationAlertEvent = {
            kind: 'asking',
            vendor: s.vendor,
            sessionId: s.id,
            title: s.title,
            rawTitle: s.rawTitle,
            body: `${s.title} — ${s.lastActivity || 'Waiting for your input'}`,
            projectName,
            timestamp: now
          };
          alerts.push(ev);
          this.lastNotifiedAt.set(key, now);
          if (!isFocused) this.unreadKeys.add(key);
          if (notificationsEnabled) this.showNativeToast(ev);
        } else if (
          (prev.status === 'working' && s.status === 'idle') ||
          (!isFocused && s.status === 'idle' && s.updatedAt - prev.updatedAt > 2500)
        ) {
          const ev: NotificationAlertEvent = {
            kind: 'reply',
            vendor: s.vendor,
            sessionId: s.id,
            title: s.title,
            rawTitle: s.rawTitle,
            body: `${s.title}${s.lastActivity && s.lastActivity !== 'Idle' && s.lastActivity !== 'Ready' ? ` · ${s.lastActivity}` : ' · Finished reply'}`,
            projectName,
            timestamp: now
          };
          alerts.push(ev);
          this.lastNotifiedAt.set(key, now);
          if (!isFocused) this.unreadKeys.add(key);
          if (notificationsEnabled) this.showNativeToast(ev);
        }
      } else if (!prev && !isFocused && now - s.updatedAt < 15000) {
        if (s.status === 'waiting') {
          const ev: NotificationAlertEvent = {
            kind: 'asking',
            vendor: s.vendor,
            sessionId: s.id,
            title: s.title,
            rawTitle: s.rawTitle,
            body: `${s.title} — Waiting for your input`,
            projectName,
            timestamp: now
          };
          alerts.push(ev);
          this.lastNotifiedAt.set(key, now);
          this.unreadKeys.add(key);
          if (notificationsEnabled) this.showNativeToast(ev);
        }
      }

      this.prevSessions.set(key, {
        status: s.status,
        updatedAt: s.updatedAt,
        lastActivity: s.lastActivity
      });
    }

    this.lastKnownWorking = anyWorking;
    this.lastKnownWaiting = anyWaiting;

    const shouldFlash = alerts.length > 0 && !isFocused;
    if (anyWaiting) {
      this.applyTaskbarVisual('asking', shouldFlash);
    } else if (this.unreadKeys.size > 0) {
      this.applyTaskbarVisual('reply', shouldFlash);
    } else if (anyWorking) {
      this.applyTaskbarVisual('working', false);
    } else {
      this.applyTaskbarVisual('idle', false);
    }

    return { unreadKeys: this.getUnreadKeys(), alerts };
  }

  private showNativeToast(ev: NotificationAlertEvent): void {
    if (!Notification.isSupported()) return;
    const vendorLabel =
      ev.vendor === 'claude' ? 'Claude' : ev.vendor === 'codex' ? 'Codex' : 'Antigravity';
    const heading =
      ev.kind === 'asking'
        ? `${vendorLabel} needs your input — ${ev.projectName}`
        : `${vendorLabel} replied — ${ev.projectName}`;

    try {
      const iconPath = ev.kind === 'asking' ? this.iconPaths.asking : this.iconPaths.reply;
      const toast = new Notification({
        title: heading,
        body: ev.body,
        icon: fs.existsSync(iconPath) ? iconPath : undefined,
        silent: false
      });
      toast.on('click', () => {
        if (!this.mainWindow.isDestroyed()) {
          if (this.mainWindow.isMinimized()) this.mainWindow.restore();
          this.mainWindow.focus();
        }
        this.clearUnread(`${ev.vendor}:${ev.sessionId}`);
        this.onAlertClick(ev);
      });
      toast.show();
    } catch {}
  }

  /** A plain toast (usage-limit early warning). Clicking it brings OmniTool to the front. */
  public showPlainToast(title: string, body: string): void {
    if (!Notification.isSupported()) return;
    try {
      const toast = new Notification({ title, body, icon: fs.existsSync(this.iconPaths.asking) ? this.iconPaths.asking : undefined });
      toast.on('click', () => {
        if (!this.mainWindow.isDestroyed()) {
          if (this.mainWindow.isMinimized()) this.mainWindow.restore();
          this.mainWindow.focus();
        }
      });
      toast.show();
    } catch {}
  }

  public sendTestNotification(projectName: string): void {
    if (!Notification.isSupported()) return;
    this.applyTaskbarVisual('asking', true);
    const toast = new Notification({
      title: `OmniTool Alerts Active — ${projectName}`,
      body: 'Taskbar icon changes to glowing orange when working, emerald on new replies, and coral-red (!) when an agent needs input.',
      icon: fs.existsSync(this.iconPaths.asking) ? this.iconPaths.asking : undefined
    });
    toast.on('click', () => {
      if (!this.mainWindow.isDestroyed()) {
        if (this.mainWindow.isMinimized()) this.mainWindow.restore();
        this.mainWindow.focus();
      }
      this.clearUnread();
    });
    toast.show();
    setTimeout(() => this.recomputeVisualFromCurrent(), 5000);
  }
}
