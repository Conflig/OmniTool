# Reader pages and Resources

[Plan W1](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

The wiki builder takes its reader selection from `sources[].include`. OmniTool publishes its installation guides and pages under `docs/wiki/`. New projects start with an overview and that dedicated reader folder. Nightly logs, plans and feature records stay in Markdown. Unfinished work has temporary Home notices.

The builder adds an Asset files page to Resources on each rebuild. It indexes dedicated folders in `resources.track`, skipping exact paths already in named inventories. The active project tracks its icons, badges and documentation assets. The Windows package includes the builder scripts, assets and templates so a standalone copy can use them with Python.

The temporary project in `node scripts/check-wiki.cjs` passed selection, new-file discovery, inventory deduplication and rebuild checks. Existing custom projects retain their own selection and tracking paths. Review those paths when curating a project. A packaged Windows install remains unverified.
