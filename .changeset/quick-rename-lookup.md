---
"@changesets/git": patch
---

Improve performance of `getCommitsThatAddFiles` by not using `git log --follow` for rename detection.
