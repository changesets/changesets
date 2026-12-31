import * as git from "@changesets/git";
import type { Config, Packages } from "@changesets/types";

type Release = {
  name: string;
  version: string;
};

/**
 * - `package`: one tag per package (`pkg-a@1.0.0`)
 * - `version`: a single version-only tag (`v1.0.0`)
 */
export type GitTagFormat = "package" | "version";

/**
 * Single-package repos use version-only tags. So do monorepos where every
 * package belongs to a single fixed group, since those are versioned as one unit.
 */
export function getGitTagFormat(
  packages: Packages,
  config: Pick<Config, "fixed">,
): GitTagFormat {
  if (packages.tool.type === "root") {
    return "version";
  }

  if (config.fixed.length === 1 && packages.packages.length > 0) {
    const fixedGroup = new Set(config.fixed[0]);
    if (
      packages.packages.every((pkg) => fixedGroup.has(pkg.packageJson.name))
    ) {
      return "version";
    }
  }

  return "package";
}

export function buildGitTag(format: GitTagFormat, { name, version }: Release) {
  return format === "package" ? `${name}@${version}` : `v${version}`;
}

export async function splitByTagStatus<T extends Release>(
  cwd: string,
  format: GitTagFormat,
  releases: readonly T[],
): Promise<{ untagged: T[]; existing: T[] }> {
  if (releases.length === 0) {
    return { untagged: [], existing: [] };
  }

  const localTags = await git.getAllTags(cwd);
  const tagStatuses = await Promise.all(
    releases.map(async (release) => {
      const tagName = buildGitTag(format, release);
      return (
        localTags.has(tagName) || (await git.remoteTagExists(tagName, cwd))
      );
    }),
  );

  const untagged: T[] = [];
  const existing: T[] = [];

  for (const [index, hasTag] of tagStatuses.entries()) {
    (hasTag ? existing : untagged).push(releases[index]);
  }

  return { untagged, existing };
}
