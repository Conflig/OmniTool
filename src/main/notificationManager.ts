import zlib from 'node:zlib';
import { BrowserWindow, Notification, nativeImage, type NativeImage } from 'electron';
import type { HubConfig, SessionSummary, TelemetrySnapshot, VendorId } from '../shared/types';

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

// Pure-Node RGBA PNG encoder (avoids OS-specific BGRA bitmap channel differences)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // Filter type 0 (None)
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(
      raw,
      y * (width * 4 + 1) + 1
    );
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function blendPixel(buf: Uint8Array, w: number, h: number, x: number, y: number, r: number, g: number, b: number, a: number) {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const idx = (y * w + x) * 4;
  const sa = Math.min(1, a);
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * sa + buf[idx] * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((g * sa + buf[idx + 1] * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((b * sa + buf[idx + 2] * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

// Signed distance to a regular hexagon of circumradius R
function hexSdf(px: number, py: number, r: number): number {
  const x = Math.abs(px);
  const y = Math.abs(py);
  return Math.max(x * 0.8660254 + y * 0.5, y) - r;
}

function createOmniToolIcon(accent: [number, number, number], coreBright = false): NativeImage {
  const size = 64;
  const buf = new Uint8Array(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.hypot(dx, dy);

      // Dark obsidian circular backing
      const bgAlpha = Math.max(0, Math.min(1, (30.5 - dist) * 1.1));
      if (bgAlpha > 0) {
        blendPixel(buf, size, size, x, y, 14, 15, 20, bgAlpha);
      }

      // Outer subtle glow
      const hOuter = hexSdf(dx, dy, 21);
      const glow = Math.exp(-Math.abs(hOuter) * 0.28) * (coreBright ? 0.55 : 0.35);
      if (glow > 0.02 && dist < 30.5) {
        blendPixel(buf, size, size, x, y, accent[0], accent[1], accent[2], glow);
      }

      // Crisp Omni-Tool hexagonal ring
      const ringDist = Math.abs(hOuter);
      const ringAlpha = Math.max(0, Math.min(1, (2.6 - ringDist) * 0.9));
      if (ringAlpha > 0) {
        blendPixel(buf, size, size, x, y, accent[0], accent[1], accent[2], ringAlpha);
      }

      // Inner diamond/core node
      const coreR = coreBright ? 8.5 : 6.8;
      const coreAlpha = Math.max(0, Math.min(1, (coreR - dist) * 0.85));
      if (coreAlpha > 0) {
        const mix = coreBright ? 0.45 : 0.25;
        const r = Math.min(255, Math.round(accent[0] + (255 - accent[0]) * mix));
        const g = Math.min(255, Math.round(accent[1] + (255 - accent[1]) * mix));
        const b = Math.min(255, Math.round(accent[2] + (255 - accent[2]) * mix));
        blendPixel(buf, size, size, x, y, r, g, b, coreAlpha);
      }
    }
  }

  return nativeImage.createFromBuffer(encodeRgbaPng(size, size, buf));
}

function createOverlayBadge(bg: [number, number, number], withExclamation: boolean): NativeImage {
  const size = 16;
  const buf = new Uint8Array(size * size * 4);
  const cx = 8;
  const cy = 8;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.hypot(dx, dy);

      // Dark border ring for contrast on any Windows taskbar
      const borderA = Math.max(0, Math.min(1, (7.8 - dist) * 1.3));
      if (borderA > 0) blendPixel(buf, size, size, x, y, 10, 10, 14, borderA);

      // Bright colored badge disc
      const fillA = Math.max(0, Math.min(1, (6.4 - dist) * 1.4));
      if (fillA > 0) blendPixel(buf, size, size, x, y, bg[0], bg[1], bg[2], fillA);
    }
  }

  if (withExclamation) {
    // Crisp white '!' mark
    for (let y = 3; y <= 9; y++) {
      blendPixel(buf, size, size, 7, y, 255, 255, 255, 1);
      blendPixel(buf, size, size, 8, y, 255, 255, 255, 1);
    }
    for (let y = 11; y <= 12; y++) {
      blendPixel(buf, size, size, 7, y, 255, 255, 255, 1);
      blendPixel(buf, size, size, 8, y, 255, 255, 255, 1);
    }
  }

  return nativeImage.createFromBuffer(encodeRgbaPng(size, size, buf));
}

interface SeenSessionState {
  status: 'working' | 'waiting' | 'idle';
  updatedAt: number;
  lastActivity: string;
}

export class NotificationManager {
  private mainWindow: BrowserWindow;
  private onAlertClick: (ev: NotificationAlertEvent) => void;

  private icons: Record<TaskbarVisualState, NativeImage>;
  private badges: Record<'working' | 'reply' | 'asking', NativeImage>;

  private seeded = false;
  private prevSessions = new Map<string, SeenSessionState>();
  private lastNotifiedAt = new Map<string, number>();
  private unreadKeys = new Set<string>();
  private currentState: TaskbarVisualState = 'idle';

  constructor(mainWindow: BrowserWindow, onAlertClick: (ev: NotificationAlertEvent) => void) {
    this.mainWindow = mainWindow;
    this.onAlertClick = onAlertClick;

    this.icons = {
      idle: createOmniToolIcon([212, 212, 220], false),
      working: createOmniToolIcon([245, 152, 46], true),
      reply: createOmniToolIcon([48, 224, 168], true),
      asking: createOmniToolIcon([255, 82, 108], true)
    };

    this.badges = {
      working: createOverlayBadge([245, 152, 46], false),
      reply: createOverlayBadge([42, 224, 165], false),
      asking: createOverlayBadge([255, 74, 104], true)
    };

    // Set initial custom OmniTool taskbar icon immediately
    this.applyTaskbarVisual('idle', false);

    // Clear unread attention badge & flashing as soon as user focuses OmniTool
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

  private lastKnownWorking = false;
  private lastKnownWaiting = false;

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
      try {
        this.mainWindow.setIcon(this.icons[state]);
      } catch {}

      if (process.platform === 'win32') {
        try {
          if (state === 'idle') {
            this.mainWindow.setOverlayIcon(null, '');
          } else if (state === 'working') {
            this.mainWindow.setOverlayIcon(this.badges.working, 'Agents working');
          } else if (state === 'reply') {
            this.mainWindow.setOverlayIcon(this.badges.reply, 'New agent reply');
          } else if (state === 'asking') {
            this.mainWindow.setOverlayIcon(this.badges.asking, 'Agent needs your input');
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

  public processSnapshot(snap: TelemetrySnapshot, config: HubConfig): { unreadKeys: string[]; alerts: NotificationAlertEvent[] } {
    const activeProject = config.projects.find((p) => p.id === config.activeProjectId) || config.projects[0];
    const projectName = activeProject?.name || 'OmniTool';
    const notificationsEnabled = config.notificationsEnabled !== false;
    const isFocused = !this.mainWindow.isDestroyed() && this.mainWindow.isFocused();

    // First poll: seed baselines without firing notifications for historical sessions
    if (!this.seeded) {
      for (const s of snap.sessions) {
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
      if (s.status === 'working') anyWorking = true;
      if (s.status === 'waiting') anyWaiting = true;

      const prev = this.prevSessions.get(key);
      const lastNotif = this.lastNotifiedAt.get(key) || 0;
      const cooledDown = now - lastNotif > 8000;

      if (prev && cooledDown) {
        // 1. Agent transitioned to 'waiting' (asking a question / waiting for approval)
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
        }
        // 2. Agent finished a turn (working -> idle) OR new reply arrived while window unfocused
        else if (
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
        // Brand-new session appeared while OmniTool is in the background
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
      const toast = new Notification({
        title: heading,
        body: ev.body,
        icon: ev.kind === 'asking' ? this.icons.asking : this.icons.reply,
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

  public sendTestNotification(projectName: string): void {
    if (!Notification.isSupported()) return;
    this.applyTaskbarVisual('asking', true);
    const toast = new Notification({
      title: `OmniTool Alerts Active — ${projectName}`,
      body: 'Taskbar icon turns orange when agents work, emerald on new replies, and coral-red (!) when an agent asks for input.',
      icon: this.icons.asking
    });
    toast.on('click', () => {
      if (!this.mainWindow.isDestroyed()) {
        if (this.mainWindow.isMinimized()) this.mainWindow.restore();
        this.mainWindow.focus();
      }
      this.clearUnread();
    });
    toast.show();
    // Reset test visual after 5 seconds if no real waiting/working state
    setTimeout(() => this.recomputeVisualFromCurrent(), 5000);
  }
}
