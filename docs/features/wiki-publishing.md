# Reader pages and Resources

[Plan W1 · W5](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

The wiki builder takes its reader selection from `sources[].include`, where wildcard globs automatically skip `docs/PLAN.md`, `docs/ARCHITECTURE.md`, `docs/features/*` and root agent rules while explicit paths include technical references when requested. New projects start with an overview and `docs/wiki/`, and the packed `resources/guide-wiki` remains a 6-page user-only Getting Started guide. On 19 December 2026 (Plan W5), the owner requested that OmniTool's own project `wiki.config.json` explicitly publish `docs/PLAN.md`, `docs/ARCHITECTURE.md`, technical specifications, root Markdown files (`README.md`, `SETUP.md`, `AGENTS.md`, `THIRD_PARTY_NOTICES.md`), and all `docs/features/*.md` feature and fix records under **Plan & Architecture** and **Features & Fixes**. Unfinished work has temporary Home notices.

The builder adds an Asset files page to Resources on each rebuild. It indexes dedicated folders in `resources.track`, skipping exact paths already in named inventories. The active project tracks its icons, badges and documentation assets. The Windows package includes the builder scripts, assets and templates so a standalone copy can use them with Python.

The temporary project in `node scripts/check-wiki.cjs` passed selection, new-file discovery, inventory deduplication and rebuild checks. Existing custom projects retain their own selection and tracking paths. Review those paths when curating a project. A packaged Windows install remains unverified.
