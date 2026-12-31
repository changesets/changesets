---
"@changesets/get-dependents-graph": patch
"@changesets/assemble-release-plan": patch
"@changesets/apply-release-plan": patch
---

Support internal dependencies declared through pnpm workspace aliases (such as `"alias": "workspace:pkg-a@*"`). Dependents of the aliased package are now bumped, and aliased ranges that need updating are rewritten while keeping the alias.
