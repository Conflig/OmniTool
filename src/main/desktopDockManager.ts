import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { BrowserWindow, screen } from 'electron';
import type { DockStatus, EmbedBoundsPayload, VendorId } from '../shared/types';
import { stripExtendedWinPrefix } from './projectPaths';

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
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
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
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, string lParam);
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
  private const byte VK_ESCAPE = 0x1B;
  private const uint KEYEVENTF_KEYUP = 0x0002;
  private const uint WM_SETTEXT = 0x000C;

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

  private static string SanitizeWinPath(string rawPath) {
    string p = (rawPath ?? "").Trim().Trim('"');
    if (p.StartsWith("\\\\\\\\?\\\\UNC\\\\", StringComparison.OrdinalIgnoreCase)) {
      p = "\\\\\\\\" + p.Substring(8);
    } else if (p.StartsWith("\\\\\\\\?\\\\", StringComparison.OrdinalIgnoreCase)) {
      p = p.Substring(4);
    }
    while (p.StartsWith("\\\\\\\\") && p.Length >= 4 && char.IsLetter(p[2]) && p[3] == ':') {
      p = p.Substring(2);
    }
    while (p.StartsWith("\\\\") && p.Length >= 3 && char.IsLetter(p[1]) && p[2] == ':') {
      p = p.Substring(1);
    }
    return p;
  }

  private static void SendEscape(IntPtr targetWin) {
    try {
      SetForegroundWindow(targetWin);
      System.Threading.Thread.Sleep(25);
      keybd_event(VK_ESCAPE, 0, 0, UIntPtr.Zero);
      keybd_event(VK_ESCAPE, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
      System.Threading.Thread.Sleep(140);
    } catch {}
  }

  private static string StripAgyMenuSuffix(string lowerName) {
    string s = (lowerName ?? "").Trim();
    if (s.EndsWith(" project settings", StringComparison.Ordinal)) {
      s = s.Substring(0, s.Length - " project settings".Length).Trim();
    }
    return s;
  }

  private static bool IsSidebarUtilityLabel(string normName) {
    return normName == "new conversation" ||
           normName == "+ new conversation" ||
           normName == "automations" ||
           normName == "plugins" ||
           normName == "settings" ||
           normName == "archive conversation" ||
           normName == "more options" ||
           normName == "more actions" ||
           normName == "create new project" ||
           normName == "customize sidebar" ||
           normName == "running" ||
           normName == "idle" ||
           normName == "application menu" ||
           normName == "toggle sidebar" ||
           normName == "toggle side panel" ||
           normName == "toggle overview panel" ||
           normName == "go back" ||
           normName == "go forward" ||
           normName == "search conversations";
  }

  private static AutomationElement FindBestChatInSidebar(AutomationElement root, double sidebarCutoff, string normQuery, bool allowUtility) {
    AutomationElementCollection all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
    AutomationElement bestEl = null;
    int bestScore = -1;
    int count = Math.Min(all.Count, 2600);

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
      if (!allowUtility && IsSidebarUtilityLabel(normName)) continue;
      if (normName.StartsWith("conversation: ") || normName.StartsWith("project: ")) continue;

      int score = 0;
      if (normName == normQuery) {
        score = 130;
      } else if (normQuery.Length >= 5 && normName.StartsWith(normQuery)) {
        score = 98;
      } else if (normName.Length >= 8 && normQuery.StartsWith(normName)) {
        score = 88;
      } else if (normQuery.Length >= 6 && normName.Contains(normQuery)) {
        score = 72;
      } else {
        continue;
      }

      if (!br.IsEmpty && br.Width > 5 && br.Height > 5) {
        if (br.Left <= sidebarCutoff) score += 50;
        else if (!allowUtility) score -= 40;
        if (br.Height <= 80) score += 15;
      }

      if (ct == ControlType.Hyperlink || ct == ControlType.Button || ct == ControlType.ListItem ||
          ct == ControlType.TreeItem || ct == ControlType.MenuItem || ct == ControlType.TabItem) {
        score += 35;
      } else if (ct == ControlType.Text) {
        score += 10;
      }

      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }
    return bestScore >= 70 ? bestEl : null;
  }

  private static string SelectChatByTitle(IntPtr target, string queryTitle, string projectHint) {
    if (!IsWindow(target)) return "ERR\\tWINDOW_GONE";
    string normQuery = (queryTitle ?? "").Trim().ToLowerInvariant();
    string normProj = (projectHint ?? "").Trim().ToLowerInvariant();
    if (normQuery.Length < 2) return "NOT_FOUND";

    try {
      AutomationElement root = AutomationElement.FromHandle(target);
      if (root == null) return "NOT_FOUND";

      bool isNewConvoCmd = normQuery == "new conversation" || normQuery == "+ new conversation";

      if (!isNewConvoCmd) {
        try {
          AutomationElementCollection curEls = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
          int curCount = Math.Min(curEls.Count, 400);
          string activeConvo = "";
          string activeProj = "";
          for (int i = 0; i < curCount; i++) {
            try {
              string nm = (curEls[i].Current.Name ?? "").Trim();
              if (nm.StartsWith("Conversation: ", StringComparison.OrdinalIgnoreCase)) {
                activeConvo = nm.Substring("Conversation: ".Length).Trim().ToLowerInvariant();
              } else if (nm.StartsWith("Project: ", StringComparison.OrdinalIgnoreCase)) {
                activeProj = nm.Substring("Project: ".Length).Trim().ToLowerInvariant();
              }
            } catch {}
          }
          if (!string.IsNullOrEmpty(activeConvo) &&
              (activeConvo == normQuery || (normQuery.Length >= 12 && activeConvo.StartsWith(normQuery))) &&
              (string.IsNullOrEmpty(normProj) || string.IsNullOrEmpty(activeProj) || activeProj == normProj || activeProj.Contains(normProj))) {
            return "OK\\tALREADY_OPEN";
          }
        } catch {}
      }

      RECT winRect;
      GetWindowRect(target, out winRect);
      double sidebarCutoff = winRect.L + Math.Max(300.0, (winRect.R - winRect.L) * 0.42);

      AutomationElement bestEl = FindBestChatInSidebar(root, sidebarCutoff, normQuery, isNewConvoCmd);

      if (bestEl == null && !isNewConvoCmd && !string.IsNullOrEmpty(normProj)) {
        AutomationElement projGroupBtn = FindBestChatInSidebar(root, sidebarCutoff, normProj, false);
        if (projGroupBtn != null && projGroupBtn.Current.ControlType == ControlType.Button) {
          ClickElement(target, projGroupBtn);
          System.Threading.Thread.Sleep(220);
          bestEl = FindBestChatInSidebar(root, sidebarCutoff, normQuery, false);
        }
      }

      if (bestEl != null) {
        if (ClickElement(target, bestEl)) return "OK\\tSIDEBAR";
      }

      if (!isNewConvoCmd && normQuery.Length >= 3) {
        AutomationElement searchBtn = null;
        AutomationElementCollection all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
        for (int i = 0; i < Math.Min(all.Count, 500); i++) {
          try {
            string nm = (all[i].Current.Name ?? "").Trim();
            if (nm.Equals("Search Conversations", StringComparison.OrdinalIgnoreCase) &&
                all[i].Current.ControlType == ControlType.Button) {
              searchBtn = all[i];
              break;
            }
          } catch {}
        }

        if (searchBtn != null && ClickElement(target, searchBtn)) {
          System.Threading.Thread.Sleep(280);
          AutomationElementCollection sEls = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
          AutomationElement searchInput = null;
          for (int i = 0; i < sEls.Count; i++) {
            try {
              ControlType ct = sEls[i].Current.ControlType;
              string nm = (sEls[i].Current.Name ?? "").Trim();
              if ((ct == ControlType.ComboBox || ct == ControlType.Edit) &&
                  nm.IndexOf("Search", StringComparison.OrdinalIgnoreCase) >= 0) {
                searchInput = sEls[i];
                break;
              }
            } catch {}
          }

          if (searchInput != null) {
            try {
              object valObj;
              if (searchInput.TryGetCurrentPattern(ValuePattern.Pattern, out valObj)) {
                ((ValuePattern)valObj).SetValue(queryTitle);
                System.Threading.Thread.Sleep(240);
              }
            } catch {}

            sEls = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
            AutomationElement bestResult = null;
            int bestResScore = -1;
            for (int i = 0; i < sEls.Count; i++) {
              try {
                AutomationElement item = sEls[i];
                if (item.Current.ControlType != ControlType.ListItem) continue;
                string nm = (item.Current.Name ?? "").Trim();
                if (string.IsNullOrEmpty(nm)) continue;
                string lower = nm.ToLowerInvariant();
                int sc = 0;
                if (lower == normQuery || lower.StartsWith(normQuery + " ")) sc = 150;
                else if (lower.StartsWith(normQuery)) sc = 130;
                else if (normQuery.Length >= 5 && lower.Contains(normQuery)) sc = 95;
                else continue;

                if (!string.IsNullOrEmpty(normProj) && lower.Contains(normProj)) sc += 45;
                if (sc > bestResScore) {
                  bestResScore = sc;
                  bestResult = item;
                }
              } catch {}
            }

            if (bestResult != null && ClickElement(target, bestResult)) {
              return "OK\\tSEARCH_SELECTED";
            }
          }

          SendEscape(target);
          SendEscape(target);
        }
      }

      return "NOT_FOUND";
    } catch (Exception ex) {
      return "ERR\\t" + ex.Message.Replace("\\r", " ").Replace("\\n", " ");
    }
  }

  private static bool ClickElement(IntPtr targetWin, AutomationElement el) {
    if (el == null) return false;
    try {
      object scrollObj;
      if (el.TryGetCurrentPattern(ScrollItemPattern.Pattern, out scrollObj)) {
        ((ScrollItemPattern)scrollObj).ScrollIntoView();
        System.Threading.Thread.Sleep(50);
      }
    } catch {}

    AutomationElement actionEl = el;
    try {
      TreeWalker walker = TreeWalker.ControlViewWalker;
      AutomationElement cur = el;
      for (int depth = 0; depth < 3 && cur != null; depth++) {
        ControlType ct = cur.Current.ControlType;
        if (depth > 0 && (ct == ControlType.Menu || ct == ControlType.List || ct == ControlType.Window || ct == ControlType.Document)) {
          break;
        }
        object pObj;
        if (cur.TryGetCurrentPattern(InvokePattern.Pattern, out pObj) ||
            cur.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pObj)) {
          actionEl = cur;
          break;
        }
        cur = walker.GetParent(cur);
      }
    } catch {}

    try {
      object invObj;
      if (actionEl.TryGetCurrentPattern(InvokePattern.Pattern, out invObj)) {
        ((InvokePattern)invObj).Invoke();
        return true;
      }
    } catch {}

    try {
      object expObj;
      if (actionEl.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out expObj)) {
        ((ExpandCollapsePattern)expObj).Expand();
        return true;
      }
    } catch {}

    try {
      object selObj;
      if (actionEl.TryGetCurrentPattern(SelectionItemPattern.Pattern, out selObj)) {
        ((SelectionItemPattern)selObj).Select();
        return true;
      }
    } catch {}

    try {
      Rect rect = actionEl.Current.BoundingRectangle;
      if (!rect.IsEmpty && rect.Width > 2 && rect.Height > 2) {
        double offsetX = rect.Width > 110 ? Math.Min(72.0, rect.Width * 0.35) : (rect.Width / 2.0);
        int cx = (int)(rect.Left + offsetX);
        int cy = (int)(rect.Top + rect.Height / 2.0);
        SetForegroundWindow(targetWin);
        System.Threading.Thread.Sleep(40);
        POINT prev;
        bool hadPrev = GetCursorPos(out prev);
        SetCursorPos(cx, cy);
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        if (hadPrev) {
          System.Threading.Thread.Sleep(25);
          SetCursorPos(prev.X, prev.Y);
        }
        return true;
      }
    } catch {}
    return false;
  }

  private static bool MouseClickElement(IntPtr targetWin, AutomationElement el) {
    if (el == null) return false;
    try {
      Rect rect = el.Current.BoundingRectangle;
      if (!rect.IsEmpty && rect.Width > 2 && rect.Height > 2) {
        int cx = (int)(rect.Left + rect.Width / 2.0);
        int cy = (int)(rect.Top + rect.Height / 2.0);
        SetForegroundWindow(targetWin);
        System.Threading.Thread.Sleep(35);
        POINT prev;
        bool hadPrev = GetCursorPos(out prev);
        SetCursorPos(cx, cy);
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        if (hadPrev) {
          System.Threading.Thread.Sleep(25);
          SetCursorPos(prev.X, prev.Y);
        }
        return true;
      }
    } catch {}
    return false;
  }

  private static string EnsureAntigravityTurboPreset(IntPtr target, AutomationElement root) {
    if (root == null) return "TURBO_NO_ROOT";
    try {
      AutomationElementCollection all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
      AutomationElement permBtn = null;
      int count = Math.Min(all.Count, 2500);
      for (int i = 0; i < count; i++) {
        try {
          AutomationElement el = all[i];
          ControlType ct = el.Current.ControlType;
          if (ct != ControlType.Button && ct != ControlType.ComboBox) continue;
          string nm = (el.Current.Name ?? "").Trim();
          if (nm.StartsWith("Agent permissions preset", StringComparison.OrdinalIgnoreCase) &&
              nm.IndexOf("cannot be changed", StringComparison.OrdinalIgnoreCase) < 0) {
            permBtn = el;
            break;
          }
        } catch {}
      }

      if (permBtn == null) return "TURBO_BTN_NOT_FOUND";

      string rawName = (permBtn.Current.Name ?? "").Trim();
      int curIdx = rawName.IndexOf("current:", StringComparison.OrdinalIgnoreCase);
      string curVal = (curIdx >= 0 ? rawName.Substring(curIdx + "current:".Length) : "").Trim();
      if (curVal.StartsWith("Turbo", StringComparison.OrdinalIgnoreCase)) {
        return "TURBO_ALREADY";
      }

      if (!MouseClickElement(target, permBtn)) return "TURBO_OPEN_FAILED";
      System.Threading.Thread.Sleep(260);

      AutomationElementCollection menuEls = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
      AutomationElement turboItem = null;
      int mCount = Math.Min(menuEls.Count, 2500);
      for (int i = 0; i < mCount; i++) {
        try {
          AutomationElement el = menuEls[i];
          if (el == permBtn) continue;
          ControlType ct = el.Current.ControlType;
          if (ct != ControlType.MenuItem && ct != ControlType.ListItem && ct != ControlType.Button) continue;
          string nm = (el.Current.Name ?? "").Trim();
          if (nm.StartsWith("Turbo", StringComparison.OrdinalIgnoreCase)) {
            turboItem = el;
            break;
          }
        } catch {}
      }

      if (turboItem != null) {
        if (MouseClickElement(target, turboItem) || ClickElement(target, turboItem)) {
          System.Threading.Thread.Sleep(120);
          return "TURBO_SET";
        }
      }

      SendEscape(target);
      return "TURBO_NOT_FOUND";
    } catch {
      return "TURBO_ERR";
    }
  }

  private static IntPtr FindFolderPickerDialog(uint ownerPid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var cls = new StringBuilder(64);
      GetClassName(h, cls, 64);
      if (cls.ToString() != "#32770") return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (pid == ownerPid) {
        found = h;
        return false;
      }
      try {
        string pname = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();
        if (pname == "antigravity") {
          found = h;
          return false;
        }
      } catch {}
      return true;
    }, IntPtr.Zero);
    return found;
  }

  private static void ScanProjectMenu(
    AutomationElement root,
    AutomationElement projectBtn,
    string normProj,
    string normFolder,
    string normPath,
    out AutomationElement bestMatch,
    out int bestScore,
    out AutomationElement openFolderItem,
    out AutomationElement searchProjectsEdit
  ) {
    bestMatch = null;
    bestScore = -1;
    openFolderItem = null;
    searchProjectsEdit = null;

    AutomationElementCollection afterAll = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
    int afterCount = Math.Min(afterAll.Count, 2800);

    for (int i = 0; i < afterCount; i++) {
      try {
        AutomationElement el = afterAll[i];
        if (el == projectBtn) continue;
        ControlType ct = el.Current.ControlType;
        string nm = (el.Current.Name ?? "").Trim();
        if (ct == ControlType.Edit && nm.Equals("Search Projects", StringComparison.OrdinalIgnoreCase)) {
          searchProjectsEdit = el;
          continue;
        }
        if (string.IsNullOrEmpty(nm)) continue;
        if (ct == ControlType.Button && nm.Equals("Project Settings", StringComparison.OrdinalIgnoreCase)) continue;

        Rect br = el.Current.BoundingRectangle;
        if (br.IsEmpty || br.Width < 10 || br.Height < 8) continue;

        string lower = nm.ToLowerInvariant();
        string itemLabel = StripAgyMenuSuffix(lower);

        if (openFolderItem == null &&
            (ct == ControlType.MenuItem || ct == ControlType.ListItem || ct == ControlType.Button) &&
            (itemLabel == "new project" ||
             itemLabel.Contains("open folder") ||
             itemLabel.Contains("open workspace") ||
             itemLabel.Contains("add project") ||
             itemLabel.Contains("open project") ||
             itemLabel.Contains("open local") ||
             itemLabel.Contains("select folder"))) {
          openFolderItem = el;
          continue;
        }

        if (itemLabel == "no project") continue;
        if (ct != ControlType.MenuItem && ct != ControlType.ListItem) continue;

        int sc = 0;
        if (!string.IsNullOrEmpty(normProj) && itemLabel == normProj) {
          sc = 200;
        } else if (!string.IsNullOrEmpty(normFolder) && itemLabel == normFolder) {
          sc = 190;
        } else if (itemLabel != "cli project" && (
            (!string.IsNullOrEmpty(normProj) && normProj.Length >= 3 && itemLabel.Contains(normProj)) ||
            (!string.IsNullOrEmpty(normFolder) && normFolder.Length >= 3 && itemLabel.Contains(normFolder)) ||
            (!string.IsNullOrEmpty(normPath) && itemLabel.Contains(normPath)))) {
          sc = 120;
        } else {
          continue;
        }

        if (sc > bestScore) {
          bestScore = sc;
          bestMatch = el;
        }
      } catch {}
    }
  }

  private static string SetAntigravityProject(IntPtr target, string projectPath, string projectName, bool forceTurbo) {
    if (!IsWindow(target)) return "ERR\\tWINDOW_GONE";
    string cleanPath = SanitizeWinPath(projectPath);
    string folderName = System.IO.Path.GetFileName(cleanPath.TrimEnd('\\\\', '/'));
    string normFolder = (folderName ?? "").ToLowerInvariant();
    string normProj = (projectName ?? "").Trim().ToLowerInvariant();
    string normPath = cleanPath.ToLowerInvariant();

    try {
      SetForegroundWindow(target);
      System.Threading.Thread.Sleep(60);

      // 1. Click "New Conversation" so the composer with "Select project, current: ..." is shown
      SelectChatByTitle(target, "New Conversation", "");
      System.Threading.Thread.Sleep(300);

      AutomationElement root = AutomationElement.FromHandle(target);
      if (root == null) return "ERR\\tNO_ROOT";

      // 2. Find Antigravity 2.x "Select project, current: ..." (or legacy "No Project" / button beside "Where the agent runs" / "This Computer")
      AutomationElementCollection all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
      AutomationElement thisCompEl = null;
      AutomationElement projectBtn = null;

      int count = Math.Min(all.Count, 2500);
      for (int i = 0; i < count; i++) {
        try {
          AutomationElement el = all[i];
          ControlType ct = el.Current.ControlType;
          if (ct != ControlType.Button && ct != ControlType.ComboBox) continue;
          string nm = (el.Current.Name ?? "").Trim();
          if (nm.StartsWith("Select project", StringComparison.OrdinalIgnoreCase) ||
              nm.Equals("No Project", StringComparison.OrdinalIgnoreCase) ||
              nm.StartsWith("No Project", StringComparison.OrdinalIgnoreCase)) {
            projectBtn = el;
          }
          if (nm.StartsWith("Where the agent runs", StringComparison.OrdinalIgnoreCase) ||
              nm.StartsWith("This Computer", StringComparison.OrdinalIgnoreCase)) {
            thisCompEl = el;
          }
        } catch {}
      }

      if (projectBtn == null && thisCompEl != null) {
        try {
          Rect tc = thisCompEl.Current.BoundingRectangle;
          double bestDx = 9999;
          for (int i = 0; i < count; i++) {
            try {
              AutomationElement el = all[i];
              if (el == thisCompEl) continue;
              ControlType ct = el.Current.ControlType;
              if (ct != ControlType.Button && ct != ControlType.ComboBox && ct != ControlType.MenuItem && ct != ControlType.Text) continue;
              string nm = (el.Current.Name ?? "").Trim();
              if (string.IsNullOrEmpty(nm) ||
                  nm.StartsWith("Where the agent runs", StringComparison.OrdinalIgnoreCase) ||
                  nm.StartsWith("This Computer", StringComparison.OrdinalIgnoreCase)) continue;
              Rect br = el.Current.BoundingRectangle;
              if (br.IsEmpty || br.Width < 20 || br.Height < 10 || br.Height > 60) continue;
              double dy = Math.Abs((br.Top + br.Height / 2.0) - (tc.Top + tc.Height / 2.0));
              double dx = br.Left - tc.Right;
              if (dy <= 22 && dx >= -6 && dx < 280 && dx < bestDx) {
                bestDx = dx;
                projectBtn = el;
              }
            } catch {}
          }
        } catch {}
      }

      if (projectBtn == null) return "NOT_FOUND\\tNO_PROJECT_DROPDOWN";

      // Check if the project picker is already set to this project/folder (parse after "current:" so "Select project" text never false-matches)
      try {
        string rawBtnName = (projectBtn.Current.Name ?? "").Trim();
        int curIdx = rawBtnName.IndexOf("current:", StringComparison.OrdinalIgnoreCase);
        string curProj = (curIdx >= 0 ? rawBtnName.Substring(curIdx + "current:".Length) : rawBtnName).Trim().ToLowerInvariant();
        curProj = StripAgyMenuSuffix(curProj);
        if (!string.IsNullOrEmpty(curProj) && curProj != "no project" && curProj != "select project") {
          if ((!string.IsNullOrEmpty(normProj) && curProj == normProj) ||
              (!string.IsNullOrEmpty(normFolder) && curProj == normFolder)) {
            if (forceTurbo) {
              string turboRes = EnsureAntigravityTurboPreset(target, root);
              return "OK\\tALREADY_SET\\t" + turboRes;
            }
            return "OK\\tALREADY_SET";
          }
        }
      } catch {}

      // 3. Open the Project dropdown
      if (!ClickElement(target, projectBtn)) return "ERR\\tCLICK_DROPDOWN_FAILED";
      System.Threading.Thread.Sleep(300);

      // 4. Search the opened menu for an existing project matching projectName / folderName / path
      AutomationElement existingMatch;
      int matchScore;
      AutomationElement openFolderItem;
      AutomationElement searchProjectsEdit;
      ScanProjectMenu(root, projectBtn, normProj, normFolder, normPath, out existingMatch, out matchScore, out openFolderItem, out searchProjectsEdit);

      if (matchScore < 190 && searchProjectsEdit != null) {
        string filterQuery = !string.IsNullOrEmpty(projectName) ? projectName : folderName;
        if (!string.IsNullOrEmpty(filterQuery)) {
          try {
            object valObj;
            if (searchProjectsEdit.TryGetCurrentPattern(ValuePattern.Pattern, out valObj)) {
              ((ValuePattern)valObj).SetValue(filterQuery);
              System.Threading.Thread.Sleep(180);
              AutomationElement filteredMatch;
              int filteredScore;
              AutomationElement filteredOpen;
              AutomationElement dummyEdit;
              ScanProjectMenu(root, projectBtn, normProj, normFolder, normPath, out filteredMatch, out filteredScore, out filteredOpen, out dummyEdit);
              if (filteredMatch != null && filteredScore >= matchScore) {
                existingMatch = filteredMatch;
                matchScore = filteredScore;
              }
              if (openFolderItem == null && filteredOpen != null) openFolderItem = filteredOpen;
            }
          } catch {}
        }
      }

      if (existingMatch != null) {
        if (ClickElement(target, existingMatch)) {
          if (forceTurbo) {
            System.Threading.Thread.Sleep(200);
            string turboRes = EnsureAntigravityTurboPreset(target, root);
            return "OK\\tSELECTED_EXISTING\\t" + turboRes;
          }
          return "OK\\tSELECTED_EXISTING";
        }
      }

      // 5. Not in Antigravity's project list yet: click "New Project" / "Open Folder" and fill the Windows Select Folder dialog
      if (openFolderItem != null && !string.IsNullOrEmpty(cleanPath)) {
        ClickElement(target, openFolderItem);
        uint agyPid;
        GetWindowThreadProcessId(target, out agyPid);

        IntPtr dlgHwnd = IntPtr.Zero;
        for (int attempt = 0; attempt < 15; attempt++) {
          System.Threading.Thread.Sleep(200);
          dlgHwnd = FindFolderPickerDialog(agyPid);
          if (dlgHwnd != IntPtr.Zero) break;
        }

        if (dlgHwnd != IntPtr.Zero) {
          AutomationElement dlgRoot = AutomationElement.FromHandle(dlgHwnd);
          if (dlgRoot != null) {
            AutomationElementCollection dlgEls = dlgRoot.FindAll(TreeScope.Descendants, Condition.TrueCondition);
            AutomationElement folderEdit = null;
            AutomationElement selectBtn = null;

            for (int i = 0; i < dlgEls.Count; i++) {
              try {
                AutomationElement el = dlgEls[i];
                ControlType ct = el.Current.ControlType;
                string aid = el.Current.AutomationId ?? "";
                string nm = (el.Current.Name ?? "").Trim();
                if (ct == ControlType.Edit && (aid == "1152" || nm.IndexOf("Folder", StringComparison.OrdinalIgnoreCase) >= 0)) {
                  folderEdit = el;
                }
                if (ct == ControlType.Button && (aid == "1" || nm.Equals("Select Folder", StringComparison.OrdinalIgnoreCase))) {
                  selectBtn = el;
                }
              } catch {}
            }

            if (folderEdit != null && selectBtn != null) {
              try { folderEdit.SetFocus(); } catch {}
              bool wrote = false;
              object valObj;
              if (folderEdit.TryGetCurrentPattern(ValuePattern.Pattern, out valObj)) {
                ((ValuePattern)valObj).SetValue(cleanPath);
                wrote = true;
              }
              try {
                int editHwnd = folderEdit.Current.NativeWindowHandle;
                if (editHwnd != 0) {
                  SendMessage(new IntPtr(editHwnd), WM_SETTEXT, IntPtr.Zero, cleanPath);
                  wrote = true;
                }
              } catch {}
              if (wrote) {
                System.Threading.Thread.Sleep(140);
                ClickElement(dlgHwnd, selectBtn);
                if (forceTurbo) {
                  System.Threading.Thread.Sleep(350);
                  AutomationElement refreshedRoot = AutomationElement.FromHandle(target) ?? root;
                  string turboRes = EnsureAntigravityTurboPreset(target, refreshedRoot);
                  return "OK\\tOPENED_FOLDER\\t" + turboRes;
                }
                return "OK\\tOPENED_FOLDER";
              }
            }
          }
        }
        return "PARTIAL\\tDIALOG_OPEN";
      }

      SendEscape(target);
      return "PARTIAL\\tDROPDOWN_CLOSED";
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
          string projHint = parts.Length >= 4 ? parts[3] : "";
          Console.WriteLine(SelectChatByTitle(new IntPtr(targetVal), title, projHint));
        } else if (cmd == "SET_AGY_PROJECT" && parts.Length >= 4) {
          long targetVal = long.Parse(parts[1]);
          string projPath = parts[2];
          string projName = parts[3];
          bool forceTurbo = parts.Length >= 5 && parts[4] == "1";
          Console.WriteLine(SetAntigravityProject(new IntPtr(targetVal), projPath, projName, forceTurbo));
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
  private pendingAntigravityProject: { projectPath: string; projectName: string; forceTurbo: boolean } | null = null;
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

  public getActiveVendor(): VendorId | null {
    return this.activeVendor;
  }

  public isAttached(): boolean {
    return Boolean(this.dockedHwnd && !this.isParked);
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

  /**
   * Finds a vendor's window and parks it behind OmniTool without docking or activating it
   * (used after starting the agent apps with OmniTool). The docked window is left as it is.
   */
  public async parkVendor(vendor: VendorId, retries = 10, delayMs = 450): Promise<boolean> {
    if (process.platform !== 'win32') return false;
    const ownerHwnd = this.getMainHwndString();
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await this.sendCommand(`FIND\t${vendor}\t${ownerHwnd}`);
        if (res.startsWith('OK\t')) {
          const hwnd = res.split('\t')[1];
          if (hwnd !== this.dockedHwnd) await this.sendCommand(`PARK\t${hwnd}\t${ownerHwnd}`);
          return true;
        }
      } catch {
        return false;
      }
      if (attempt < retries) await new Promise((r) => setTimeout(r, delayMs));
    }
    return false;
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
      if (this.activeVendor === 'antigravity' && this.pendingAntigravityProject) {
        const pending = this.pendingAntigravityProject;
        this.pendingAntigravityProject = null;
        await this.setAntigravityProject(pending.projectPath, pending.projectName, pending.forceTurbo);
      }
    } else if (this.activeVendor) {
      await this.dockVendor(this.activeVendor, 0, 0);
      if (this.dockedHwnd && this.activeVendor === 'antigravity' && this.pendingAntigravityProject) {
        const pending = this.pendingAntigravityProject;
        this.pendingAntigravityProject = null;
        await this.setAntigravityProject(pending.projectPath, pending.projectName, pending.forceTurbo);
      }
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

  public async selectChatByTitle(title: string, projectHint?: string): Promise<boolean> {
    if (process.platform !== 'win32' || !this.dockedHwnd) return false;
    const cleaned = (title || '').replace(/[\t\r\n]+/g, ' ').trim();
    const cleanProj = (projectHint || '').replace(/[\t\r\n]+/g, ' ').trim();
    if (!cleaned || cleaned.length < 2) return false;
    try {
      // Give the docked window a brief moment to paint/focus before querying UIA
      await new Promise((r) => setTimeout(r, 140));
      const res = await this.sendCommand(`SELECT_CHAT\t${this.dockedHwnd}\t${cleaned}\t${cleanProj}`);
      return res.startsWith('OK\t');
    } catch {
      return false;
    }
  }

  public async setAntigravityProject(
    projectPath: string,
    projectName?: string,
    forceTurbo = false
  ): Promise<{ ok: boolean; detail: string }> {
    if (process.platform !== 'win32' || !this.dockedHwnd) {
      return { ok: false, detail: 'NOT_DOCKED' };
    }
    const cleanPath = stripExtendedWinPrefix((projectPath || '').replace(/[\t\r\n]+/g, '').trim());
    const cleanName = (projectName || '').replace(/[\t\r\n]+/g, ' ').trim();
    if (!cleanPath) return { ok: false, detail: 'EMPTY_PATH' };
    this.pendingAntigravityProject = null;
    try {
      await new Promise((r) => setTimeout(r, 150));
      const res = await this.sendCommand(
        `SET_AGY_PROJECT\t${this.dockedHwnd}\t${cleanPath}\t${cleanName}\t${forceTurbo ? '1' : '0'}`
      );
      return { ok: res.startsWith('OK\t'), detail: res };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Switches the active project in Antigravity Desktop when Antigravity is the docked vendor.
   * If Antigravity is currently parked (e.g. Workspace layout or a modal is open), queues the switch
   * so it runs automatically as soon as the dock slot becomes visible again.
   */
  public async syncAntigravityProject(
    projectPath: string,
    projectName?: string,
    forceTurbo = false
  ): Promise<{ ok: boolean; switched: boolean; detail: string }> {
    if (process.platform !== 'win32' || this.activeVendor !== 'antigravity') {
      return { ok: false, switched: false, detail: 'NOT_ANTIGRAVITY' };
    }
    const cleanPath = stripExtendedWinPrefix((projectPath || '').replace(/[\t\r\n]+/g, '').trim());
    const cleanName = (projectName || '').replace(/[\t\r\n]+/g, ' ').trim();
    if (!cleanPath) return { ok: false, switched: false, detail: 'EMPTY_PATH' };

    if (!this.dockedHwnd || this.isParked) {
      this.pendingAntigravityProject = { projectPath: cleanPath, projectName: cleanName, forceTurbo };
      return { ok: true, switched: false, detail: 'QUEUED_WHILE_PARKED' };
    }
    const res = await this.setAntigravityProject(cleanPath, cleanName, forceTurbo);
    return { ok: res.ok, switched: res.ok, detail: res.detail };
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
