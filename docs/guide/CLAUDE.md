# Claude (Anthropic)

Claude needs a paid Claude plan (Pro, Max, Ultra, Team or Enterprise) or a Claude Console account. The free plan does not include Claude Code.

## 1. Claude Desktop app (recommended)

1. Download it from the official page: <https://claude.com/download>. Under **Windows**, use the Download button, or the Microsoft Store badge on the same page.
2. Run the installer, then open **Claude** from the Start menu.
3. Sign in with your Anthropic account.
4. Click the **Code** tab at the top of the sidebar. Choose a folder and send a short message. This is your first chat.

Claude Desktop already includes Claude Code, so you do not need Node.js for it.

*Verified 2026-12-14* from <https://claude.com/download> and <https://code.claude.com/docs/en/desktop-quickstart>. The download page does not list Windows system requirements; check the official page if the installer refuses to run.

## 2. Claude Code CLI (optional fallback)

Open **PowerShell** (the prompt starts with `PS C:\`) and run:

```powershell
irm https://claude.ai/install.ps1 | iex
```

Or, in **CMD** (prompt without `PS`):

```batch
curl -fsSL https://claude.ai/install.cmd -o install.cmd && install.cmd && del install.cmd
```

Another way is WinGet: `winget install Anthropic.ClaudeCode`.

Needs Windows 10 (version 1809) or newer, 4 GB RAM. You do not need administrator rights. Git for Windows is optional.

Then **close the terminal, open a new one**, go into a project folder, and run `claude`. It asks you to sign in in your browser the first time.

*Verified 2026-12-14* from <https://code.claude.com/docs/en/setup> and <https://code.claude.com/docs/en/quickstart>.

## Check that it works

- In a new terminal: `claude --version`. It prints a version number followed by `(Claude Code)`.
- For more detail: `claude doctor`.
- The link: press **Win + R**, type `claude://code/new` and press Enter. Claude Desktop should open. If nothing opens, the desktop app is not installed (or not registered yet). OmniTool uses the same kind of link.

## Where OmniTool finds it

- The desktop app: through the `claude://` link registered by Windows.
- The CLI: on your PATH, or in `%USERPROFILE%\.local\bin`, or in `%APPDATA%\npm`.
- Your chats and limits: in `%USERPROFILE%\.claude` (or the folder in `CLAUDE_CONFIG_DIR`). OmniTool only reads it.

Problems? See [Troubleshooting](TROUBLESHOOTING.md). Back to [Getting started](README.md).
