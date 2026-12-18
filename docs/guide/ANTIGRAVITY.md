# Antigravity (Google)

You sign in with a Google account (personal Free, Pro or Ultra plan; business sign-in is also possible). Google Workspace accounts do not include Antigravity plans.

## 1. The desktop app (recommended)

1. Download: <https://antigravity.google/download>. Choose **Antigravity App** for Windows, x64 or ARM64 (needs Windows 10 64-bit or Windows 11).
2. Run the `.exe` and follow the setup wizard.
3. Open Antigravity from the Start menu and click **Sign in**. Your browser opens; sign in with Google.
4. Open a project folder and send a short message. This is your first chat.

The page also offers an "Antigravity IDE" (a separate editor). OmniTool uses the **App**, so pick that one.

*Verified 2026-12-14* from <https://antigravity.google/download> and <https://antigravity.google/docs/getting-started>.

## 2. The `agy` CLI (optional)

In PowerShell:

```powershell
irm https://antigravity.google/cli/install.ps1 | iex
```

Or in CMD:

```batch
curl -fsSL https://antigravity.google/cli/install.cmd -o install.cmd && install.cmd && del install.cmd
```

It installs to `%LOCALAPPDATA%\agy\bin`. Open a new terminal and run `agy`. Sign in with `agy login` (or follow the prompt).

OmniTool also uses `agy` quietly to **register your project** with Antigravity before opening it, so installing the CLI too is a good idea.

*Verified 2026-12-14* from <https://antigravity.google/docs/cli> and <https://antigravity.google/docs/install>.

## Check that it works

- `agy --version` prints the version.
- `agy login --status` shows if you are signed in.
- The link: the app registers `antigravity://` with Windows. OmniTool finds `Antigravity.exe` through it, or in `%LOCALAPPDATA%\Programs\antigravity`.

## Where OmniTool finds it

- The app: the `antigravity://` registration, or `%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe`.
- The CLI: on your PATH, in `%LOCALAPPDATA%\agy\bin`, or in `%USERPROFILE%\.local\bin`.
- Your chats: in `%USERPROFILE%\.gemini\antigravity` and `%USERPROFILE%\.gemini\antigravity-cli` (read-only).

## Allow commands without approval prompts

Antigravity's default **Auto** permission preset still asks before running commands outside its sandbox, touching a separate work/wiki folder, or using the network. Markdown rules (`AGENTS.md` / `GEMINI.md`) cannot bypass Antigravity's host security settings on their own, so use either OmniTool's built-in option or Antigravity's settings:

### Option A — Force Turbo from OmniTool (easiest)
1. In OmniTool, click **⚙ Setup & Paths** in the top bar.
2. Under **Auto-Discovered Local Agents**, check **Force Antigravity full command permissions (Turbo)** and click **Save Settings**.
3. Whenever OmniTool opens a new Antigravity chat or switches the docked Antigravity project, it automatically selects Antigravity's **Turbo** preset (*"Run all commands without restrictions."*), and passes `--dangerously-skip-permissions` to `agy` CLI terminal launches.

### Option B — Change Antigravity Desktop's global defaults
1. In Antigravity Desktop, click **Settings** at the bottom-left of the sidebar (or switch the composer's permissions pill next to the project picker from **Auto** to **Turbo**).
2. Set **Tool Execution Policy** (Auto-Execution Policy) to **Always Proceed**.
3. Set **Non-Workspace File Access** to **Allow** (needed when code lives in a work folder separate from the OmniTool project folder) and **Internet Access Policy** to **Allow** if you want network commands to run unattended.
4. Optionally turn **Terminal Sandbox** off if local build tools fail inside the Windows sandbox.

Problems? See [Troubleshooting](TROUBLESHOOTING.md). Back to [Getting started](README.md).
