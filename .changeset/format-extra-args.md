---
"@changesets/apply-release-plan": minor
"@changesets/config": minor
---

Accept a tuple for `format` so a project can pass arguments to its formatter

`format` accepted a formatter name and nothing else, so a project whose formatter reads an ignore
file that hides the generated changelogs had no way to say otherwise. `oxfmt`, for instance, reads
`.gitignore` **and** `.prettierignore` unless `--ignore-path` says otherwise, and a `.prettierignore`
that lists `**/*.md` — the usual setup when another tool owns those files — hides every changelog
`changeset version` writes. The formatter then matches nothing, exits 0, and the whitespace it would
have fixed reaches the default branch.

`format` now also takes `[name, { extraArgs }]`, the same tuple shape `changelog` and `commit`
already use, and the arguments are passed to the formatter ahead of its file patterns:

```json
{ "format": ["oxfmt", { "extraArgs": ["--ignore-path", ".gitignore"] }] }
```

Requires `@changesets/format` with `extraArgs` support.
