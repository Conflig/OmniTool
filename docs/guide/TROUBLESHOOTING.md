# Troubleshooting

## A helper shows as "not found"

1. Did you install it? See [Claude](CLAUDE.md), [Codex](CODEX.md) or [Antigravity](ANTIGRAVITY.md).
2. Did you open it, sign in and **start one chat**? OmniTool reads the log files that first chat creates.
3. **Restart OmniTool.** It looks for the helpers when it starts.
4. CLI only: open a **new** terminal and run `claude --version`, `codex --version` or `agy --version`. A terminal that was open during the install does not see the new command until you open a new one.
5. If you installed the CLI in an unusual place, add that folder to your Windows PATH, then restart OmniTool.

## The link opens nothing

OmniTool opens the desktop apps with links: `claude://`, `codex://` and `antigravity://`. Test one: press **Win + R**, type the link (for example `claude://code/new`) and press Enter.

- Nothing happens: the desktop app is not installed, or Windows has not registered it. Open the app once, or reinstall it.
- Only the CLI is installed: that is fine. OmniTool then opens the CLI in a separate terminal window, not docked.

## My chats do not appear

- Start at least one chat in the helper, in the project folder you chose, then restart OmniTool.
- Chats appear for a project when they ran in the project folder or its work folder.
- Demo mode is off unless you switched it on. While it is on and no real chat is found, you see demo chats marked **DEMO DATA**; the **Demo: ON / OFF** button in the top bar turns it off.

## An app updated or stopped switching chats

Open **Setup check** and press **Check again**. An arrow shows the previous and current versions. **Updated** calls for a manual check. **Degraded** means OmniTool could only read some of the data it needs. **Broken** means the launch method is missing.

Open a project, dock the app in split view, switch between two chats and compare the usage readings. Choose **I tested this version** only if these checks pass. If a check fails, keep the warning and report the app version and failed step.

## Claude chats or usage are missing

Sign in to Claude Desktop and check the organization in its account menu. OmniTool shows only the chats it can match to the selected Desktop account and organization. A terminal-only conversation may be hidden. Desktop usage is the latest saved sample for that organization. Check its age under **Usage & Quotas**. The Desktop history does not supply reset times.

The optional wiki editor uses the separate Claude Code sign-in. Check that account before sending an article.

## "Rebuild wiki" does nothing or says Python is missing

Install Python 3 and check `python --version` and `where python`. See [Python](PYTHON.md).

## Running OmniTool from source: the doctor

If you run OmniTool from its source folder, a built-in check prints what it can find (Node, the three CLIs, your config, skill links):

```powershell
npm run doctor
```

Lines starting with `[OK]` are fine. `[WARN]` lines say what to fix. It only reads; it changes nothing.

Back to [Getting started](README.md).
