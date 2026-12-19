import fs from "node:fs/promises";
import path from "node:path";
import { assembleReleasePlan } from "@changesets/assemble-release-plan";
import c from "@changesets/color";
import { ExitError } from "@changesets/errors";
import { getDivergedCommit } from "@changesets/git";
import { readPreState } from "@changesets/pre";
import { readChangesets } from "@changesets/read";
import type { ComprehensiveRelease, ReleasePlan } from "@changesets/types";
import { log } from "@clack/prompts";
import { getPackages } from "@manypkg/get-packages";
import { patchCoordinates } from "@mattbusel/throng-review/coordinates";
import { exec } from "tinyexec";
import { readConfig } from "../../utils/read-config.ts";
import { getVersionableChangedPackages } from "../../utils/versionablePackages.ts";
import { ensureChangesetFolder } from "../shared.ts";

export interface StatusOptions {
  cwd?: string;
  since?: string;
  verbose?: boolean;
  output?: string;
  allowNoChanges?: boolean;
}

// Only inspect one matching file, and only on the missing-changeset path.
// Keep the existing warning and exit status if a location is unavailable.
async function changeLocation(cwd: string, ref: string, file: string) {
  const relative = path.relative(cwd, file).split(path.sep).join("/");
  const display = relative.replace(/[\p{Cc}\p{Cf}]/gu, "?");
  try {
    const base = await getDivergedCommit(cwd, ref);
    const result = await exec(
      "git",
      [
        "--literal-pathspecs",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--unified=0",
        base,
        "--",
        relative,
      ],
      { nodeOptions: { cwd } },
    );
    if (result.exitCode === 0) {
      for (const row of patchCoordinates(result.stdout)) {
        if (row.type === "added") return display + ":" + row.newLine;
      }
    }
  } catch {
    // Binary files, deleted files and Git errors still have a useful path.
  }
  return display;
}

export async function status(
  options?: StatusOptions,
): Promise<ReleasePlan | undefined> {
  const cwd = options?.cwd ?? process.cwd();

  const packages = await getPackages(cwd);
  await ensureChangesetFolder(packages.rootDir);

  const config = await readConfig(packages);
  const [changesets, preState] = await Promise.all([
    readChangesets(packages.rootDir, options?.since),
    readPreState(packages.rootDir),
  ]);

  const releasePlan = assembleReleasePlan(
    changesets,
    packages,
    config,
    preState,
  );
  const examples = new Map<string, string>();
  const changedPackages = await getVersionableChangedPackages(config, {
    cwd: packages.rootDir,
    ref: options?.since,
    onMatchedFile: (pkg, file) =>
      examples.set(pkg.dir, path.join(pkg.dir, file)),
  });

  if (changedPackages.length > 0 && releasePlan.changesets.length === 0) {
    const example = examples.get(changedPackages[0].dir);
    const location =
      example &&
      (await changeLocation(
        packages.rootDir,
        options?.since ?? config.baseBranch,
        example,
      ));
    log.warn(
      `
Some packages have been changed but no changesets were found. Run ${c.cyan("changeset add")} to resolve this error.${location ? "\nExample change: " + location : ""}
If this change doesn't need a release, run ${c.cyan("changeset add --empty")}.
      `.trim(),
    );

    if (options?.allowNoChanges) return;

    throw new ExitError(1);
  }

  if (options?.output) {
    await fs.writeFile(
      path.resolve(cwd, options.output),
      JSON.stringify(releasePlan, undefined, 2),
    );
    return;
  }

  printStatus(
    releasePlan.releases.toSorted((a, b) => a.name.localeCompare(b.name)),
    options?.verbose,
  );

  return releasePlan;
}

function printStatus(releases: ComprehensiveRelease[], verbose?: boolean) {
  log.info(
    `
Packages to be bumped:
${printPackageList(releases, verbose)}
    `.trim(),
  );
}

const typeColors = {
  major: c.red,
  minor: c.green,
  patch: c.blue,
} as const;

function printPackageList(releases: ComprehensiveRelease[], verbose?: boolean) {
  const majors = releases.filter((r) => r.type === "major");
  const minors = releases.filter((r) => r.type === "minor");
  const patches = releases.filter((r) => r.type === "patch");

  return (
    [
      ["major", majors],
      ["minor", minors],
      ["patch", patches],
    ] as const
  )
    .map(([type, releases]) => {
      if (releases.length === 0) return "";

      const lines = [`- ${typeColors[type](type)}`];

      releases.forEach(({ name, newVersion, changesets }) => {
        const addedLineIndex = lines.push(`  - ${c.cyan(name)}`) - 1;

        if (verbose) {
          lines[addedLineIndex] += ` -> ${c.green(newVersion)}`;
          lines.push(
            ...changesets.map(
              (changeset) => `    - ${c.blue(`.changeset/${changeset}.md`)}`,
            ),
          );
        }
      });

      return lines.flat().join("\n").trim();
    })
    .join("\n")
    .trim();
}
