import type { ChangelogFunctions } from "@changesets/types";

const changelogFunctions: ChangelogFunctions = {
  getReleaseLine: (changeset) => {
    const [firstLine, ...futureLines] = changeset.summary
      .split("\n")
      .map((l) => l.trimEnd());

    let returnVal = `- ${
      changeset.commit ? `${changeset.commit.slice(0, 7)}: ` : ""
    }${firstLine}`;

    if (futureLines.length > 0) {
      returnVal += `\n${futureLines.map((l) => `  ${l}`).join("\n")}`;
    }

    return returnVal;
  },
  getDependencyReleaseLine: (changesets, dependenciesUpdated) => {
    if (dependenciesUpdated.length === 0) return "";

    const lines = dependenciesUpdated.map(
      (dependency) => `  - ${dependency.name}@${dependency.newVersion}`,
    );

    if (changesets.length > 0) {
      const commits = new Set<string>();
      for (const { commit } of changesets) {
        if (commit) commits.add(commit);
      }
      const hashes = Array.from(commits, (commit) => commit.slice(0, 7));
      lines.unshift(
        `- Updated dependencies${hashes.length ? ` [${hashes.join(", ")}]` : ""}`,
      );
    }

    return lines.join("\n");
  },
};

// ChangelogFunctions require a default export
export default changelogFunctions;
