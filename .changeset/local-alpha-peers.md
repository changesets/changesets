---
"@changesets/get-dependents-graph": patch
_:
  author: [wardpeet, devjiwonchoi]
---

Include prerelease versions when matching local dependencies against semver ranges. For example, a peer range of `>=1.86.0-0 <2.0.0-0` now keeps the dependency on `1.87.0-alpha.1` in the graph.
