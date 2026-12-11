# Windows Portable Build & Deployment Guide

## 1. Prerequisites

- **Windows 10 or Windows 11 (x64)**
- **Node.js 22.5+ or 24.x** (`node -v`) and **npm**
- **Zero native compilers required:** Because OmniTool uses Node 24's built-in `node:sqlite` inside Electron 45.7 and pure-TypeScript Protobuf decoding, you do **not** need Rust, Cargo, Python, or Visual Studio C++ Build Tools.

---

## 2. Building From Source

From the repository root:

```powershell
npm install
npm run typecheck
npm run build:win
```

### Understanding the Two Outputs in `dist/`

1. **`dist/win-unpacked/OmniTool.exe` (Fastest Daily Driver — Recommended)**
   - A self-contained portable folder.
   - Launches in **< 1 second** because Chromium and Node DLLs are already unpacked on disk.
   - You can move the `win-unpacked` folder anywhere (e.g. `D:\Tools\OmniTool`), rename the folder, and pin `OmniTool.exe` directly to your Windows Taskbar or Start Menu.

2. **`dist/OmniTool-Portable-1.0.0.exe` (Single-File Portable Archive)**
   - Packs the entire `win-unpacked` folder into a single `.exe` for easy USB/file transfer.
   - On cold start, it extracts into `%LOCALAPPDATA%\Temp` before opening (~5–10s on first run due to Windows Defender scanning extracted unsigned DLLs).

---

## 3. Where Config & Embedded Sign-In Cookies Live

OmniTool is portable-aware (`src/main/configStore.ts`):

- **Default (`%APPDATA%\OmniTool\`):**
  - Stores `config.local.json` and the `Partitions/antigravity` Chromium cookie store so replacing `OmniTool-Portable-1.0.0.exe` or rebuilding `win-unpacked` preserves all your projects, settings, and your Google Account sign-in for embedded Antigravity sessions.
- **Side-by-Side Portable Mode (`.hub/config.local.json`):**
  - If you place a `.hub/config.local.json` folder directly next to `OmniTool-Portable-1.0.0.exe` (via `PORTABLE_EXECUTABLE_DIR`) or inside the repo folder during `npm run dev`, OmniTool loads and updates that side-by-side file automatically.
