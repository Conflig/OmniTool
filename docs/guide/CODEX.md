# Codex (OpenAI)

Codex is included in ChatGPT plans (Plus, Pro, Business and others). You sign in with your ChatGPT account.

## 1. The desktop app (recommended)

On Windows, the Codex app is part of the **ChatGPT desktop app**, from the Microsoft Store.

1. Download: <https://get.microsoft.com/installer/download/9PLM9XGG6VKS?cid=website_cta_psi>
   or, in PowerShell: `winget install --id 9PLM9XGG6VKS -s msstore`
2. Open it from the Start menu and sign in with your ChatGPT account.
3. Open Codex, choose a project folder and send a short message. This is your first chat.

Git is recommended (the review panel needs it).

*Verified 2026-12-14* from <https://learn.chatgpt.com/docs/windows/windows-app.md>. That page does not list a minimum Windows version, and I could not confirm which ChatGPT plans include Codex on Windows, so check <https://chatgpt.com/codex> for your plan.

## 2. Codex CLI (optional fallback)

In PowerShell:

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"
```

Or, if you have Node.js: `npm install -g @openai/codex`

Open a new terminal, go to a project folder and run `codex`. Choose **Sign in with ChatGPT**.

*Verified 2026-12-14* from <https://github.com/openai/codex> (its README). The OpenAI docs page for the CLI did not show its Windows tab to me, so the GitHub README is the source here.

## Check that it works

- `codex --version` prints a version number (standard for command-line tools; not shown on the official page I read, so if it fails, just run `codex` and look at the banner).
- The link: press **Win + R**, type `codex://threads/new` and press Enter. The Codex app should open.

## Where OmniTool finds it

- The desktop app: through the `codex://` link.
- The CLI: on your PATH, in `%APPDATA%\npm`, or in `%USERPROFILE%\.local\bin`.
- Your chats: in `%USERPROFILE%\.codex` (or the folder in `CODEX_HOME`). OmniTool reads the newest `state_*.sqlite` file there, read-only.

Problems? See [Troubleshooting](TROUBLESHOOTING.md). Back to [Getting started](README.md).
