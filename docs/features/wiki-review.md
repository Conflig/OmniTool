# Sonnet review

[Plan W3](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

The Wiki toolbar opens the source for inspection. The builder's read-only `--page-source` mode maps a published article to Markdown. Main checks the project and allowed roots. The second button sends the source through the Claude Code CLI with Sonnet, tools disabled and no saved session. Only the approved draft is written. Main checks the source again before replacing it and queues a rebuild. A build failure leaves the approved Markdown saved.

One live fictional test shortened duplicated instructions, preserved a link and flagged a contradiction. Temporary-file tests passed for malformed replies, mismatched projects, concurrent changes and saved content. The preview checks the article internally. The editor cannot establish which plan is correct or whether a feature shipped. Review those claims before saving. External changes between the last read and rename remain possible.
