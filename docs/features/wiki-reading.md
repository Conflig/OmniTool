# Reading position

[Plan W2](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

The renderer keeps a last URL for each project. Main verifies its real path inside that project's wiki and falls back to Home if it disappears. The reader script keys navigation by wiki root and article scroll and expanded sections by page. It runs in the generated wiki and the protocol bridge for existing wikis.

Typechecking and bundling passed. An isolated browser test with a simulated app bridge restored expanded sections and a 320-pixel scroll offset after reloads and project switches. Clearing app storage resets these preferences. Renamed headings may lose their open state. A Windows restart with the packaged build remains unverified.
