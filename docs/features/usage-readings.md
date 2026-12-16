# Usage and context readings

[Plan S3](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

Claude Desktop history supplies the latest sample for the active organization. The CLI fallback is separate. Old Desktop samples carry age warnings and stop triggering usage alerts after 15 minutes. A known reset invalidates the reading. Windows CLI discovery prefers runnable wrappers. Mind and worker cards share the latest context calculation. A bounded cache avoids reparsing unchanged transcript tails.

Tests passed for zero usage, a stale sample, active account changes, expired resets, partial JSONL writes and context after a smaller request. Installed Claude data yielded a sample. Desktop history lacks reset times. Codex and Antigravity CLI readings can differ from a desktop login. Large project scans still involve synchronous filesystem and database work. Profile these on large histories before increasing poll frequency.
