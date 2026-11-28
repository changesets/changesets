---
"@changesets/apply-release-plan": minor
"@changesets/assemble-release-plan": minor
"@changesets/get-dependents-graph": minor
"@changesets/cli": minor
---

Added support for internal dependencies declared through npm aliases (such as `"foo": "npm:bar@^1.0.0"`). Dependents of `bar` now get bumped and their aliased ranges are updated (`"foo": "npm:bar@^1.1.0"`).
