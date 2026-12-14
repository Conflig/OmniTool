# Python (for "Rebuild wiki")

OmniTool's **Rebuild wiki** button turns your project's Markdown files into the Wiki tab. That is done by a small Python script. You only need Python if you use that button.

You need **Python 3.10 or newer** (the wiki script says so).

## Install

1. Open <https://www.python.org/downloads/windows/>. Python's recommended way on Windows is the **Python install manager**. It is also in the Microsoft Store: <https://apps.microsoft.com/detail/9NQ7512CXL7T>.
2. Install it, then open a new terminal and type `python`. When it offers to add `%LocalAppData%\Python\bin` to your PATH, say yes.
3. If you get a Python 3.10+ runtime with it, that is enough. If not, run `py install 3.15` (or another current version).

Python 3.15 supports Windows 10 and newer.

*Verified 2026-12-14* from <https://docs.python.org/3/using/windows.html> and <https://www.python.org/downloads/windows/>.

## Check that it works

```powershell
python --version
where python
```

`python --version` should print `Python 3.10` or higher. `where python` lists where it lives. If `python` opens the Microsoft Store or says "not found", open Windows Settings and search **Manage app execution aliases**, and make sure the **Python (default)** aliases are on. Also try `py --version`.

## How OmniTool finds it

OmniTool tries `python`, then `python3`, then `py`, using `where.exe`. It skips the empty Microsoft Store placeholder `WindowsApps\python.exe`. The `py` launcher works even when the `python` placeholder is the only thing found.

Back to [Getting started](README.md). Problems? See [Troubleshooting](TROUBLESHOOTING.md).
