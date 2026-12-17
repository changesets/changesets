---
"@changesets/git": patch
---

Fixed `getChangedPackagesSinceRef` so that files or directories whose names start with two dots, such as `..config`, are attributed to the package that contains them.
