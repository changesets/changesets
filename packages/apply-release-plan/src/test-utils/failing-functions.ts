// plugin, must have a default export
/* oxlint-disable import/no-default-export */

import type { ChangelogFunctions } from "@changesets/types";

export default {
  getReleaseLine: () => {
    throw new Error("no chance");
  },
  getDependencyReleaseLine: () => {
    throw new Error("no chance");
  },
} satisfies ChangelogFunctions;
