---
"@changesets/cli": minor
---

Use version-only git tags (`v1.0.0`) when all packages in a monorepo belong to a single fixed group

When every package in a workspace is in one fixed group (e.g. `fixed: [["pkg-a", "pkg-b"]]` where `pkg-a` and `pkg-b` are all the packages), `changeset publish` and `changeset git-tag` now create a single `v1.0.0` tag instead of one tag per package (`pkg-a@1.0.0`, `pkg-b@1.0.0`). This matches how fixed packages are versioned, as a single unit, and the tag format of single-package repositories.

Monorepos with multiple fixed groups, or a mix of fixed and non-fixed packages, keep using per-package tags.
