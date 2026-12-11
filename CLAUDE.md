@AGENTS.md

## Claude Code Specific Notes

- When testing or extending Claude telemetry in `src/main/telemetry/claudeWatcher.ts`, remember that Claude JSONL transcripts emit one JSON line per content block sharing the same `message.id` and final `usage` object—always deduplicate token counts by `message.id`.
- Preserve `~/.claude/settings.json` untouched so `~/.claude/state/plan-limits.json` continues receiving live `five_hour` and `seven_day` quota updates from `statusline.js`.
- If attaching optional CLI hooks to a Hub-spawned Claude process, pass `--settings <temp-hooks.json>` containing **only** a `hooks` key (never `statusLine`).
