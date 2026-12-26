import type { ModCompWithPackage } from "@changesets/types";
import { expect, it } from "vitest";
import changelogFunctions from "./index.ts";

const dependency: ModCompWithPackage = {
  name: "pkg",
  type: "patch",
  oldVersion: "1.0.0",
  newVersion: "1.0.1",
  changesets: [],
  dir: "/repo/pkg",
  packageJson: { name: "pkg", version: "1.0.0" },
};

it.each([
  [
    "6464b83bc",
    "Fix scoring\n- Keep ties",
    "- 6464b83: Fix scoring\n  - Keep ties",
  ],
  [undefined, "Fix scoring", "- Fix scoring"],
])("formats a release summary with commit %s", (commit, summary, expected) => {
  const line = changelogFunctions.getReleaseLine(
    { id: "score", commit, releases: [], summary },
    "patch",
    null,
  );
  expect(line).toBe(expected);
});

it("lists dependency commits once in first-seen order under a single heading", () => {
  const line = changelogFunctions.getDependencyReleaseLine(
    ["6464b83bc", "2510048dd", "6464b83bc"].map((commit, i) => ({
      id: String(i),
      commit,
      releases: [],
      summary: "",
    })),
    [dependency],
    null,
  );
  expect(line).toBe("- Updated dependencies [6464b83, 2510048]\n  - pkg@1.0.1");
});

it("writes one dependency heading when the changesets have no commits", () => {
  const line = changelogFunctions.getDependencyReleaseLine(
    [
      { id: "first", releases: [], summary: "" },
      { id: "second", releases: [], summary: "" },
    ],
    [dependency],
    null,
  );
  expect(line).toBe("- Updated dependencies\n  - pkg@1.0.1");
});
