# Using the wiki

Press **/** to search pages and headings. Use **Home** for the project index. OmniTool remembers the last article, scroll position and expanded sections separately for each project.

## Shorten a page with Sonnet

1. Open a Markdown article and choose **Update wiki page**.
2. Read the source shown in the dialog. **Preview with Sonnet** sends this article to Claude Code using your signed-in CLI account and uses some of your plan allowance.
3. Compare the proposal with the original. Check the flagged inconsistencies, links and any facts that need confirmation. Sonnet only reviews this page.
4. Choose **Save and rebuild** to replace the Markdown source or **Discard** to leave it untouched. If another edit arrived, reopen the page to review the latest text.

This requires [Python](../guide/PYTHON.md) and [Claude Code](../guide/CLAUDE.md). The home page, categories and generated inventories have no article to rewrite.

## Find new assets

Open **Resources → Asset files** to browse the tracked folders. In a new project, place an asset in `docs/assets/` and choose **Rebuild wiki**. The file appears in the list with its size and update date. Opening a filename launches the associated app.

For named collections, put a resource inventory in `docs/resources/`. Files already listed there stay with their collection. To track another dedicated asset folder, add it to `resources.track` in `wiki.config.json`.

## Add a reader page

In a new project, put the Markdown file in `docs/wiki/` and rebuild. Keep one current explanation for each topic. Existing projects may use a different selection of pages in `wiki.config.json`.
