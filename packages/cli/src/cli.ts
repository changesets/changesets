import { parseArgs } from "node:util";
// this json import requires that the package is built _after_ bumping versions before publishing
import manifest from "@changesets/cli/package.json" with { type: "json" };
import c from "@changesets/color";
import { log } from "@clack/prompts";
import { cac } from "cac";
import { ExitError } from "../../errors/src/index.ts";

export const cli = cac("changeset");

cli.version(manifest.version);
cli.help((sections) => {
  // Show nicer help message title
  sections[0] = { body: `🦋 changeset v${manifest.version}` };
});

// Simplify the version output compared to the default
cli.globalCommand.outputVersion = () => console.info(manifest.version);

function normalizeOptions(
  options: Record<string, unknown>,
  { array }: { array?: string[] } = {},
) {
  // Do not allow positional arguments in options
  delete options["--"];

  for (const key in options) {
    // Remove aliases
    if (options[key] == null || key.length === 1) {
      delete options[key];
      continue;
    }

    // If the flag is expected to be an array, ensure it's an array.
    // Also expand comma-separated values so that e.g. `--minor pkg1,pkg2`
    // is treated the same as `--minor pkg1 --minor pkg2`.
    if (array?.includes(key)) {
      const v = options[key];
      const values = Array.isArray(v)
        ? v.map(String)
        : [
            // those won't actually be objects and we want to stringify other primitive types
            // oxlint-disable-next-line typescript/no-base-to-string
            String(v),
          ];
      options[key] = values.flatMap((value) =>
        value
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean),
      );
    }
    // If a flag is passed multiple times (becoming an array), only take the last value.
    else if (Array.isArray(options[key])) {
      options[key] = options[key].at(-1);
    }

    // Do not be smart and auto cast for number-only strings, keep them as strings.
    // If we need some flags as numbers in the future, add a new `number` option like `array`.
    if (typeof options[key] === "number") {
      options[key] = String(options[key]);
    }
  }

  return options;
}

function readIncludeValues(args: string[]): string[] | undefined {
  // CAC converts numeric-looking option values before passing them to the action.
  const { tokens } = parseArgs({
    args,
    options: { include: { type: "string" } },
    strict: false,
    tokens: true,
  });
  const include: string[] = [];
  for (const token of tokens) {
    if (token.kind !== "option" || token.name !== "include") continue;

    const { value, inlineValue } = token;
    if (!value?.trim() || (!inlineValue && value.startsWith("-"))) {
      return undefined;
    }
    include.push(value);
  }
  return include.length > 0 ? include : undefined;
}

function withEnvOptions(options: Record<string, unknown>) {
  if (options.output == null && process.env.CHANGESETS_OUTPUT) {
    options.output = process.env.CHANGESETS_OUTPUT;
  }
}

cli
  .command("init", "Initialize a new changesets setup")
  .action(async (options) => {
    normalizeOptions(options);
    const { init } = await import("./commands/init/index.ts");
    await init(options);
  });

cli
  .command("add", "Add a new changeset (default)")
  .usage("[command] [options]")
  .example("  $ changeset -m 'Description'")
  .example("  $ changeset --open --since main")
  .alias("!") // special alias for default command
  .option("--empty", "Add an empty changeset")
  .option("--open", "Open the changeset in the editor after creating it")
  .option(
    "--since <branch>",
    "Detect changed packages since the provided git ref",
  )
  .option("-m, --message <text>", "Directly provide a message to the changeset")
  .option("--major <pkg>", "Package(s) to major bump (comma-separated)")
  .option("--minor <pkg>", "Package(s) to minor bump (comma-separated)")
  .option("--patch <pkg>", "Package(s) to patch bump (comma-separated)")
  .action(async (options) => {
    normalizeOptions(options, { array: ["major", "minor", "patch"] });
    const { add } = await import("./commands/add/index.ts");
    await add(options);
  });

cli
  .command("version", "Version packages and create changelogs")
  .example("  $ changeset version")
  .example("  $ changeset version --snapshot 'pr#123'")
  .option("--ignore <pkg>", "Packages to ignore")
  .option("--include <pkg>", "Packages to include (all others are ignored)")
  .option("--snapshot [name]", "Create a snapshot prerelease")
  .option(
    "--snapshot-prerelease-template <template>",
    "Template for snapshot prerelease",
  )
  .option(
    "--allow-no-changes",
    "Exit with code 0 instead of 1 if there are no changesets",
  )
  .action(async (options) => {
    if (options.include != null) {
      const include = readIncludeValues(cli.rawArgs.slice(2));
      if (include == null) {
        log.error("The `--include` option requires a nonempty package name.");
        throw new ExitError(1);
      }
      options.include = include;
    }
    normalizeOptions(options, { array: ["ignore", "include"] });
    const { version } = await import("./commands/version/index.ts");
    await version(options);
  });

cli
  .command("publish", "Publish packages to npm and create git tags")
  .example("  $ changeset publish --otp 123456")
  .example("  $ changeset publish --tag beta")
  .option("--otp <code>", "One time password for npm publish")
  .option("--tag <name>", "Publish with the given npm dist-tag")
  .option("--from-pack-dir <dir>", "Publish from a packed output directory")
  .option("--git-tag", "Create a git tag for the release", { default: true })
  .option("--stage", "Stage packages for approval instead of publishing")
  .action(async (options) => {
    withEnvOptions(normalizeOptions(options));
    const { publish } = await import("./commands/publish/index.ts");
    await publish(options);
  });

cli
  .command("publish-plan", "Show packages that are ready to publish or tag")
  .option(
    "-o, --output <file>",
    "Output the publish plan as JSON to a file [experimental]",
  )
  .action(async (options) => {
    withEnvOptions(normalizeOptions(options));
    const { publishPlan } = await import("./commands/publish-plan/index.ts");
    await publishPlan(options);
  });

cli
  .command("pack", "Pack publishable packages into tarballs")
  .option(
    "--from-publish-plan <file>",
    "Read the publish plan from a JSON file",
  )
  .option("--out-dir <dir>", "Write pack output into this directory")
  .action(async (options) => {
    normalizeOptions(options);
    if (!options.outDir) {
      log.error("The --out-dir option is required.");
      throw new ExitError(1);
    }
    const { pack } = await import("./commands/pack/index.ts");
    await pack(options);
  });

cli
  .command("status", "Show the changesets that currently exist")
  .example("  $ changeset status --verbose")
  .option("--since <branch>", "Show changesets since the provided git ref")
  .option("-v, --verbose", "Show more information about the changesets")
  .option("-o, --output <file>", "Output the status as JSON to a file")
  .option(
    "--allow-no-changes",
    "Exit with code 0 instead of 1 if there are no changesets",
  )
  .action(async (options) => {
    withEnvOptions(normalizeOptions(options));
    const { status } = await import("./commands/status/index.ts");
    await status(options);
  });

cli
  .command("git-tag", "Create git tags for the current version of all packages")
  .alias("tag")
  .action(async (options) => {
    if (cli.matchedCommandName === "tag") {
      log.warn(
        "The 'tag' command is deprecated. Please use 'git-tag' instead.",
      );
    }
    withEnvOptions(normalizeOptions(options));
    const { gitTag } = await import("./commands/git-tag/index.ts");
    await gitTag(options);
  });

cli
  .command(
    "pre <enter|exit> [tag]",
    "Enter or exit prerelease mode (tag required for enter)",
  )
  .action(async (command: string, tag: string | undefined, options) => {
    normalizeOptions(options);

    if (command !== "enter" && command !== "exit") {
      log.error(
        `Only ${c.cyan("enter")} or ${c.cyan("exit")} is accepted after pre`,
      );
      throw new ExitError(1);
    }

    if (command === "enter" && typeof tag !== "string") {
      log.error(`A tag must be passed when using pre enter`);
      throw new ExitError(1);
    }

    const { pre } = await import("./commands/pre/index.ts");
    await pre({ ...options, command, tag });
  });
