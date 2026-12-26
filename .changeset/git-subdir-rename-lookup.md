---
"@changesets/git": patch
---

Fixed `getCommitsThatAddFiles` so rename lookups match paths relative to the repository root when `cwd` is a subdirectory.
