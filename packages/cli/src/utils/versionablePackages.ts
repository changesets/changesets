import {
  getChangedPackagesSinceRef,
  getDefaultBranchName,
} from "@changesets/git";
import { shouldSkipPackage } from "@changesets/should-skip-package";
import type { Config } from "@changesets/types";
import { exec } from "tinyexec";

async function resolveConfiguredBaseBranch(
  cwd: string,
  branch: string,
): Promise<string> {
  if (branch === "HEAD" || branch.startsWith("refs/")) return branch;

  const localRef = `refs/heads/${branch}`;
  const remotePrefix = "refs/remotes/";
  const shorthandRef = `${remotePrefix}${branch}`;
  const nodeOptions = { cwd };
  const { stdout, exitCode } = await exec(
    "git",
    [
      "for-each-ref",
      "--format=%(refname)",
      localRef,
      shorthandRef,
      `${remotePrefix}**/${branch}`,
    ],
    { nodeOptions },
  );
  const matchingRefs = stdout.replace(/\r?\n$/, "");
  if (exitCode !== 0 || !matchingRefs) return branch;

  const refs = new Set(matchingRefs.split(/\r?\n/));
  if (refs.has(localRef)) return localRef;

  const { stdout: remotes } = await exec("git", ["remote"], { nodeOptions });
  const trackingRefs = remotes
    .replace(/\r?\n$/, "")
    .split(/\r?\n/)
    .map((remote) => `${remotePrefix}${remote}/${branch}`)
    .filter((ref) => refs.has(ref));
  if (trackingRefs.length === 1 && !refs.has(shorthandRef)) {
    return trackingRefs[0];
  }

  // When more than one ref matches, prefer the origin default that init detects.
  const originRef = `${remotePrefix}origin/${branch}`;
  if (
    trackingRefs.includes(originRef) &&
    (await getDefaultBranchName(cwd)) === branch
  ) {
    return originRef;
  }
  return branch;
}

export async function getVersionableChangedPackages(
  config: Config,
  {
    cwd,
    ref,
  }: {
    cwd: string;
    ref?: string;
  },
) {
  const changedPackages = await getChangedPackagesSinceRef({
    ref: ref ?? (await resolveConfiguredBaseBranch(cwd, config.baseBranch)),
    changedFilePatterns: config.changedFilePatterns,
    cwd,
  });
  return changedPackages.filter(
    (pkg) =>
      !shouldSkipPackage(pkg, {
        ignore: config.ignore,
        allowPrivatePackages: config.privatePackages.version,
      }),
  );
}
