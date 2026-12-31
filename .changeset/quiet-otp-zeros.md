---
"@changesets/cli": patch
---

Pass number-like option values through as they were typed, so that `changeset publish --otp 012345` no longer sends `12345`.
