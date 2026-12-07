---
"@changesets/cli": patch
---

Fixed interactive 2FA in `changeset publish` on Windows, where the terminal was left in raw mode and the package manager could not react to key presses, such as Enter to open the authentication URL.
