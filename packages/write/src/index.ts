import fs from "node:fs/promises";
import path from "node:path";
import { detect as detectFormatter, format } from "@changesets/format";
import type {
  Changeset,
  Config,
  FormatOptions,
  FormatterName,
} from "@changesets/types";
import { humanId } from "human-id";
import * as yaml from "yaml";

async function getFormatter(
  config: Config["format"],
  cwd: string,
): Promise<(patterns: string[]) => Promise<void>> {
  if (config === false) return async () => {};

  const [name, options]: [FormatterName | "auto", FormatOptions | undefined] =
    Array.isArray(config) ? config : [config, undefined];
  const formatter =
    name === "auto"
      ? await detectFormatter({
          cwd,
        })
      : name;
  if (!formatter) return async () => {};

  const extraArgs = options?.extraArgs ?? [];

  return async (patterns: string[]) => {
    await format(patterns, { cwd, formatter, extraArgs });
  };
}

export async function writeChangeset(
  { summary, releases, metadata }: Changeset,
  rootDir: string,
  options?: { format?: Config["format"] },
): Promise<string> {
  const changesetBase = path.resolve(rootDir, ".changeset");

  // Worth understanding that the ID merely needs to be a unique hash to avoid git conflicts
  // experimenting with human readable ids to make finding changesets easier
  const changesetID = humanId({
    separator: "-",
    capitalize: false,
  });

  const formatter = await getFormatter(options?.format ?? "auto", rootDir);
  const newChangesetPath = path.resolve(changesetBase, `${changesetID}.md`);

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

  await fs.mkdir(path.dirname(newChangesetPath), { recursive: true });
  await fs.writeFile(newChangesetPath, changesetContents);
  await formatter([newChangesetPath]);

  return changesetID;
}

/** @deprecated Use named export `writeChangeset` instead */
const writeChangesetDefault = writeChangeset;
export default writeChangesetDefault;
