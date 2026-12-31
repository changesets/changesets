import c from "@changesets/color";
import * as git from "@changesets/git";
import type { Config, Packages } from "@changesets/types";
import {
  buildGitTag,
  getGitTagFormat,
  splitByTagStatus,
  type GitTagFormat,
} from "../../utils/gitTags.ts";
import type { OutputReporter } from "../../utils/output.ts";
import type { TagReleaseEntry } from "../publish-plan/getPublishPlan.ts";

type CreateGitTagsOptions = {
  packages: Packages;
  config: Pick<Config, "fixed">;
  releases: TagReleaseEntry[];
  reporter?: OutputReporter;
};

type CreateGitTagsResult = {
  format: GitTagFormat;
  tagged: TagReleaseEntry[];
  existing: TagReleaseEntry[];
};

export async function createGitTags(
  opts: CreateGitTagsOptions,
): Promise<CreateGitTagsResult> {
  const format = getGitTagFormat(opts.packages, opts.config);
  const { untagged, existing } = await splitByTagStatus(
    opts.packages.rootDir,
    format,
    opts.releases,
  );

  const newTags: TagReleaseEntry[] = [];
  // with the version-only format, multiple releases share a single tag
  const createdTags = new Set<string>();
  for (const entry of untagged) {
    const tagName = buildGitTag(format, entry);
    if (createdTags.has(tagName)) {
      continue;
    }
    createdTags.add(tagName);
    // oxlint-disable-next-line no-await-in-loop
    await git.tag(tagName, opts.packages.rootDir);
    opts.reporter?.write({
      type: "git-tag",
      tag: tagName,
      packageName: entry.name,
    });
    newTags.push(entry);
  }

  return { format, tagged: newTags, existing };
}

function buildTagMessage(format: GitTagFormat, pkg: TagReleaseEntry) {
  return format === "package"
    ? `${c.blue(pkg.name)}@${c.green(pkg.version)}`
    : c.cyan(`v${pkg.version}`);
}

export function formatGitTagResults(results: CreateGitTagsResult): string {
  const { format } = results;
  if (results.tagged.length === 0 && results.existing.length === 0) {
    return "Created git tags.";
  }

  const lines = [];
  if (results.tagged.length !== 0) {
    lines.push(
      "Created git tags:",
      ...new Set(
        results.tagged.map((entry) => `- ${buildTagMessage(format, entry)}`),
      ),
    );
  }
  if (results.existing.length !== 0) {
    lines.push(
      "Skipped tags (already exist):",
      ...new Set(
        results.existing.map((entry) => `- ${buildTagMessage(format, entry)}`),
      ),
    );
  }

  return lines.join("\n");
}
