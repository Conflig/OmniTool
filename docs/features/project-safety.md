# Project settings and file safety

[Plan S1](../PLAN.md) · [Architecture](../ARCHITECTURE.md)

The settings merge preserves projects added outside the renderer. An explicit removal records the project ID for this app run. Project skills gain individual junctions. Independent folders with the same name are left alone and reported. The rules editor checks the active project, resolved destination and original text before writing. Legacy document links were removed. Wiki and Explorer actions check allowed roots.

Temporary-project tests passed for stale lists, explicit removal, linking and name conflicts. Typechecking and bundling passed. Simultaneous external changes to settings other than the project list can still be overwritten. Test concurrent rule editing manually when upgrading.
