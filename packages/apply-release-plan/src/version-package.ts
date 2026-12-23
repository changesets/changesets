import type { ComprehensiveRelease, PackageJSON } from "@changesets/types";
import {
  increment,
  isPrerelease, 
  isValidRange,
  parseRange,
  rangeToComparators,
  satisfies,
} from "verkit";
import type { EditJsonOperation } from "./edit-json.ts";
import { shouldUpdateDependencyBasedOnConfig } from "./utils.ts";

const DEPENDENCY_TYPES = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

type VersionToUpdate = ComprehensiveRelease & { dir: string };

export type DependencyUpdateOptions = {
  cwd: string;
  updateInternalDependencies: "patch" | "minor";
  onlyUpdatePeerDependentsWhenOutOfRange: boolean;
  bumpVersionsWithWorkspaceProtocolOnly?: boolean;
  snapshot?: string | boolean | undefined;
};

export function getDependencyVersionEdits(
  packageJson: PackageJSON,
  versionsToUpdate: VersionToUpdate[],
  {
    cwd,
    updateInternalDependencies,
    onlyUpdatePeerDependentsWhenOutOfRange,
    bumpVersionsWithWorkspaceProtocolOnly,
    snapshot,
  }: DependencyUpdateOptions,
): EditJsonOperation[] {
  const pkgJsonEdits: EditJsonOperation[] = [];

  for (const depType of DEPENDENCY_TYPES) {
    const deps = packageJson[depType];
    if (deps) {
      for (const release of versionsToUpdate) {
        const { name, newVersion, type } = release;
        if (newVersion == null || type === "none") {
          continue;
        }

        let depCurrentVersion = deps[name];
        if (
          !depCurrentVersion ||
          depCurrentVersion.startsWith("file:") ||
          depCurrentVersion.startsWith("link:") ||
          !shouldUpdateDependencyBasedOnConfig(
            cwd,
            release,
            {
              depVersionRange: depCurrentVersion,
              depType,
            },
            {
              minReleaseType: updateInternalDependencies,
              onlyUpdatePeerDependentsWhenOutOfRange,
            },
          )
        ) {
          continue;
        }
        const usesWorkspaceRange = depCurrentVersion.startsWith("workspace:");

        if (
          !usesWorkspaceRange &&
          (bumpVersionsWithWorkspaceProtocolOnly ||
            !isValidRange(depCurrentVersion))
        ) {
          continue;
        }

        if (usesWorkspaceRange) {
          const workspaceDepVersion = depCurrentVersion.replace(
            /^workspace:/,
            "",
          );
          if (
            workspaceDepVersion === "*" ||
            workspaceDepVersion === "^" ||
            workspaceDepVersion === "~" ||
            !isValidRange(workspaceDepVersion)
          ) {
            continue;
          }
          depCurrentVersion = workspaceDepVersion;
        }
        if (
          // an empty string is the normalised version of x/X/*
          // we don't want to change these versions because they will match
          // any version and if someone makes the range that
          // they probably want it to stay like that...
          parseRange(depCurrentVersion).range !== "" ||
          // ...unless the current version of a dependency is a prerelease (which doesn't satisfy x/X/*)
          // leaving those as is would leave the package in a non-installable state (wrong dep versions would get installed)
          isPrerelease(newVersion)
        ) {
          let newNewRange = snapshot
            ? newVersion
            : getNewDependencyRange(depCurrentVersion, newVersion, type);
          if (usesWorkspaceRange) newNewRange = `workspace:${newNewRange}`;
          pkgJsonEdits.push({ keys: [depType, name], value: newNewRange });
        }
      }
    }
  }

  return pkgJsonEdits;
}

function getNewDependencyRange(
  versionRange: string,
  newVersion: string,
  releaseType: "major" | "minor" | "patch",
) {
  const comparatorSets = rangeToComparators(versionRange);
  // A union has multiple comparator sets and cannot be rewritten as one bounded range.
  const comparators = comparatorSets.length === 1 ? comparatorSets[0] : [];

  if (
    // A bounded range has exactly one lower and one upper comparator.
    comparators.length === 2 &&
    versionRange.includes(">") &&
    versionRange.includes("<")
  ) {
    const lowerBound = comparators.find(({ operator }) =>
      operator.startsWith(">"),
    );
    const upperBound = comparators.find(({ operator }) =>
      operator.startsWith("<"),
    );

    if (lowerBound && upperBound) {
      let newUpperBound = upperBound.value;
      if (!satisfies(newVersion, newUpperBound)) {
        newUpperBound = `<${increment(newVersion, releaseType)}`;
      }

      return comparators[0] === lowerBound
        ? `>=${newVersion} ${newUpperBound}`
        : `${newUpperBound} >=${newVersion}`;
    }
  }

  return `${getVersionRangeType(versionRange)}${newVersion}`;
}

function getVersionRangeType(
  versionRange: string,
): "^" | "~" | ">=" | "<=" | ">" | "" {
  if (versionRange.charAt(0) === "^") return "^";
  if (versionRange.charAt(0) === "~") return "~";
  if (versionRange.startsWith(">=")) return ">=";
  if (versionRange.startsWith("<=")) return "<=";
  if (versionRange.charAt(0) === ">") return ">";
  return "";
}
