---
"@changesets/apply-release-plan": patch
"@changesets/cli": patch
---

Fixed short upper bounds in internal dependency ranges (such as `<2` in `>=1 <2`) being rewritten to their expanded `semver` form (`<2.0.0-0`) when the new version still fits under them.
