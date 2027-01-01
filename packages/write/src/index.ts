import fs from "node:fs/promises";
import path from "node:path";
import { detect as detectFormatter, format } from "@changesets/format";
import type { Changeset, Config } from "@changesets/types";
import { humanId } from "human-id";
import * as yaml from "yaml";

async function getFormatter(
  config: Config["format"],
  cwd: string,
): Promise<(patterns: string[]) => Promise<void>> {
  if (config === false) return async () => {};

  const formatter =
    config === "auto"
      ? await detectFormatter({
          cwd,
        })
      : config;
  if (!formatter) return async () => {};

  return async (patterns: string[]) => {
    await format(patterns, { cwd, formatter });
  };
}

export async function writeChangeset(
  { summary, releases, metadata }: Changeset,
  rootDir: string,
  options?: { format?: Config["format"] },
): Promise<string> {
  const changesetBase = path.resolve(rootDir, ".changeset");
  const formatter = await getFormatter(options?.format ?? "auto", rootDir);

  const packagesFrontmatter = Object.fromEntries(
    releases.map((release) => [release.name, release.type]),
  );
  const frontmatter = {
    ...packagesFrontmatter,
    _: metadata,
  };
  const frontmatterString = yaml
    .stringify(frontmatter, {
      singleQuote: false,
      aliasDuplicateObjects: false,
    })
    .trim();

  const changesetContents = `
---
${frontmatterString}
---

${summary}
`.trimStart();

  await fs.mkdir(changesetBase, { recursive: true });

  let firstError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    // Worth understanding that the ID merely needs to be a unique hash to avoid git conflicts
    // experimenting with human readable ids to make finding changesets easier
    const changesetID = humanId({ separator: "-", capitalize: false });
    const newChangesetPath = path.resolve(changesetBase, `${changesetID}.md`);

    try {
      // oxlint-disable-next-line no-await-in-loop
      await fs.writeFile(newChangesetPath, changesetContents, { flag: "wx" });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      firstError ??= err;
      continue;
    }

    // oxlint-disable-next-line no-await-in-loop
    await formatter([newChangesetPath]);
    return changesetID;
  }

  throw firstError;
}

/** @deprecated Use named export `writeChangeset` instead */
const writeChangesetDefault = writeChangeset;
export default writeChangesetDefault;
