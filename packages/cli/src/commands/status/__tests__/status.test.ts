import fs from "node:fs/promises";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import * as git from "@changesets/git";
import { gitdir, outputFile, silenceLogsInBlock } from "@changesets/test-utils";
import type { ReleasePlan } from "@changesets/types";
import { writeChangeset } from "@changesets/write";
import { log } from "@clack/prompts";
import { exec } from "tinyexec";
import { afterEach, describe, expect, it, vi } from "vitest";
import { status } from "../index.ts";

vi.mock("@clack/prompts");
const mockedLogger = vi.mocked(log);

function replaceHumanIds(releaseObj: ReleasePlan | undefined) {
  if (!releaseObj) {
    return;
  }
  let counter = 0;
  const changesetNames = new Map<string, string>();

  return {
    ...releaseObj,
    changesets: releaseObj.changesets.map((changeset) => {
      if (changesetNames.get(changeset.id)) {
        throw new Error("Duplicate changeset id found: " + changeset.id);
      }
      const replacedId = `~changeset-${++counter}~`;
      changesetNames.set(changeset.id, replacedId);
      return {
        ...changeset,
        id: replacedId,
      };
    }),
    releases: releaseObj.releases.map((release) => ({
      ...release,
      changesets: release.changesets.map((id) => changesetNames.get(id) || id),
    })),
  };
}

describe("status", { tags: ["slow"] }, () => {
  silenceLogsInBlock();

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("should get the status for a simple changeset and return the release object", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({}),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-a/a.js"),
      'export default "updated a"',
    );
    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
    );
    await git.add(".", cwd);
    await git.commit("updated a", cwd);

    const releaseObj = await status({ cwd, since: "main" });
    expect(replaceHumanIds(releaseObj)).toMatchInlineSnapshot(`
      {
        "changesets": [
          {
            "id": "~changeset-1~",
            "releases": [
              {
                "name": "pkg-a",
                "type": "minor",
              },
            ],
            "summary": "This is a summary",
          },
        ],
        "preState": undefined,
        "releases": [
          {
            "changesets": [
              "~changeset-1~",
            ],
            "name": "pkg-a",
            "newVersion": "1.1.0",
            "oldVersion": "1.0.0",
            "type": "minor",
          },
        ],
      }
    `);
  });

  it("should get the status comparing to the base branch with undefined since", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({
        baseBranch: "main",
      }),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-a/a.js"),
      'export default "updated a"',
    );
    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
    );
    await git.add(".", cwd);
    await git.commit("updated a", cwd);

    const releaseObj = await status({ cwd });
    expect(replaceHumanIds(releaseObj)).toMatchInlineSnapshot(`
      {
        "changesets": [
          {
            "id": "~changeset-1~",
            "releases": [
              {
                "name": "pkg-a",
                "type": "minor",
              },
            ],
            "summary": "This is a summary",
          },
        ],
        "preState": undefined,
        "releases": [
          {
            "changesets": [
              "~changeset-1~",
            ],
            "name": "pkg-a",
            "newVersion": "1.1.0",
            "oldVersion": "1.0.0",
            "type": "minor",
          },
        ],
      }
    `);
  });

  describe("missing changesets", () => {
    it("should warn and exit with code 1 by default", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          name: "root-pkg",
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
          version: "1.0.0",
        }),
        ".changeset/config.json": JSON.stringify({}),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      await outputFile(
        path.join(cwd, "packages/pkg-a/a.js"),
        'export default "updated a"',
      );

      await git.add(".", cwd);
      await git.commit("updated a", cwd);

      const promise = status({ cwd, since: "main" });
      await expect(promise).rejects.toThrow();
    });

    it("should warn and exit with code 0 if --allow-no-changes is passed", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          name: "root-pkg",
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
          version: "1.0.0",
        }),
        ".changeset/config.json": JSON.stringify({}),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      await outputFile(
        path.join(cwd, "packages/pkg-a/a.js"),
        'export default "updated a"',
      );

      await git.add(".", cwd);
      await git.commit("updated a", cwd);

      const promise = status({ cwd, since: "main", allowNoChanges: true });
      await expect(promise).resolves.toBeUndefined();
    });
  });

  it("should not exit early with a non-zero error code when there are no changed packages", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({}),
    });

    vi.spyOn(process, "exit").mockImplementation((() => {}) as never);

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    const releaseObj = await status({ cwd, since: "main" });

    expect(process.exit).not.toHaveBeenCalled();
    expect(releaseObj).toEqual({
      changesets: [],
      releases: [],
      preState: undefined,
    });
  });

  it("should not exit early with a non-zero code when there are changed packages and also a changeset", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({}),
    });

    vi.spyOn(process, "exit").mockImplementation((() => {}) as never);

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-a/a.js"),
      'export default "updated a"',
    );
    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
    );

    await git.add(".", cwd);
    await git.commit("updated a", cwd);

    await status({ cwd, since: "main" });

    expect(process.exit).not.toHaveBeenCalled();
  });

  it("should warn when a changeset references a package that is not going to be released", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      "packages/pkg-b/package.json": JSON.stringify({
        name: "pkg-b",
        private: true,
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({
        privatePackages: {
          version: false,
        },
      }),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-b", type: "minor" }],
      },
      cwd,
    );
    await git.add(".", cwd);
    await git.commit("updated b", cwd);

    const releaseObj = await status({ cwd, since: "main" });

    expect(releaseObj?.releases).toEqual([]);
    expect(mockedLogger.warn).toHaveBeenCalledTimes(1);
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "The following changesets contain a package that is not going to be released as they are skipped:",
      ),
    );
    expect(mockedLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("pkg-b"),
    );
  });

  it("should not warn when a changeset references a package that is going to be released", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      "packages/pkg-b/package.json": JSON.stringify({
        name: "pkg-b",
        private: true,
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({
        privatePackages: {
          version: false,
        },
      }),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
    );
    await git.add(".", cwd);
    await git.commit("updated a", cwd);

    const releaseObj = await status({ cwd, since: "main" });

    expect(releaseObj?.releases).toHaveLength(1);
    expect(mockedLogger.warn).not.toHaveBeenCalled();
  });

  it("should not warn about empty changesets", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({}),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [],
      },
      cwd,
    );
    await git.add(".", cwd);
    await git.commit("added empty changeset", cwd);

    await status({ cwd, since: "main" });

    expect(mockedLogger.warn).not.toHaveBeenCalled();
  });

  it("should reject a changeset that mixes skipped and released packages", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      "packages/pkg-b/package.json": JSON.stringify({
        name: "pkg-b",
        private: true,
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({
        privatePackages: {
          version: false,
        },
      }),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [
          { name: "pkg-a", type: "minor" },
          { name: "pkg-b", type: "minor" },
        ],
      },
      cwd,
    );
    await git.add(".", cwd);
    await git.commit("updated a and b", cwd);

    // The release plan refuses this shape before `status` can warn about it,
    // so the skipped half of a mixed changeset is never dropped silently.
    await expect(status({ cwd, since: "main" })).rejects.toThrow(
      /Found mixed changeset/,
    );
  });

  it("shows the next version and changeset path only in verbose output", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({}),
      ".changeset/quiet-owl.md":
        '---\n"pkg-a": minor\n---\n\nThis is a summary\n',
    });

    const info = vi.spyOn(log, "info").mockImplementation(() => {});

    await status({ cwd });
    await status({ cwd, verbose: true });

    expect(
      info.mock.calls.map(([message]) => stripVTControlCharacters(message)),
    ).toEqual([
      "Packages to be bumped:\n- minor\n  - pkg-a",
      "Packages to be bumped:\n- minor\n  - pkg-a -> 1.1.0\n    - .changeset/quiet-owl.md",
    ]);
  });

  it("should respect the output flag", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({}),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-a/a.js"),
      'export default "updated a"',
    );

    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
    );

    await git.add(".", cwd);
    await git.commit("updated a", cwd);

    const output = "nonsense.json";

    const probsUndefined = await status({ cwd, since: "main", output });

    const releaseObj = await fs.readFile(path.join(cwd, output), "utf8");

    expect(probsUndefined).toEqual(undefined);
    expect(replaceHumanIds(JSON.parse(releaseObj))).toMatchInlineSnapshot(`
      {
        "changesets": [
          {
            "id": "~changeset-1~",
            "releases": [
              {
                "name": "pkg-a",
                "type": "minor",
              },
            ],
            "summary": "This is a summary",
          },
        ],
        "releases": [
          {
            "changesets": [
              "~changeset-1~",
            ],
            "name": "pkg-a",
            "newVersion": "1.1.0",
            "oldVersion": "1.0.0",
            "type": "minor",
          },
        ],
      }
    `);
  });

  it("should not exit early with a non-zero error code when there are no changed packages matching the pattern", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      ".changeset/config.json": JSON.stringify({
        changedFilePatterns: ["src/**"],
      }),
    });

    vi.spyOn(process, "exit").mockImplementation((() => {}) as never);

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-a/unrelated.json"),
      JSON.stringify({}),
    );

    await git.add(".", cwd);
    await git.commit("add unrelated thing", cwd);

    const releaseObj = await status({ cwd, since: "main" });

    expect(process.exit).not.toHaveBeenCalled();
    expect(releaseObj).toEqual({
      changesets: [],
      releases: [],
      preState: undefined,
    });
  });

  it("should exit early with a non-zero error code when there are changed packages matching the pattern but no changesets", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      "packages/pkg-a/src/a.js": 'export default "a"',
      ".changeset/config.json": JSON.stringify({
        changedFilePatterns: ["src/**"],
      }),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-a/src/a.js"),
      'export default "updated a"',
    );

    await git.add(".", cwd);
    await git.commit("updated a", cwd);

    const promise = status({ cwd, since: "main" });
    await expect(promise).rejects.toThrow();
  });

  it("should not exit early with a non-zero error code when there are changed packages matching the pattern and appropriate changeset", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      "packages/pkg-a/src/a.js": 'export default "a"',
      ".changeset/config.json": JSON.stringify({
        changedFilePatterns: ["src/**"],
      }),
    });

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-a/a.js"),
      'export default "updated a"',
    );
    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
    );
    await git.add(".", cwd);
    await git.commit("updated a", cwd);

    const releaseObj = await status({ cwd, since: "main" });
    expect(replaceHumanIds(releaseObj)).toMatchInlineSnapshot(`
      {
        "changesets": [
          {
            "id": "~changeset-1~",
            "releases": [
              {
                "name": "pkg-a",
                "type": "minor",
              },
            ],
            "summary": "This is a summary",
          },
        ],
        "preState": undefined,
        "releases": [
          {
            "changesets": [
              "~changeset-1~",
            ],
            "name": "pkg-a",
            "newVersion": "1.1.0",
            "oldVersion": "1.0.0",
            "type": "minor",
          },
        ],
      }
    `);
  });

  it("should not exit early with a non-zero error code when only changed packages are ignored", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      "packages/pkg-a/src/a.js": 'export default "a"',
      "packages/pkg-b/package.json": JSON.stringify({
        name: "pkg-b",
        version: "1.0.0",
      }),
      "packages/pkg-b/src/b.js": 'export default "b"',
      ".changeset/config.json": JSON.stringify({
        ignore: ["pkg-b"],
      }),
    });

    vi.spyOn(process, "exit").mockImplementation((() => {}) as never);

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-b/b.js"),
      'export default "updated b"',
    );
    await git.add(".", cwd);
    await git.commit("updated b", cwd);

    const releaseObj = await status({ cwd, since: "main" });

    expect(process.exit).not.toHaveBeenCalled();
    expect(releaseObj).toEqual({
      changesets: [],
      releases: [],
      preState: undefined,
    });
  });

  it("should not exit early with a non-zero error code when only changed packages are private and versioning for private packages is turned off", async () => {
    const cwd = await gitdir({
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
        workspaces: ["packages/*"],
      }),
      "package-lock.json": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
      "packages/pkg-a/src/a.js": 'export default "a"',
      "packages/pkg-b/package.json": JSON.stringify({
        name: "pkg-b",
        private: true,
        version: "1.0.0",
      }),
      "packages/pkg-b/src/b.js": 'export default "b"',
      ".changeset/config.json": JSON.stringify({
        privatePackages: {
          version: false,
        },
      }),
    });

    vi.spyOn(process, "exit").mockImplementation((() => {}) as never);

    await exec("git", ["checkout", "-b", "new-branch"], {
      nodeOptions: { cwd },
    });

    await outputFile(
      path.join(cwd, "packages/pkg-b/b.js"),
      'export default "updated b"',
    );
    await git.add(".", cwd);
    await git.commit("updated b", cwd);

    const releaseObj = await status({ cwd, since: "main" });

    expect(process.exit).not.toHaveBeenCalled();
    expect(releaseObj).toEqual({
      changesets: [],
      releases: [],
      preState: undefined,
    });
  });
});
