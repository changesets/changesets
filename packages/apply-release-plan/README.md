# Apply Release Plan

[![Open on npmx.dev](https://npmx.dev/api/registry/badge/version/@changesets/apply-release-plan?name=true)](https://npmx.dev/package/@changesets/apply-release-plan)
[![View changelog](https://npmx.dev/api/registry/badge/version/@changesets/cli?color=229fe4&value=View+changelog&label=+)](./CHANGELOG.md)

This takes a `releasePlan` object for changesets and applies the expected changes from that
release. This includes updating package versions, and updating changelogs.

To apply the pending changesets in a repository, run the following from its root.
This writes the release to disk and removes the applied changeset files.

```ts
import { applyReleasePlan } from "@changesets/apply-release-plan";
import { readConfig } from "@changesets/config";
import { getReleasePlan } from "@changesets/get-release-plan";
import { getPackages } from "@manypkg/get-packages";

const packages = await getPackages(process.cwd());
const { config, errors } = await readConfig(packages.rootDir, packages);
if (!config) {
  throw new Error(errors.join("\n"));
}

const releasePlan = await getReleasePlan(packages.rootDir);
await applyReleasePlan(releasePlan, packages, config);
```

Note that `apply-release-plan` does not validate the release plan's accuracy.
