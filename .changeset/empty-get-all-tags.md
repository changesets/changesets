---
"@changesets/git": patch
---

Return an empty `Set` from `getAllTags` when a repository has no tags instead of `Set { "" }`.
