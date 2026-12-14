# Windows Portable Build & Deployment Guide

## 1. Prerequisites

- **Windows 10 or Windows 11 (x64)**
- **Node.js 22.5+ or 24.x** (`node -v`) and **npm**
- **Zero native compilers required:** OmniTool uses Node 24's built-in `node:sqlite` inside Electron 45.7, pure-TypeScript Protobuf decoding, and Windows' built-in .NET/Win32 runtime—no Rust, Cargo, Python, or Visual Studio C++ Build Tools needed.

---

## 2. Regenerating App & Taskbar Icons (Optional)

OmniTool's multi-resolution Windows `.ico` files (`build/icon.ico` + `resources/icons/{idle,working,reply,asking}.ico` + 16×16 overlay badges) are generated cleanly via:

```powershell
node scripts/generate-icons.mjs
```

---

## 3. Building From Source

From the repository root:

```powershell
npm install
npm run typecheck
npm run build:win
```

### Understanding the Two Outputs in `dist/`

1. **`dist/win-unpacked/OmniTool.exe` (Fastest Daily Driver — Recommended)**
   - Self-contained unpacked portable folder launching in **< 1 second** with zero `%TEMP%` extraction.
   - Move the `win-unpacked` folder anywhere (e.g. `D:\Tools\OmniTool`) and pin `OmniTool.exe` directly to your Windows Taskbar or Start Menu.

2. **`dist/OmniTool-Portable-<version>.exe` (Single-File Portable Archive)**
   - Single executable ideal for sharing or GitHub Releases.
   - Extracts to `%TEMP%` on cold start (~5–8s on first run due to Windows Defender scanning unsigned DLLs).

---

## 4. Where Config & Local Data Live

OmniTool is portable-aware (`src/main/configStore.ts`):

- **Default (`%APPDATA%\OmniTool\config.local.json`):**
  - Persists your projects (project folder, work folder, linked folders), projects root, selected theme, global skills directory, custom chat renames, hidden chats, and notification preferences across rebuilds and version upgrades.
- **Side-by-Side Portable Mode (`.hub/config.local.json`):**
  - If you place `.hub/config.local.json` next to `OmniTool-Portable-*.exe` (via `PORTABLE_EXECUTABLE_DIR`) or inside the repo during `npm run dev`, OmniTool loads and updates that side-by-side file automatically.

## Where the build goes

`npm run build:win` writes the exe to the folder in the `OMNITOOL_BUILD_DIR` environment variable, or to `dist` when it is not set (`scripts/build-win.mjs`). Keep it outside OneDrive: a build is about 500 MB of files, and syncing them made the PC slow (2026-12-14).
