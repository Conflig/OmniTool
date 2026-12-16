# Chat order and Claude accounts

[Plan S2](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

The sidebar stores vendor and chat IDs in local storage per project. New IDs append to the existing order. Pins and drag actions change it explicitly. Codex and Antigravity no longer discard older projects behind a global 40-row limit. Claude transcripts require a matching working folder and, when there is a Desktop profile, an active account and organization record. Resume checks the mapping again.

Tests with two fictional accounts passed for switching, a broken profile, missing working folder, ordering and pinning. Desktop-only filtering hides unmatched terminal chats. A real login switch and manual drag remain unverified. Other vendors have different local identity formats and do not use Claude's account filter.
