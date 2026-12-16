# Getting started

OmniTool is one window for your projects and your AI coding helpers. You pick a project at the top, and OmniTool shows its chats, its wiki, its docs and a live "Mind" view of what the helpers are doing.

OmniTool uses the apps you already have and the accounts you sign in with. It docks them inside its split view and reads local activity logs to show your chats, the Mind view and your usage limits. The optional wiki editor uses your Claude Code account to preview revisions with Sonnet.

That is why you need **at least one** of the three helpers installed and used once.

## Pin OmniTool to the Windows taskbar

Run **OmniTool-Setup** and open **OmniTool** from Start. Right-click that Start menu entry and choose **Pin to taskbar**. If the old pin is broken, unpin it first.

The portable download runs from a temporary folder. Keep the download for occasional use. A pin created from its running window can stop working after a restart.

## Update OmniTool

Setup opens OmniTool when installation finishes. The installed app checks the latest private GitHub release at startup. Click **Updates** beside the version number for a manual check and release notes.

Save any edits. Choose **Update and restart** and confirm the prompt. OmniTool checks the download against the GitHub checksum before it closes. Windows setup then installs the new version and opens OmniTool. You can cancel before downloading.

Sign in to GitHub CLI with access to the private repository for in-app updates. If the check fails or you use the portable build, choose **Open Releases** and download the appropriate file from GitHub.

## The three helpers

| Helper | Made by | Install this (best) | Fallback | What you get in OmniTool |
|---|---|---|---|---|
| **Claude** | Anthropic | Claude Desktop app | Claude Code CLI (`claude`) | Chats, docked app, usage limits, Mind view. See [Claude](CLAUDE.md) |
| **Codex** | OpenAI | ChatGPT / Codex desktop app for Windows | Codex CLI (`codex`) | Chats, docked app, Mind view. See [Codex](CODEX.md) |
| **Antigravity** | Google | Antigravity desktop app | Antigravity CLI (`agy`) | Chats, docked app, Mind view. See [Antigravity](ANTIGRAVITY.md) |

- **Desktop app** = a normal Windows program. OmniTool opens it with a link (`claude://`, `codex://`, `antigravity://`) and docks its window next to your work. This is the best way.
- **CLI** = a text tool you run in a terminal. If the desktop app is missing, OmniTool opens the CLI in a **separate terminal window** instead (it is not docked).
- The CLI also helps in small ways: for Antigravity, OmniTool uses `agy` to register your project, and the data folders (`.claude`, `.codex`, `.gemini` in your user folder) are created by the apps and CLIs.

You only need one helper to start. You can add the others later.

## The quickest route

1. Install **one** desktop app: [Claude](CLAUDE.md), [Codex](CODEX.md) or [Antigravity](ANTIGRAVITY.md).
2. Open it and **sign in** with your own account.
3. Start **one chat** in any project folder and send a short message. This creates the log files OmniTool reads.
4. **Restart OmniTool.** It now finds the helper and shows your real chats.

## What if nothing is installed?

OmniTool still opens. The **Setup check** screen shows which helpers it found and links to the install pages here; the **New chat** buttons for missing helpers are greyed out. To look around first, switch on **Demo: ON / OFF** in the top bar: it fills OmniTool with pretend chats and limits, marked **DEMO DATA**. Nothing in demo mode is real, and you cannot talk to a helper until you install one.

## Optional: Python

Install [Python](PYTHON.md) to rebuild the wiki or review a wiki article. Reading the wiki works without it.

## Something wrong?

See [Troubleshooting](TROUBLESHOOTING.md).
