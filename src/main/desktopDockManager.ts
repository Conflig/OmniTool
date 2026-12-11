import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { BrowserWindow, screen } from 'electron';
import type { DockStatus, EmbedBoundsPayload, VendorId } from '../shared/types';

interface PendingCommand {
  resolve: (line: string) => void;
  reject: (err: Error) => void;
}

const WIN32_HELPER_SCRIPT = `
$code = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Automation;

public class OmniToolWinDock {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")] public static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
  [DllImport("user32.dll", EntryPoint = "SetWindowLong")] public static extern IntPtr SetWindowLong32(IntPtr hWnd, int nIndex, IntPtr dwNewLong);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")] public static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll", EntryPoint = "GetWindowLong")] public static extern IntPtr GetWindowLong32(IntPtr hWnd, int nIndex);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int L, T, R, B; }

  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X, Y; }

  private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  private const uint MOUSEEVENTF_LEFTUP = 0x0004;

  private const int GWLP_HWNDPARENT = -8;
  private const int SW_SHOW = 5;
  private const int SW_RESTORE = 9;
  private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
  private const uint SWP_NOSIZE = 0x0001;
  private const uint SWP_NOMOVE = 0x0002;
  private const uint SWP_NOZORDER = 0x0004;
  private const uint SWP_NOACTIVATE = 0x0010;
  private const uint SWP_SHOWWINDOW = 0x0040;
  private static readonly IntPtr HWND_TOP = IntPtr.Zero;

  private static Dictionary<long, RECT> savedRects = new Dictionary<long, RECT>();
  private static HashSet<long> ownedWindows = new HashSet<long>();

  private static void SetOwner(IntPtr target, IntPtr owner) {
    if (IntPtr.Size == 8) SetWindowLongPtr64(target, GWLP_HWNDPARENT, owner);
    else SetWindowLong32(target, GWLP_HWNDPARENT, owner);
  }

  private static bool MatchesVendor(string procName, string vendor) {
    string n = (procName ?? "").ToLowerInvariant();
    if (vendor == "claude") return n == "claude";
    if (vendor == "codex") return n == "chatgpt" || n == "codex";
    if (vendor == "antigravity") return n == "antigravity";
    return false;
  }

  private static string FindVendorWindow(string vendor, long excludeHwnd) {
    IntPtr bestHwnd = IntPtr.Zero;
    long bestScore = -1;
    string bestTitle = "";

    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (h.ToInt64() == excludeHwnd) return true;
      if (!IsWindowVisible(h)) return true;

      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (pid == 0) return true;

      string procName = "";
      try {
        procName = Process.GetProcessById((int)pid).ProcessName;
      } catch { return true; }

      if (!MatchesVendor(procName, vendor)) return true;

      var sb = new StringBuilder(256);
      GetWindowText(h, sb, 256);
      string title = sb.ToString().Trim();
      if (string.IsNullOrEmpty(title)) return true;

      RECT r;
      GetWindowRect(h, out r);
      int w = Math.Max(0, r.R - r.L);
      int hgt = Math.Max(0, r.B - r.T);
      bool iconic = IsIconic(h);

      long score = iconic ? 1000 : ((long)w * (long)hgt);
      if (!iconic && (w < 260 || hgt < 180)) return true;

      if (score > bestScore) {
        bestScore = score;
        bestHwnd = h;
        bestTitle = title.Replace("\\t", " ").Replace("\\r", " ").Replace("\\n", " ");
      }
      return true;
    }, IntPtr.Zero);

    if (bestHwnd == IntPtr.Zero) return "NONE";
    return "OK\\t" + bestHwnd.ToInt64().ToString() + "\\t" + bestTitle;
  }

  private static void PositionFlush(IntPtr target, IntPtr zAfter, int x, int y, int w, int h, bool activate) {
    if (IsIconic(target) || IsZoomed(target)) {
      ShowWindow(target, SW_RESTORE);
    }

    int padL = 0, padT = 0, padR = 0, padB = 0;
    RECT winRect, frameRect;
    if (GetWindowRect(target, out winRect) &&
        DwmGetWindowAttribute(target, DWMWA_EXTENDED_FRAME_BOUNDS, out frameRect, Marshal.SizeOf(typeof(RECT))) == 0) {
      padL = Math.Max(0, Math.Min(16, frameRect.L - winRect.L));
      padT = Math.Max(0, Math.Min(16, frameRect.T - winRect.T));
      padR = Math.Max(0, Math.Min(16, winRect.R - frameRect.R));
      padB = Math.Max(0, Math.Min(16, winRect.B - frameRect.B));
    }

    int adjX = x - padL;
    int adjY = y - padT;
    int adjW = Math.Max(260, w + padL + padR);
    int adjH = Math.Max(180, h + padT + padB);

    uint flags = SWP_SHOWWINDOW | (activate ? 0u : SWP_NOACTIVATE);
    SetWindowPos(target, zAfter, adjX, adjY, adjW, adjH, flags);
    if (activate) {
      SetForegroundWindow(target);
    }
  }

  private static void ReleaseOwner(long hwndVal, bool restoreRect) {
    IntPtr target = new IntPtr(hwndVal);
    ownedWindows.Remove(hwndVal);
    if (!IsWindow(target)) return;
    SetOwner(target, IntPtr.Zero);
    ShowWindow(target, SW_SHOW);
    if (restoreRect && savedRects.ContainsKey(hwndVal)) {
      RECT r = savedRects[hwndVal];
      savedRects.Remove(hwndVal);
      int w = Math.Max(600, r.R - r.L);
      int h = Math.Max(420, r.B - r.T);
      SetWindowPos(target, HWND_TOP, r.L, r.T, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE);
    }
  }

  private static string SelectChatByTitle(IntPtr target, string queryTitle) {
    if (!IsWindow(target)) return "ERR\\tWINDOW_GONE";
    string normQuery = (queryTitle ?? "").Trim().ToLowerInvariant();
    if (normQuery.Length < 2) return "NOT_FOUND";

    try {
      AutomationElement root = AutomationElement.FromHandle(target);
      if (root == null) return "NOT_FOUND";

      RECT winRect;
      GetWindowRect(target, out winRect);
      double sidebarCutoff = winRect.L + Math.Max(320.0, (winRect.R - winRect.L) * 0.45);

      AutomationElementCollection all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
      AutomationElement bestEl = null;
      int bestScore = -1;

      int count = Math.Min(all.Count, 2500);
      for (int i = 0; i < count; i++) {
        AutomationElement el = null;
        string name = "";
        ControlType ct = null;
        Rect br = Rect.Empty;
        try {
          el = all[i];
          name = (el.Current.Name ?? "").Trim();
          if (string.IsNullOrEmpty(name)) continue;
          ct = el.Current.ControlType;
          br = el.Current.BoundingRectangle;
        } catch { continue; }

        string normName = name.ToLowerInvariant();
        int score = 0;
        if (normName == normQuery) {
          score = 120;
        } else if (normQuery.Length >= 5 && normName.StartsWith(normQuery)) {
          score = 95;
        } else if (normName.Length >= 5 && normQuery.StartsWith(normName)) {
          // Handles sidebar ellipsis truncation
          score = 85;
        } else if (normQuery.Length >= 6 && normName.Contains(normQuery)) {
          score = 70;
        } else {
          continue;
        }

        // Strongly prefer items inside the left conversation sidebar
        if (!br.IsEmpty && br.Width > 5 && br.Height > 5) {
          if (br.Left <= sidebarCutoff) score += 45;
          if (br.Height <= 80) score += 15;
        }

        // Prefer interactive controls
        if (ct == ControlType.Button || ct == ControlType.ListItem || ct == ControlType.TreeItem ||
            ct == ControlType.MenuItem || ct == ControlType.Hyperlink || ct == ControlType.TabItem) {
          score += 30;
        } else if (ct == ControlType.Text) {
          score += 10;
        }

        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }

      if (bestEl == null) return "NOT_FOUND";

      // Scroll into view if supported
      try {
        object scrollObj;
        if (bestEl.TryGetCurrentPattern(ScrollItemPattern.Pattern, out scrollObj)) {
          ((ScrollItemPattern)scrollObj).ScrollIntoView();
          System.Threading.Thread.Sleep(60);
        }
      } catch {}

      // Walk up slightly if bestEl is a Text child inside a clickable Button/ListItem
      AutomationElement actionEl = bestEl;
      try {
        TreeWalker walker = TreeWalker.ControlViewWalker;
        AutomationElement cur = bestEl;
        for (int depth = 0; depth < 3 && cur != null; depth++) {
          object pObj;
          if (cur.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pObj) ||
              cur.TryGetCurrentPattern(InvokePattern.Pattern, out pObj)) {
            actionEl = cur;
            break;
          }
          cur = walker.GetParent(cur);
        }
      } catch {}

      // 1. Try SelectionItemPattern
      try {
        object selObj;
        if (actionEl.TryGetCurrentPattern(SelectionItemPattern.Pattern, out selObj)) {
          ((SelectionItemPattern)selObj).Select();
          return "OK\\tSELECTED";
        }
      } catch {}

      // 2. Try InvokePattern
      try {
        object invObj;
        if (actionEl.TryGetCurrentPattern(InvokePattern.Pattern, out invObj)) {
          ((InvokePattern)invObj).Invoke();
          return "OK\\tINVOKED";
        }
      } catch {}

      // 3. Fallback: click element center inside the docked window and restore cursor
      try {
        Rect rect = actionEl.Current.BoundingRectangle;
        if (!rect.IsEmpty && rect.Width > 2 && rect.Height > 2) {
          int cx = (int)(rect.Left + rect.Width / 2.0);
          int cy = (int)(rect.Top + rect.Height / 2.0);
          SetForegroundWindow(target);
          System.Threading.Thread.Sleep(40);
          POINT prev;
          bool hadPrev = GetCursorPos(out prev);
          SetCursorPos(cx, cy);
          mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
          mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
          if (hadPrev) {
            System.Threading.Thread.Sleep(20);
            SetCursorPos(prev.X, prev.Y);
          }
          return "OK\\tCLICKED";
        }
      } catch {}

      return "NOT_FOUND";
    } catch (Exception ex) {
      return "ERR\\t" + ex.Message.Replace("\\r", " ").Replace("\\n", " ");
    }
  }

  public static void RunLoop() {
    Console.WriteLine("READY");
    Console.Out.Flush();

    string line;
    while ((line = Console.In.ReadLine()) != null) {
      string trimmed = line.Trim();
      if (string.IsNullOrEmpty(trimmed)) continue;
      string[] parts = trimmed.Split('\\t');
      string cmd = parts[0];

      try {
        if (cmd == "FIND" && parts.Length >= 3) {
          string vendor = parts[1];
          long excludeHwnd = long.Parse(parts[2]);
          Console.WriteLine(FindVendorWindow(vendor, excludeHwnd));
        } else if (cmd == "DOCK" && parts.Length >= 8) {
          long targetVal = long.Parse(parts[1]);
          long ownerVal = long.Parse(parts[2]);
          int x = int.Parse(parts[3]);
          int y = int.Parse(parts[4]);
          int w = int.Parse(parts[5]);
          int h = int.Parse(parts[6]);
          bool activate = parts[7] == "1";

          IntPtr target = new IntPtr(targetVal);
          IntPtr owner = new IntPtr(ownerVal);
          if (!IsWindow(target)) {
            Console.WriteLine("ERR\\tWINDOW_GONE");
          } else {
            if (!savedRects.ContainsKey(targetVal)) {
              RECT orig;
              if (GetWindowRect(target, out orig) && (orig.R - orig.L) > 200 && (orig.B - orig.T) > 200) {
                savedRects[targetVal] = orig;
              }
            }
            SetOwner(target, owner);
            ownedWindows.Add(targetVal);
            PositionFlush(target, HWND_TOP, x, y, w, h, activate);
            Console.WriteLine("OK");
          }
        } else if (cmd == "MOVE" && parts.Length >= 6) {
          long targetVal = long.Parse(parts[1]);
          int x = int.Parse(parts[2]);
          int y = int.Parse(parts[3]);
          int w = int.Parse(parts[4]);
          int h = int.Parse(parts[5]);
          IntPtr target = new IntPtr(targetVal);
          if (!IsWindow(target)) {
            Console.WriteLine("ERR\\tWINDOW_GONE");
          } else {
            PositionFlush(target, HWND_TOP, x, y, w, h, false);
            Console.WriteLine("OK");
          }
        } else if (cmd == "PARK" && parts.Length >= 3) {
          long targetVal = long.Parse(parts[1]);
          long ownerVal = long.Parse(parts[2]);
          IntPtr target = new IntPtr(targetVal);
          IntPtr owner = new IntPtr(ownerVal);
          ownedWindows.Remove(targetVal);
          if (IsWindow(target)) {
            SetOwner(target, IntPtr.Zero);
            if (IsWindow(owner)) {
              SetWindowPos(target, owner, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
          }
          Console.WriteLine("OK");
        } else if (cmd == "UNDOCK" && parts.Length >= 3) {
          long targetVal = long.Parse(parts[1]);
          bool restore = parts[2] == "1";
          ReleaseOwner(targetVal, restore);
          Console.WriteLine("OK");
        } else if (cmd == "SELECT_CHAT" && parts.Length >= 3) {
          long targetVal = long.Parse(parts[1]);
          string title = parts[2];
          Console.WriteLine(SelectChatByTitle(new IntPtr(targetVal), title));
        } else if (cmd == "QUIT") {
          var copy = new List<long>(ownedWindows);
          foreach (long h in copy) ReleaseOwner(h, false);
          Console.WriteLine("BYE");
          Console.Out.Flush();
          break;
        } else {
          Console.WriteLine("ERR\\tUNKNOWN_CMD");
        }
      } catch (Exception ex) {
        Console.WriteLine("ERR\\t" + ex.Message.Replace("\\r", " ").Replace("\\n", " "));
      }
      Console.Out.Flush();
    }
  }
}
'@
Add-Type -ReferencedAssemblies WindowsBase, UIAutomationClient, UIAutomationTypes -TypeDefinition $code
[OmniToolWinDock]::RunLoop()
`;

export class DesktopDockManager {
  private mainWindow: BrowserWindow;
  private helper: ChildProcessWithoutNullStreams | null = null;
  private helperReadyPromise: Promise<void> | null = null;
  private lineBuffer = '';
  private queue: PendingCommand[] = [];

  private activeVendor: VendorId | null = null;
  private dockedHwnd: string | null = null;
  private dockedTitle: string | null = null;
  private lastSlotBounds: EmbedBoundsPayload = { x: 0, y: 0, width: 0, height: 0, visible: false };
  private isParked = false;
  private needsReown = false;
  private moveTimer: NodeJS.Timeout | null = null;
  private statusListeners = new Set<(status: DockStatus) => void>();

  constructor(mainWindow: BrowserWindow) {
    this.mainWindow = mainWindow;
    this.bindWindowEvents();
  }

  public onStatusChange(cb: (status: DockStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  private emitStatus(message?: string): void {
    const status = this.getStatus(message);
    for (const cb of this.statusListeners) {
      try {
        cb(status);
      } catch {}
    }
  }

  public getStatus(overrideMessage?: string): DockStatus {
    return {
      vendor: this.activeVendor,
      attached: Boolean(this.dockedHwnd && !this.isParked),
      windowTitle: this.dockedTitle,
      message:
        overrideMessage ||
        (this.dockedHwnd
          ? this.isParked
            ? `${this.formatVendor(this.activeVendor)} parked behind OmniTool`
            : `Docked native ${this.formatVendor(this.activeVendor)} (${this.dockedTitle || 'Window'})`
          : 'Select Claude, Codex, or Antigravity to dock its installed desktop app here.')
    };
  }

  private formatVendor(v: VendorId | null): string {
    if (v === 'claude') return 'Claude Desktop';
    if (v === 'codex') return 'Codex Desktop';
    if (v === 'antigravity') return 'Antigravity Desktop';
    return 'Desktop App';
  }

  private getMainHwndString(): string {
    try {
      const buf = this.mainWindow.getNativeWindowHandle();
      if (buf.length >= 8) return buf.readBigUInt64LE(0).toString();
      if (buf.length >= 4) return buf.readUInt32LE(0).toString();
    } catch {}
    return '0';
  }

  private bindWindowEvents(): void {
    const scheduleSync = () => {
      if (!this.dockedHwnd || !this.lastSlotBounds.visible || this.isParked) return;
      if (this.moveTimer) clearTimeout(this.moveTimer);
      this.moveTimer = setTimeout(() => {
        this.moveTimer = null;
        void this.syncDockedPosition(false);
      }, 16);
    };

    this.mainWindow.on('move', scheduleSync);
    this.mainWindow.on('resize', scheduleSync);
    this.mainWindow.on('maximize', () => setTimeout(scheduleSync, 60));
    this.mainWindow.on('unmaximize', () => setTimeout(scheduleSync, 60));
    this.mainWindow.on('restore', () => {
      if (this.dockedHwnd && this.lastSlotBounds.visible) {
        setTimeout(() => void this.syncDockedPosition(false), 120);
      }
    });
  }

  private ensureHelper(): Promise<void> {
    if (process.platform !== 'win32') {
      return Promise.reject(new Error('Native desktop window docking is currently supported on Windows.'));
    }
    if (this.helperReadyPromise && this.helper && !this.helper.killed) {
      return this.helperReadyPromise;
    }

    this.helperReadyPromise = new Promise<void>((resolve, reject) => {
      const proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
        {
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true
        }
      );
      this.helper = proc;
      let ready = false;

      const onData = (chunk: Buffer) => {
        this.lineBuffer += chunk.toString('utf8');
        let idx = this.lineBuffer.indexOf('\n');
        while (idx !== -1) {
          const line = this.lineBuffer.slice(0, idx).replace(/\r$/, '');
          this.lineBuffer = this.lineBuffer.slice(idx + 1);

          if (!ready) {
            if (line.trim() === 'READY') {
              ready = true;
              resolve();
            }
          } else {
            const pending = this.queue.shift();
            pending?.resolve(line);
          }
          idx = this.lineBuffer.indexOf('\n');
        }
      };

      proc.stdout.on('data', onData);
      proc.on('error', (err) => {
        if (!ready) reject(err);
        this.resetHelper(err);
      });
      proc.on('exit', () => {
        if (!ready) reject(new Error('Desktop dock helper exited before READY'));
        this.resetHelper(new Error('Desktop dock helper exited'));
      });

      proc.stdin.write(WIN32_HELPER_SCRIPT + '\n');
    });

    return this.helperReadyPromise;
  }

  private resetHelper(err: Error): void {
    this.helper = null;
    this.helperReadyPromise = null;
    while (this.queue.length > 0) {
      this.queue.shift()?.reject(err);
    }
  }

  private async sendCommand(cmdLine: string): Promise<string> {
    await this.ensureHelper();
    if (!this.helper || this.helper.killed) {
      throw new Error('Desktop dock helper not available');
    }
    return new Promise<string>((resolve, reject) => {
      this.queue.push({ resolve, reject });
      this.helper!.stdin.write(cmdLine + '\n');
    });
  }

  private computePhysicalSlotRect(): { x: number; y: number; width: number; height: number } | null {
    if (this.mainWindow.isDestroyed() || this.mainWindow.isMinimized()) return null;
    const slot = this.lastSlotBounds;
    if (!slot.visible || slot.width < 120 || slot.height < 120) return null;

    const content = this.mainWindow.getContentBounds();
    const dipRect = {
      x: Math.round(content.x + slot.x),
      y: Math.round(content.y + slot.y),
      width: Math.round(slot.width),
      height: Math.round(slot.height)
    };
    const phys = screen.dipToScreenRect(this.mainWindow, dipRect);
    return {
      x: Math.round(phys.x),
      y: Math.round(phys.y),
      width: Math.round(phys.width),
      height: Math.round(phys.height)
    };
  }

  public async dockVendor(vendor: VendorId, retries = 10, delayMs = 450): Promise<DockStatus> {
    if (process.platform !== 'win32') {
      return this.getStatus('Desktop window docking is only available on Windows.');
    }

    // If switching away from another docked vendor, park the previous window cleanly behind OmniTool
    if (this.dockedHwnd && this.activeVendor && this.activeVendor !== vendor) {
      try {
        await this.sendCommand(`PARK\t${this.dockedHwnd}\t${this.getMainHwndString()}`);
      } catch {}
      this.dockedHwnd = null;
      this.dockedTitle = null;
    }

    this.activeVendor = vendor;
    const ownerHwnd = this.getMainHwndString();

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await this.sendCommand(`FIND\t${vendor}\t${ownerHwnd}`);
        if (res.startsWith('OK\t')) {
          const [, hwnd, ...titleParts] = res.split('\t');
          this.dockedHwnd = hwnd;
          this.dockedTitle = titleParts.join('\t') || this.formatVendor(vendor);
          this.isParked = false;

          const rect = this.computePhysicalSlotRect();
          if (rect) {
            await this.sendCommand(
              `DOCK\t${hwnd}\t${ownerHwnd}\t${rect.x}\t${rect.y}\t${rect.width}\t${rect.height}\t1`
            );
            this.needsReown = false;
          } else {
            this.needsReown = true;
          }
          const status = this.getStatus(`Docked ${this.formatVendor(vendor)} inside OmniTool split view.`);
          this.emitStatus(status.message);
          return status;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const status = this.getStatus(`Could not dock ${this.formatVendor(vendor)}: ${msg}`);
        this.emitStatus(status.message);
        return status;
      }

      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }

    this.dockedHwnd = null;
    this.dockedTitle = null;
    const status = this.getStatus(
      `${this.formatVendor(vendor)} window not found yet. Open it first or click Launch & Dock.`
    );
    this.emitStatus(status.message);
    return status;
  }

  public async applyBounds(bounds: EmbedBoundsPayload): Promise<void> {
    this.lastSlotBounds = bounds;
    if (process.platform !== 'win32') return;

    if (!bounds.visible || bounds.width < 120 || bounds.height < 120) {
      if (this.dockedHwnd && !this.isParked) {
        this.isParked = true;
        this.needsReown = true;
        try {
          await this.sendCommand(`PARK\t${this.dockedHwnd}\t${this.getMainHwndString()}`);
        } catch {}
        this.emitStatus();
      }
      return;
    }

    if (this.dockedHwnd) {
      const shouldReown = this.isParked || this.needsReown;
      this.isParked = false;
      await this.syncDockedPosition(shouldReown);
    } else if (this.activeVendor) {
      await this.dockVendor(this.activeVendor, 0, 0);
    }
  }

  private async syncDockedPosition(reown: boolean): Promise<void> {
    if (!this.dockedHwnd) return;
    const rect = this.computePhysicalSlotRect();
    if (!rect) return;

    try {
      const res = reown
        ? await this.sendCommand(
            `DOCK\t${this.dockedHwnd}\t${this.getMainHwndString()}\t${rect.x}\t${rect.y}\t${rect.width}\t${rect.height}\t0`
          )
        : await this.sendCommand(
            `MOVE\t${this.dockedHwnd}\t${rect.x}\t${rect.y}\t${rect.width}\t${rect.height}`
          );
      if (res.includes('WINDOW_GONE')) {
        this.dockedHwnd = null;
        this.dockedTitle = null;
        this.emitStatus(`${this.formatVendor(this.activeVendor)} window was closed.`);
      } else if (reown && res === 'OK') {
        this.needsReown = false;
      }
    } catch {}
  }

  public async selectChatByTitle(title: string): Promise<boolean> {
    if (process.platform !== 'win32' || !this.dockedHwnd) return false;
    const cleaned = (title || '').replace(/[\t\r\n]+/g, ' ').trim();
    if (!cleaned || cleaned.length < 2) return false;
    try {
      // Give the docked window a brief moment to paint/focus before querying UIA
      await new Promise((r) => setTimeout(r, 140));
      const res = await this.sendCommand(`SELECT_CHAT\t${this.dockedHwnd}\t${cleaned}`);
      return res.startsWith('OK\t');
    } catch {
      return false;
    }
  }

  public async undock(restoreRect = true): Promise<DockStatus> {
    if (this.dockedHwnd) {
      const hwnd = this.dockedHwnd;
      this.dockedHwnd = null;
      this.dockedTitle = null;
      this.isParked = false;
      try {
        await this.sendCommand(`UNDOCK\t${hwnd}\t${restoreRect ? '1' : '0'}`);
      } catch {}
    }
    const prev = this.activeVendor;
    this.activeVendor = null;
    const status = this.getStatus(
      prev ? `Popped out ${this.formatVendor(prev)} to its own window.` : 'No desktop app currently docked.'
    );
    this.emitStatus(status.message);
    return status;
  }

  public destroy(): void {
    if (this.moveTimer) {
      clearTimeout(this.moveTimer);
      this.moveTimer = null;
    }
    if (this.helper && !this.helper.killed) {
      try {
        this.helper.stdin.write('QUIT\n');
        this.helper.stdin.end();
      } catch {}
      const proc = this.helper;
      setTimeout(() => {
        try {
          if (!proc.killed) proc.kill();
        } catch {}
      }, 600);
    }
    this.dockedHwnd = null;
    this.dockedTitle = null;
    this.activeVendor = null;
  }
}
