# Verified Local Telemetry Specification

Every watcher in `src/main/telemetry/` implements verified schemas inspected directly from real installations of **Claude Code 2.1.345**, **OpenAI Codex 0.177.1 / Desktop 26.1209**, and **Google Antigravity CLI 1.5.29**—with zero hardcoded user paths.

---

## 1. Claude Code (`src/main/telemetry/claudeWatcher.ts`)

### Dynamic Base Path
`$CLAUDE_CONFIG_DIR` or `path.join(os.homedir(), '.claude')`.

### Live Process & Status Discovery
- Directory: `<claudeDir>/sessions/<pid>.json`
- Fields: `{ pid, sessionId, cwd, startedAt, name, status: "busy" | "waiting", waitingFor? }`
- Project slugging: `cwd.replace(/[^a-zA-Z0-9_-]/g, '-')` matches Claude Code's folder naming even when paths include dots or spaces.
- Status handling: `busy` maps to `working`; `waiting` (or a non-empty `waitingFor`) maps to `waiting` and triggers OmniTool's coral-red taskbar alert & Windows toast notification.
- Clean titles: prefers live session `name` → `ai-title` → first user prompt snippet → `Claude Chat` (no raw UUIDs).

### Main & Subagent JSONL Transcripts
- Main transcript: `<claudeDir>/projects/<slug>/<sessionId>.jsonl`
- Subagent metadata: `<claudeDir>/projects/<slug>/<sessionId>/subagents/agent-<agentId>.meta.json`
  - Subagent counts as **running** while `meta.finished !== true` and no parent `user` line has emitted `toolUseResult.status === "completed"` for `meta.toolUseId`.
- **Token Deduplication Rule:** Every content block (`thinking`, `text`, `tool_use`) of one API turn is written as a separate JSONL line carrying the **same** `message.id` and final `message.usage`. Always deduplicate by `message.id` before summing `input_tokens`, `output_tokens`, or `cache_read_input_tokens`.
- **Thinking & Speed (`tok/s`):**
  - `thinking` blocks store summarized reasoning (`content[].type === "thinking"` -> `thinking` string).
  - `api-request` lines record request start `timestamp`; reply lines record block completion `timestamp`.
  - Reply speed: `output_tokens / ((lastBlockTs - apiRequestTs) / 1000)`.
- **Model Detection:** Read `message.model` from the latest `assistant` line, overridden by any newer `attachment` line where `attachment.type === "model"` (`attachment.identity.modelId`).

### Claude Desktop account and usage

The current Desktop profile supplies lastKnownAccountUuid and lastActiveOrgUuid from config.json. The reader matches non-archived records in claude-code-sessions under that pair to local transcript IDs. A profile that cannot be read yields no chats. The newest valid sample for that organization in plan-usage-history.json supplies the five-hour and weekly percentages. Timestamps are milliseconds. No reset time is inferred. Desktop data takes precedence even if the CLI has a fresher reading under a different login.

### CLI usage when there is no Claude Desktop profile
- File: `<claudeDir>/state/plan-limits.json` (written atomically by `statusline.js`)
- Schema:
  ```json
  {
    "at": 1797000000000,
    "five_hour": { "used_percentage": 4, "resets_at": 1797019800 },
    "seven_day": { "used_percentage": 12, "resets_at": 1797536000 }
  }
  ```
- The status line only runs in Claude Code chats in a terminal, and only after a message, so the file can be hours old when you use the Claude desktop app. The Usage tab shows when each reading was taken (`at`, else the file's write time) and warns after 15 minutes (Codex: 15 minutes; Antigravity: 5 minutes).
- After a known reset, the window stays unavailable until a newer reading arrives. Refresh Quotas Now reads Desktop history again and asks the configured CLI helpers. It skips the Claude CLI probe when a Desktop profile exists.
- **Asking the Codex CLI (v1.0.18, `src/main/telemetry/codexUsageProbe.ts`).** OmniTool starts its own `codex app-server` over stdio, sends `initialize`, `initialized`, then the JSON-RPC request `account/rateLimits/read`, and stops the process after the answer (`result.rateLimits.primary|secondary` with `usedPercent`, `windowDurationMins`, `resetsAt`, plus `planType`). It takes about 1-2 seconds and costs no usage. It runs when the newest reading is older than 5 minutes and on **Refresh Quotas Now**. The newer of this answer and the chat logs is shown. This is a separate process: Codex Desktop's own socket is still never touched.
- **Asking the Claude CLI (CLI-only fallback, `src/main/telemetry/claudeUsageProbe.ts`).** The CLI has no usage command, but `claude -p "<text>" --model haiku --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --tools "" --system-prompt "<text>"` prints a line `{"type":"rate_limit_event","rate_limit_info":{"unifiedWindows":{"five_hour":{"utilization":0.65,"resetsAt":<unix s>},"seven_day":{...}}}}`. `utilization` is 0-1. One call takes about 4 seconds and a few thousand Haiku tokens. OmniTool runs it in its own temp folder (so it is not a chat of any project) when the newest reading is older than 10 minutes: once after start, then at most every 10 minutes while a Claude chat is working or changed in the last 10 minutes, and on **Refresh Quotas Now**. The newer of this answer and `plan-limits.json` is shown.

---

## 2. OpenAI Codex (`src/main/telemetry/codexWatcher.ts`)

### Dynamic Base Path & Versioned SQLite Discovery
`$CODEX_HOME` or `path.join(os.homedir(), '.codex')`.
Rather than hardcoding `state_5.sqlite` or `thread_history_1.sqlite`, OmniTool scans `<codexDir>` for `^state_(\d+)\.sqlite$` and `^thread_history_(\d+)\.sqlite$` and opens the highest version with `new DatabaseSync(dbPath, { readOnly: true })`. Windows `\\?\` extended-length path prefixes stored in `threads.cwd` are automatically stripped before project matching.

### Active Threads, Subagents & Guardians
- `state_*.sqlite`: reads `threads` (`id`, `cwd`, `model`, `rollout_path`, `updated_at`, `title`) and `thread_spawn_edges` (`parent_thread_id`, `child_thread_id`, `status`).
- `thread_history_*.sqlite`: checks `thread_turns` (`status = 'inProgress'`, `completed_at IS NULL`) and latest `thread_items` (`item_json` containing `commandExecution`, `fileChange`, `collabAgentToolCall`).
- Distinguishes foreground user threads, spawned subagents (`source.subagent.thread_spawn`), and desktop review guardians (`model === "codex-auto-review"` or `source.subagent.other === "guardian"`).

### Mid-Turn Rollout Tailing (`rollout-*.jsonl`)
- Codex Desktop flushes `token_count` / `token_usage_record` events every ~11.5–21 seconds mid-turn.
- Deduplicates `token_usage_record` by `(thread_id, response_id)` to compute rolling mid-turn `tok/s` and `TPM` (honestly labeled `rolling avg` in the UI).
- Reads `event_msg` `item_completed` (`item.type === "Reasoning"` -> `summary_text`) when supplied; when encrypted/empty, displays live structured `commandExecution` and `fileChange` activity from `thread_items`.

### Claude Desktop account and usage

The current Desktop profile supplies lastKnownAccountUuid and lastActiveOrgUuid from config.json. The reader matches non-archived records in claude-code-sessions under that pair to local transcript IDs. A profile that cannot be read yields no chats. The newest valid sample for that organization in plan-usage-history.json supplies the five-hour and weekly percentages. Timestamps are milliseconds. No reset time is inferred. Desktop data takes precedence even if the CLI has a fresher reading under a different login.

### CLI usage when there is no Claude Desktop profile
- Extracted from the latest `event_msg` (`payload.type === "token_count"`) `rate_limits` object:
  - `primary`: `{ used_percent, window_minutes: 300, resets_at }`
  - `secondary`: `{ used_percent, window_minutes: 10080, resets_at }`
  - `plan_type`: `"plus" | "pro" | ...`

---

## 3. Google Antigravity (`src/main/telemetry/antigravityWatcher.ts` & `protobufLite.ts`)

### Dynamic Base Paths (Desktop + CLI Merged)
Scans and deduplicates conversations across **both** `$HOME/.gemini/antigravity` (Antigravity Desktop) and `$GEMINI_DIR` / `$HOME/.gemini/antigravity-cli` (Antigravity CLI), preferring real titles or `preview` snippets over raw UUIDs, and mapping `WAITING` / `ASK` / `APPROV` states to `waiting` alerts.

### Session Indexing, Subagents & Liveness
- SQLite `conversation_summaries.db` (`conversation_summaries` table: `conversation_id`, `title`, `preview`, `workspace_uris`, `status`, `not_fully_idle`, `last_modified_time`, plus optional `agent_name`, `parent_conversation_id`, `nesting_depth`, `last_user_input_step_index`, `raw_summary`, and `conversation_parents`) + `presence/<uuid>.lock` file check.
- `fileUriToFsPath` normalizes standard `file:///...` URIs alongside malformed two-slash Windows drive URIs (`file://E:/...`, `file://e%3A/...`) and `\\E:\...` paths.
- Spawned `invoke_subagent` and `run_workflow` child conversations are detected from `parent_conversation_id`, `nesting_depth > 0`, `conversation_parents`, `agent_name` (without user turns), and `raw_summary` field `f17` (`f5` direct parent ID, `f6` root ID `!= conversation_id`, `f8` subagent type/role, `f12.f1` workflow parent ID/role). They carry `isSubagent: true`, `workerRole: 'subagent'`, and `parentId`, keeping them out of the sidebar chat list and reply/input notifications while linking them to their parent in Project Mind.

### Plaintext Thinking & Tool Traces
- Tails `brain/<uuid>/.system_generated/logs/transcript.jsonl`:
  - `type === "PLANNER_RESPONSE"` carries `model` (e.g. `gemini-4-neon-high`, `claude-opus-5-5-medium`), `thinking` (plaintext reasoning), `tool_calls`, `input_tokens`, `cache_read_tokens`, `output_tokens`, and `status` (`RUNNING` | `DONE`).

### Exact `tok/s` & TTFT From SQLite Protobuf (`conversations/<uuid>.db`)
`protobufLite.ts` decodes `gen_metadata.data` blobs without external dependencies:
- `f1.f4`: `f2` = `input_tokens`, `f3` = `output_tokens`, `f5` = `cache_read_tokens`, `f9` = `thinking_tokens`, `f10` = `response_tokens`
- `f1.f9.f10`: `f1` = context tokens used, `f4` = max context window
- `f1.f11`: `google.protobuf.Duration` (`seconds`, `nanos`) -> **Exact TTFT**
- `f1.f12`: `google.protobuf.Duration` (`seconds`, `nanos`) -> **Exact streaming duration** (`tok/s = output_tokens / duration_s`)
- `f1.f19`: base model slug; `f1.f21`: human-readable display label (e.g. `Gemini 4 Neon (High)`).

### Dual-Pool Account Quotas (`agy usage --json`)
Polled asynchronously every 90s (and on manual refresh):
- **Pool A (`Gemini Models`):** `gemini-5h` & `gemini-weekly` (`used = (1 - remaining_fraction) * 100`, `reset_time`)
- **Pool B (`Claude and GPT models`):** `3p-5h` & `3p-weekly` (`used = (1 - remaining_fraction) * 100`, `reset_time`)

## 4. Mind view (`src/main/telemetry/mindFeed.ts`, `mindTrail.ts`, `mindVitals.ts`)

The Mind tab reads the same transcripts as the watchers, **read-only and only while the tab is open**
(the renderer asks over `hub:mind:snapshot` about every 2 s; nothing is read when it is closed).

### Which agents
- Every session in `TelemetrySnapshot.sessions` (already filtered to the active project: cwd inside
  `rootPath` or `workDir`) that has a transcript. The watchers add `transcriptPath` to each session,
  and the Codex watcher adds `parentId` from `thread_spawn_edges`.
- **Active only (default):** sessions working or waiting, plus sessions updated in the last 10 minutes
  (they rest as small crystals). **Full mind:** sessions updated in the last 8 hours
  (`FULL_PERIOD_HOURS`). At most 8 agents, 6 helpers each.
- **Claude helpers:** `<project dir>/<sessionId>/subagents/agent-*.jsonl` with `agent-*.meta.json`
  (`description`, `agentType`, `toolUseId`, `requestShape`, `finished`). The launching step is found
  by `toolUseId` only. A background helper is running until `finished` is true; one that never says so
  stops counting 30 minutes after its last write when its chat is idle. Helper records carry
  `isSidechain: true`; they are read with the side-chain filter off.
- **Codex & Antigravity helpers:** Codex child threads from `thread_spawn_edges` and Antigravity child conversations from `parent_conversation_id` / `conversation_parents` / `raw_summary` (`parentId`), each with its own transcript.

### Steps (`mindTrail.ts`)
Each transcript becomes ask / tool / thought / reply steps: tool calls with the file (and `+added
−removed` lines from the edit input, replaced by Claude's `toolUseResult.structuredPatch` when present),
search, command (Claude's `description` as the readable name), site, MCP app, task list and helper
launches; Claude `thinking` blocks, Codex `reasoning` items (readable summary only; encrypted reasoning
gives nothing) and Antigravity `PLANNER_RESPONSE.thinking`. Claude rewinds are followed (`activeBranch`).
CLI-injected text (system reminders, slash command echoes, AGENTS.md injection) is not a prompt.

### Reading cost
- Files are read incrementally: the first read takes the last 4 MB, later polls only the appended
  bytes. A last line without its newline is left for the next poll. Claude records are slimmed on read
  (tool results lose their text, a patch keeps only its +/- markers), at most 9000 records per file.
- At most 240 steps per agent in full mind, 60 in active only. Files unused for 15 minutes leave the cache.

### Limits per agent
| Figure | Claude | Codex | Antigravity |
|---|---|---|---|
| 5-hour / weekly plan | Claude Desktop organization history or Claude CLI fallback | rollout `token_count.rate_limits` (`primary`, `secondary`) | `agy usage --json`, the pool of the chat's model (Gemini, or Claude/GPT) |
| Context fill | last reply's `input + cache_creation + cache_read`; window 200k, 1M once the chat passed 200k (estimated) | last `token_count.info.last_token_usage.input_tokens` / `model_context_window` | `gen_metadata` context used / max, else the last planner response's tokens |

A window marked unavailable, or not recorded, is shown as **unknown**; nothing is guessed. A window
whose reset time has passed is unavailable. The core's black hole uses the highest 5-hour share among
working agents; each crystal has its own context arc and dark disc.

### Computer dials (`mindVitals.ts`, `hub:mind:vitals`)
Only while the dials are on: RAM from Node, CPU from one `typeperf "\Processor Information(_Total)\% Processor Utility"`
run (Node's processor times as a fallback), GPU from one `nvidia-smi --query-gpu=...` run. No GPU reading = unknown.

## 5. Usage-limit stops (`src/main/telemetry/usageStops.ts`, `src/main/usageNotes.ts`)

When a chat stops because the plan's usage limit ran out, OmniTool writes an "unfinished work" note
into the project folder (`<rootPath>/docs/unfinished/<vendor>-<last 8 characters of the session id>.md`).
Only structured fields are read, never message text (transcripts also quote limit messages in docs and
tool descriptions). Shapes verified on real transcripts on 2026-12-14:

| Vendor | Stop record | Reason and reset | Normal turn end (removes the note) |
|---|---|---|---|
| Claude | `type:"assistant"`, `isApiErrorMessage:true`, `error:"rate_limit"` (with `apiError:"usage_limit_reached"`, `apiErrorStatus:429`, `message.model:"<synthetic>"`) | `apiErrorParams.rate_limit_info.rateLimitType`: `five_hour` = 5-hour, `seven_day*` = weekly, else unknown; `resetsAt` epoch seconds | a real assistant record with `message.stop_reason:"end_turn"` |
| Codex | `event_msg` `task_complete` with `error.codex_error_info:"usage_limit_exceeded"` | the last `token_count.rate_limits` with windows (`limit_id:"codex"`; the `"premium"` one has null windows): the fuller window; `window_minutes` 300 = 5-hour, 10080 = weekly; its `resets_at` matches the "try again at" text | a later `task_complete` without `error` |
| Antigravity | not detected: no record marks a main chat stopping. A helper's `RESOURCE_EXHAUSTED (code 429)` appears only as text in its parent's transcript. | — | — |

Not a usage stop: Claude `error:"authentication_failed"` ("Login reached its time limit"), `server_error`,
and a bare 429 with `error:"unknown"`.

Rules: only main chats of the active project (no helpers or guardians), read from the last 512 KB of the
transcript when the file changed (4 MB once when a note is built). A stop counts while no newer real reply
or turn start exists and the chat is not working; stops older than 24 h whose window already reset are
ignored (no notes for old history). A note's text depends only on the transcript and is written only when
its bytes change. Notes whose front matter says `generator: omnitool-usage-note` are OmniTool's: removed when
the chat ends a turn normally after the stop, or by **Done ✓** (the stop is then kept in
`config.local.json` `dismissedUsageStops`, as is a note deleted by hand, so it is not written again). The
section after `<!-- agent-summary -->` belongs to the agents and is kept byte for byte. After a change the
wiki is rebuilt when the project has a `wiki.config.json` (one build per project at a time).

**Early warning:** a plan window (Claude 5h/weekly, Codex 5h/weekly, Antigravity Gemini or Claude/GPT pool)
at 90% or more while chats on it are working: `TelemetrySnapshot.usageAlerts`, a banner over the tabs and
one Windows toast per window and reset time.
