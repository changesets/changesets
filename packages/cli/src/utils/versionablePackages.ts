import { getChangedPackagesSinceRef } from "@changesets/git";
import { shouldSkipPackage } from "@changesets/should-skip-package";
import type { Config, Package } from "@changesets/types";

export async function getVersionableChangedPackages(
  config: Config,
  {
    cwd,
    ref,
    onMatchedFile,
  }: {
    cwd: string;
    ref?: string;
    onMatchedFile?: (pkg: Package, file: string) => void;
  },
) {
  const changedPackages = await getChangedPackagesSinceRef({
    ref: ref ?? config.baseBranch,
    changedFilePatterns: config.changedFilePatterns,
    cwd,
    onMatchedFile,
  });
  return changedPackages.filter(
    (pkg) =>
      !shouldSkipPackage(pkg, {
        ignore: config.ignore,
        allowPrivatePackages: config.privatePackages.version,
      }),
  );
}
