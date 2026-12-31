import path from "node:path";
import c from "@changesets/color";
import type { Package, Packages, PackageJSON } from "@changesets/types";
import Range from "semver/classes/range.js";
import { parseWorkspaceAlias } from "./workspace-alias.ts";

const DEPENDENCY_TYPES = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const getAllDependencies = (
  config: PackageJSON,
  ignoreDevDependencies: boolean,
) => {
  const allDependencies = new Map<string, string>();

  for (const type of DEPENDENCY_TYPES) {
    const deps = config[type];
    if (!deps) continue;

    for (const name of Object.keys(deps)) {
      const depRange = deps[name];
      if (
        type === "devDependencies" &&
        (ignoreDevDependencies ||
          depRange.startsWith("link:") ||
          depRange.startsWith("file:"))
      ) {
        continue;
      }

      allDependencies.set(name, depRange);
    }
  }

  return allDependencies;
};

const isProtocolRange = (range: string) => range.includes(":");

const getValidRange = (potentialRange: string) => {
  if (isProtocolRange(potentialRange)) {
    return null;
  }

  try {
    return new Range(potentialRange);
  } catch {
    return null;
  }
};

export function getDependencyGraph(
  packages: Packages,
  rootPackage: Package,
  {
    ignoreDevDependencies = false,
    bumpVersionsWithWorkspaceProtocolOnly = false,
  }: {
    ignoreDevDependencies?: boolean;
    bumpVersionsWithWorkspaceProtocolOnly?: boolean;
  } = {},
): {
  graph: Map<string, { pkg: Package; dependencies: Array<string> }>;
  valid: boolean;
} {
  const graph = new Map<
    string,
    { pkg: Package; dependencies: Array<string> }
  >();
  let valid = true;

  const packagesByName: { [key: string]: Package } = {
    [rootPackage.packageJson.name]: rootPackage,
  };
  const relativePathsByName: { [key: string]: string } = {
    [rootPackage.packageJson.name]: ".",
  };

  const queue = [rootPackage];

  for (const pkg of packages.packages) {
    queue.push(pkg);
    packagesByName[pkg.packageJson.name] = pkg;
    relativePathsByName[pkg.packageJson.name] = path
      .relative(rootPackage.dir, pkg.dir)
      .replace(/\\/g, "/");
  }

  for (const pkg of queue) {
    const { name } = pkg.packageJson;
    const dependencies: string[] = [];
    const allDependencies = getAllDependencies(
      pkg.packageJson,
      ignoreDevDependencies,
    );

    for (const [key, rawDepRange] of allDependencies) {
      let depName = key;
      let depRange = rawDepRange;
      const alias = parseWorkspaceAlias(depRange);
      if (alias) {
        depName = alias.name;
        depRange = `workspace:${alias.range}`;
      }
      const match = packagesByName[depName];
      if (!match) continue;

      const expected = match.packageJson.version;
      const usesWorkspaceRange = depRange.startsWith("workspace:");

      if (usesWorkspaceRange) {
        depRange = depRange.replace(/^workspace:/, "");

        if (depRange === "*" || depRange === "^" || depRange === "~") {
          if (!dependencies.includes(depName)) dependencies.push(depName);
          continue;
        }

        if (path.posix.normalize(depRange) === relativePathsByName[depName]) {
          if (!dependencies.includes(depName)) dependencies.push(depName);
          continue;
        }

        if (!getValidRange(depRange)) {
          valid = false;
          // TODO: replace with returning errors/warnings
          console.error(
            `Package ${c.blue(name)} must depend on the current version of ${c.blue(depName)}: ${c.green(expected)} vs ${c.red(rawDepRange)}`,
          );
          continue;
        }
      } else if (bumpVersionsWithWorkspaceProtocolOnly) {
        continue;
      }

      const range = getValidRange(depRange);

      if ((range && !range.test(expected)) || isProtocolRange(depRange)) {
        valid = false;
        // TODO: replace with returning errors/warnings
        console.error(
          `Package ${c.blue(name)} must depend on the current version of ${c.blue(depName)}: ${c.green(expected)} vs ${c.red(rawDepRange)}`,
        );
        continue;
      }

      // `depRange` could have been a tag and if a tag has been used there might have been a reason for that
      // we should not count this as a local monorepro dependant
      if (!range) {
        continue;
      }

      if (!dependencies.includes(depName)) dependencies.push(depName);
    }

    graph.set(name, { pkg, dependencies });
  }
  return { graph, valid };
}
