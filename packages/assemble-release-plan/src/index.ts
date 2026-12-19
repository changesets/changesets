import { InternalError } from "@changesets/errors";
import { getDependentsGraph } from "@changesets/get-dependents-graph";
import { shouldSkipPackage } from "@changesets/should-skip-package";
import type {
  Config,
  NewChangeset,
  PackageGroup,
  PreState,
  ReleasePlan,
  Package,
  Packages,
} from "@changesets/types";
import semverParse from "semver/functions/parse.js";
import { applyLinks } from "./apply-links.ts";
import { determineDependents } from "./determine-dependents.ts";
import { flattenReleases } from "./flatten-releases.ts";
import { incrementVersion } from "./increment.ts";
import { matchFixedConstraint } from "./match-fixed-constraint.ts";
import type { InternalRelease, PreInfo } from "./types.ts";
import { mapGetOrThrow, mapGetOrThrowInternal } from "./utils.ts";

type SnapshotReleaseParameters = {
  tag?: string | undefined;
  commit?: string | undefined;
};

function getPreVersion(version: string) {
  const parsed = semverParse(version)!;
  let preVersion = parsed.prerelease[1] ?? -1;
  if (typeof preVersion !== "number") {
    throw new InternalError("preVersion is not a number");
  }
  preVersion++;
  return preVersion;
}

function getSnapshotSuffix(
  template: Config["snapshot"]["prereleaseTemplate"],
  snapshotParameters: SnapshotReleaseParameters,
): string {
  const snapshotRefDate = new Date();

  const placeholderValues = {
    commit: snapshotParameters.commit,
    "commit-short": snapshotParameters.commit?.slice(0, 7),
    tag: snapshotParameters.tag,
    timestamp: snapshotRefDate.getTime().toString(),
    datetime: snapshotRefDate
      .toISOString()
      .replace(/\.\d{3}Z$/, "")
      .replace(/[^\d]/g, ""),
  };

  // We need a special handling because we need to handle a case where `--snapshot` is used without any template,
  // and the resulting version needs to be composed without a tag.
  if (!template) {
    return [placeholderValues.tag, placeholderValues.datetime]
      .filter(Boolean)
      .join("-");
  }

  const placeholders = Object.keys(placeholderValues) as Array<
    keyof typeof placeholderValues
  >;

  if (!template.includes(`{tag}`) && placeholderValues.tag != null) {
    throw new Error(
      `Failed to compose snapshot version: "{tag}" placeholder is missing, but the snapshot parameter is defined (value: '${placeholderValues.tag}')`,
    );
  }

  return placeholders.reduce((prev, key) => {
    return prev.replace(new RegExp(`\\{${key}\\}`, "g"), () => {
      const value = placeholderValues[key];
      if (value == null) {
        throw new Error(
          `Failed to compose snapshot version: "{${key}}" placeholder is used without having a value defined!`,
        );
      }

      return value;
    });
  }, template);
}

function getSnapshotVersion(
  release: InternalRelease,
  preInfo: PreInfo | undefined,
  useCalculatedVersion: boolean,
  snapshotSuffix: string,
): string {
  if (release.type === "none") {
    return release.oldVersion;
  }

  /**
   * Using version as 0.0.0 so that it does not hinder with other version release
   * For example;
   * if user has a regular pre-release at 1.0.0-beta.0 and then you had a snapshot pre-release at 1.0.0-canary-git-hash
   * and a consumer is using the range ^1.0.0-beta, most people would expect that range to resolve to 1.0.0-beta.0
   * but it'll actually resolve to 1.0.0-canary-hash. Using 0.0.0 solves this problem because it won't conflict with other versions.
   *
   * You can set `snapshot.useCalculatedVersion` flag to true to use calculated versions if you don't care about the above problem.
   */
  const baseVersion = useCalculatedVersion
    ? incrementVersion(release, preInfo)
    : `0.0.0`;

  return `${baseVersion}-${snapshotSuffix}`;
}

function getNewVersion(
  release: InternalRelease,
  preInfo: PreInfo | undefined,
): string {
  if (release.type === "none") {
    return release.oldVersion;
  }

  return incrementVersion(release, preInfo);
}

export function assembleReleasePlan(
  changesets: NewChangeset[],
  packages: Packages,
  config: Config,
  // intentionally not using an optional parameter here so the result of `readPreState` has to be passed in here
  preState: PreState | undefined,
  // snapshot: undefined            ->  not using snapshot
  // snapshot: { tag: undefined }   ->  --snapshot (empty tag)
  // snapshot: { tag: "canary" }    ->  --snapshot canary
  snapshot?: SnapshotReleaseParameters,
): ReleasePlan {
  const packagesByName = new Map(
    packages.packages.map((x) => [x.packageJson.name, x]),
  );

  const relevantChangesets = getRelevantChangesets(
    changesets,
    packagesByName,
    config,
    preState,
  );

  const preInfo = getPreInfo(packagesByName, config, preState);

  // releases is, at this point a list of all packages we are going to releases,
  // flattened down to one release per package, having a reference back to their
  // changesets, and with a calculated new versions
  const { releases, skipped } = flattenReleases(
    relevantChangesets,
    packagesByName,
    config,
  );

  // Surface skipped packages according to `onSkippedPackageInChangeset`.
  // `"ignore"` (default) preserves the current silent behavior.
  // `"warn"` logs each skipped package and its changeset.
  // `"error"` throws, failing the run so the problem can't be missed.
  if (skipped.length > 0) {
    const byChangeset = new Map<string, string[]>();
    for (const { name, changesetId } of skipped) {
      const prev = byChangeset.get(changesetId);
      byChangeset.set(changesetId, prev ? [...prev, name] : [name]);
    }
    const lines = Array.from(byChangeset.entries()).map(
      ([changesetId, names]) =>
        `  - changeset "${changesetId}": ${names.join(", ")}`,
    );
    const message =
      `Changesets reference packages that won't be released:\n${lines.join("\n")}\n` +
      `Set \`onSkippedPackageInChangeset\` to \`"ignore"\` in .changeset/config.json to silence this.`;
    if (config.onSkippedPackageInChangeset === "error") {
      throw new Error(message);
    }
    if (config.onSkippedPackageInChangeset === "warn") {
      console.warn(message);
    }
  }

  // Unlike the config/CLI validation graphs, this graph intentionally includes
  // devDependencies. While devDeps don't cause version bumps (determineDependents
  // assigns type "none"), they must appear in the release plan so that
  // apply-release-plan can update their version ranges in package.json.
  const dependencyGraph = getDependentsGraph(packages, {
    bumpVersionsWithWorkspaceProtocolOnly:
      config.bumpVersionsWithWorkspaceProtocolOnly,
  });

  let releasesValidated = false;
  while (!releasesValidated) {
    // The map passed in to determineDependents will be mutated
    const dependentAdded = determineDependents({
      releases,
      packagesByName,
      rootDir: packages.rootDir,
      dependencyGraph,
      preInfo,
      config,
    });

    // `releases` might get mutated here
    const fixedConstraintUpdated = matchFixedConstraint(
      releases,
      packagesByName,
      config,
    );
    const linksUpdated = applyLinks(releases, packagesByName, config.linked);

    releasesValidated =
      !linksUpdated && !dependentAdded && !fixedConstraintUpdated;
  }

  if (preInfo?.state.mode === "exit") {
    for (const pkg of packages.packages) {
      if (
        shouldSkipPackage(pkg, {
          ignore: config.ignore,
          allowPrivatePackages: config.privatePackages.version,
        })
      ) {
        continue;
      }
      const preVersion = preInfo.preVersions.get(pkg.packageJson.name);
      // If a package had a prerelease, but didn't trigger a version bump in the regular release,
      // we want to give it a patch release.
      // Detailed explanation at https://github.com/changesets/changesets/pull/382#discussion_r434434182
      if (preVersion != null && preVersion !== 0) {
        const existingRelease = releases.get(pkg.packageJson.name);
        if (!existingRelease) {
          releases.set(pkg.packageJson.name, {
            name: pkg.packageJson.name,
            type: "patch",
            oldVersion: pkg.packageJson.version,
            changesets: [],
          });
        } else if (existingRelease.type === "none") {
          existingRelease.type = "patch";
        }
      }
    }
  }

  // Caching the snapshot version here and use this if it is snapshot release
  const snapshotSuffix =
    snapshot && getSnapshotSuffix(config.snapshot.prereleaseTemplate, snapshot);

  return {
    changesets: relevantChangesets,
    releases: Array.from(releases.values(), (incompleteRelease) => {
      return {
        ...incompleteRelease,
        newVersion: snapshotSuffix
          ? getSnapshotVersion(
              incompleteRelease,
              preInfo,
              config.snapshot.useCalculatedVersion,
              snapshotSuffix,
            )
          : getNewVersion(incompleteRelease, preInfo),
      };
    }),
    preState: preInfo?.state,
  };
}

function getRelevantChangesets(
  changesets: NewChangeset[],
  packagesByName: Map<string, Package>,
  config: Config,
  preState: PreState | undefined,
): NewChangeset[] {
  for (const changeset of changesets) {
    // Using the following 2 arrays to decide whether a changeset
    // contains both skipped and not skipped packages
    const skippedPackages = [];
    const notSkippedPackages = [];
    for (const release of changeset.releases) {
      // this acts as an early validation in this package so we don't throw an internal error here
      const packageByName = mapGetOrThrow(
        packagesByName,
        release.name,
        `Found changeset ${changeset.id} for package ${release.name} which is not in the workspace`,
      );

      if (
        shouldSkipPackage(packageByName, {
          ignore: config.ignore,
          allowPrivatePackages: config.privatePackages.version,
        })
      ) {
        skippedPackages.push(release.name);
      } else {
        notSkippedPackages.push(release.name);
      }
    }

    if (skippedPackages.length > 0 && notSkippedPackages.length > 0) {
      throw new Error(
        `Found mixed changeset ${changeset.id}\n` +
          `Found ignored packages: ${skippedPackages.join(" ")}\n` +
          `Found not ignored packages: ${notSkippedPackages.join(" ")}\n` +
          "Mixed changesets that contain both ignored and not ignored packages are not allowed",
      );
    }
  }

  if (preState && preState.mode !== "exit") {
    return changesets.filter((changeset) => !changeset.id.startsWith("pre/"));
  }

  return changesets;
}

function getHighestPreVersion(
  groupKind: "linked" | "fixed",
  packageGroup: PackageGroup,
  packagesByName: Map<string, Package>,
): number {
  let highestPreVersion = 0;
  for (const pkgName of packageGroup) {
    const pkg = mapGetOrThrowInternal(
      packagesByName,
      pkgName,
      `Could not find package named "${pkgName}" listed in ${groupKind} group ${JSON.stringify(
        packageGroup,
      )}`,
    );
    highestPreVersion = Math.max(
      getPreVersion(pkg.packageJson.version),
      highestPreVersion,
    );
  }
  return highestPreVersion;
}

function getPreInfo(
  packagesByName: Map<string, Package>,
  config: Config,
  preState: PreState | undefined,
): PreInfo | undefined {
  if (preState == null) {
    return;
  }

  // Populate preVersion
  // preVersion is the map between package name and its next pre version number.
  const preVersions = new Map<string, number>();
  for (const [, pkg] of packagesByName) {
    if (
      shouldSkipPackage(pkg, {
        ignore: config.ignore,
        allowPrivatePackages: config.privatePackages.version,
      })
    ) {
      continue;
    }
    preVersions.set(
      pkg.packageJson.name,
      getPreVersion(pkg.packageJson.version),
    );
  }
  for (const fixedGroup of config.fixed) {
    const highestPreVersion = getHighestPreVersion(
      "fixed",
      fixedGroup,
      packagesByName,
    );
    for (const fixedPackage of fixedGroup) {
      preVersions.set(fixedPackage, highestPreVersion);
    }
  }
  for (const linkedGroup of config.linked) {
    const highestPreVersion = getHighestPreVersion(
      "linked",
      linkedGroup,
      packagesByName,
    );
    for (const linkedPackage of linkedGroup) {
      preVersions.set(linkedPackage, highestPreVersion);
    }
  }

  return {
    state: preState,
    preVersions,
  };
}

/** @deprecated Use named export `assembleReleasePlan` instead */
const assembleReleasePlanDefault = assembleReleasePlan;
export default assembleReleasePlanDefault;
