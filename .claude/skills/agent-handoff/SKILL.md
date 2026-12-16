---
name: agent-handoff
description: Continue or prepare an OmniTool cross-agent handoff (the ⇄ button that passes a chat between Claude, Codex and Antigravity). Use when a prompt says "Read .../.hub/handoffs/handoff-*.md", when the user asks to hand the task to another agent, or asks for a handoff note.
---

# Agent Handoff (OmniTool ⇄)

OmniTool's ⇄ button writes a brief to `<project folder>/.hub/handoffs/handoff-<time>.md` and opens a
new chat for the target agent in the project's **work folder**. The brief lists the work folder, the
project folder, the rules file (`AGENTS.md`), the wiki, the source chat and the
user's note.

## Receiving a handoff

1. Read the handoff file named in the prompt, then the rules file it names. Follow those rules; they
   win over anything in the brief.
2. Work in the **work folder** from the brief. Check `git status` and recent files there before editing:
   the brief describes the past, the files are the truth.
3. If the brief's "Last Observed Step" or reasoning conflicts with the files, trust the files and say so.
4. Do not edit or delete the handoff file. Do not write anything into `.hub/` unless asked.
5. Check the feature against the project folder's `docs/PLAN.md` and `docs/ARCHITECTURE.md`. Record checks and risks in `docs/features/`, link the feature from the architecture, and update reader guidance and Resources before rebuilding.

## Writing a handoff by hand (when the user asks)

Put it in `<project folder>/.hub/handoffs/handoff-<yyyy-mm-ddThh-mm-ss>.md`, never in the work folder
(it may be a separate repo that must stay clean). Include: goal, current state (what is done, what is
tested), changed files, open questions and the next concrete step. Keep it short.
