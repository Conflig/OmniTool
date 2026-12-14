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
- Your chats: in `%USERPROFILE%\.gemini\antigravity-cli` (read-only).

Problems? See [Troubleshooting](TROUBLESHOOTING.md). Back to [Getting started](README.md).
