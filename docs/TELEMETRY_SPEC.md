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

### Zero-Cost 5h / 7d Quotas
- File: `<claudeDir>/state/plan-limits.json` (written atomically by `statusline.js`)
- Schema:
  ```json
  {
    "at": 1797000000000,
    "five_hour": { "used_percentage": 4, "resets_at": 1797019800 },
    "seven_day": { "used_percentage": 12, "resets_at": 1797536000 }
  }
  ```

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

### Zero-Cost 5h / 7d Quotas
- Extracted from the latest `event_msg` (`payload.type === "token_count"`) `rate_limits` object:
  - `primary`: `{ used_percent, window_minutes: 300, resets_at }`
  - `secondary`: `{ used_percent, window_minutes: 10080, resets_at }`
  - `plan_type`: `"plus" | "pro" | ...`

---

## 3. Google Antigravity (`src/main/telemetry/antigravityWatcher.ts` & `protobufLite.ts`)

### Dynamic Base Paths (Desktop + CLI Merged)
Scans and deduplicates conversations across **both** `$HOME/.gemini/antigravity` (Antigravity Desktop) and `$GEMINI_DIR` / `$HOME/.gemini/antigravity-cli` (Antigravity CLI), preferring real titles or `preview` snippets over raw UUIDs, and mapping `WAITING` / `ASK` / `APPROV` states to `waiting` alerts.

### Session Indexing & Liveness
- SQLite `conversation_summaries.db` (`conversation_summaries` table: `conversation_id`, `title`, `workspace_uris`, `status`, `not_fully_idle`, `last_modified_time`) + `presence/<uuid>.lock` file check.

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
