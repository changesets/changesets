# Fixed Packages

Fixed packages allow you to specify a group or groups of packages that should be versioned and published together. They can be configured with the [`fixed`](./config.md#fixed) option.

::: info Compared to [linked packages](./linked-packages.md)
With fixed packages, all packages in the group will be version-bumped and published together even when there are no changes done to some of the the member packages, which means all packages will always have the same version.
:::

## Examples

### General Example

Let's say we have three packages, `pkg-a`, `pkg-b`, and `pkg-c`. `pkg-a` and `pkg-b` are fixed but `pkg-c` is not so the config looks like this:

```json [.changeset/config.json]
{
  "fixed": [["pkg-a", "pkg-b"]]
}
```

- `pkg-a` is at `1.0.0`
- `pkg-b` is at `1.0.0`
- `pkg-c` is at `1.0.0`

We have a changeset with a patch for `pkg-a`, minor for `pkg-b` and major for `pkg-c`, and we do a release, the resulting versions will be:

- `pkg-a` is at `1.1.0`
- `pkg-b` is at `1.1.0`
- `pkg-c` is at `2.0.0`

We now have another changeset with a minor for `pkg-a`, and we do a release, the resulting versions will be:

- `pkg-a` is at `1.2.0`
- `pkg-b` is at `1.2.0`
- `pkg-c` is at `2.0.0`

## Git tag format

The format of the git tags created on publish depends on how your packages are grouped:

- **A single fixed group containing every package in the workspace**: one version-only tag (`v1.0.0`), the same format single-package repositories use.
  - Example: if your workspace has `pkg-a` and `pkg-b` and `fixed: [["pkg-a", "pkg-b"]]`, publishing creates the tag `v1.0.0`.
- **Multiple fixed groups, or a mix of fixed and non-fixed packages**: one tag per package (`pkg-name@1.0.0`).
  - Example: with `fixed: [["pkg-a", "pkg-b"], ["pkg-c", "pkg-d"]]`, the tags are `pkg-a@1.0.0`, `pkg-b@1.0.0`, and so on.
