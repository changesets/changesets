import fs from "node:fs/promises";
import path from "node:path";
import { detect as detectFormatter, format } from "@changesets/format";
import { parseChangesetFile as parse } from "@changesets/parse";
import { testdir } from "@changesets/test-utils";
import { humanId } from "human-id";
import { describe, expect, it, vi } from "vitest";
import { writeChangeset } from "./index.ts";

vi.mock("human-id");
const mockedHumanId = vi.mocked(humanId);

vi.mock(import("@changesets/format"), async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    detect: vi.fn(mod.detect),
    format: vi.fn(mod.format),
  };
});

describe("simple project", () => {
  it("should write a changeset", async () => {
    const cwd = await testdir({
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
    });

    const changesetID = "ascii";
    mockedHumanId.mockReturnValueOnce(changesetID);

    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
    );

    const mdPath = path.join(cwd, ".changeset", `${changesetID}.md`);
    const mdContent = await fs.readFile(mdPath, "utf8");

    expect(parse(mdContent)).toEqual({
      summary: "This is a summary",
      releases: [{ name: "pkg-a", type: "minor" }],
    });
  });

  it("should write frontmatter metadata if it exists", async () => {
    const cwd = await testdir({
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
    });

    const changesetID = "foo-bar-biz";
    mockedHumanId.mockReturnValueOnce(changesetID);

    await writeChangeset(
      {
        summary: "This is a summary",
        releases: [{ name: "pkg-a", type: "minor" }],
        metadata: {
          author: "bee",
          pr: 1234,
        },
      },
      cwd,
    );

    const mdPath = path.join(cwd, ".changeset", `${changesetID}.md`);
    const mdContent = await fs.readFile(mdPath, "utf8");

    expect(mdContent).toMatchInlineSnapshot(`
      "---
      pkg-a: minor
      _:
        author: bee
        pr: 1234
      ---

      This is a summary
      "
    `);

    expect(parse(mdContent)).toMatchInlineSnapshot(`
      {
        "metadata": {
          "author": "bee",
          "pr": 1234,
        },
        "releases": [
          {
            "name": "pkg-a",
            "type": "minor",
          },
        ],
        "summary": "This is a summary",
      }
    `);
  });

  it("should not format if user opts out", async () => {
    const cwd = await testdir({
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
    });

    const changesetID = "ascii";
    mockedHumanId.mockReturnValueOnce(changesetID);

    const summary = `This is a summary
~~~html
<style>custom-element::part(thing) {color:blue}</style>
~~~`;

    await writeChangeset(
      {
        summary,
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
      {
        format: false,
      },
    );

    expect(detectFormatter).not.toHaveBeenCalled();
    expect(format).not.toHaveBeenCalled();
  });

  it("should format if user doesn't opt out", async () => {
    const cwd = await testdir({
      ".oxfmtrc.json": "{}",
      "package.json": JSON.stringify({
        private: true,
        name: "root-pkg",
      }),
      "pnpm-workspace.yaml": "packages: ['packages/*']",
      "pnpm-lock.yaml": "",
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        version: "1.0.0",
      }),
    });

    const changesetID = "ascii";
    mockedHumanId.mockReturnValueOnce(changesetID);

    const summary = `This is a summary
~~~html
<style>custom-element::part(thing) {color:blue}</style>
~~~`;

    await writeChangeset(
      {
        summary,
        releases: [{ name: "pkg-a", type: "minor" }],
      },
      cwd,
    );

    const mdPath = path.join(cwd, ".changeset", `${changesetID}.md`);

    expect(detectFormatter).toHaveReturnedWith(Promise.resolve("prettier"));
    expect(format).toHaveBeenCalledWith([mdPath], {
      cwd,
      formatter: "oxfmt",
    });
  });

  it("should write an empty changeset", async () => {
    const cwd = await testdir({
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
    });

    const changesetID = "ascii";
    mockedHumanId.mockReturnValueOnce(changesetID);

    await writeChangeset(
      {
        summary: "",
        releases: [],
      },
      cwd,
    );

    const mdPath = path.join(cwd, ".changeset", `${changesetID}.md`);
    const mdContent = await fs.readFile(mdPath, "utf8");

    expect(parse(mdContent)).toEqual({
      summary: "",
      releases: [],
    });
  });

  it("should keep an existing changeset when the generated id is taken", async () => {
    const original = "---\npkg-a: minor\n---\n\nAdd a setting.\n";
    const cwd = await testdir({ ".changeset/taken.md": original });
    mockedHumanId.mockReturnValueOnce("taken").mockReturnValueOnce("fresh");
    vi.mocked(format).mockResolvedValueOnce(true);

    const id = await writeChangeset(
      { summary: "Fix a typo.", releases: [{ name: "pkg-a", type: "patch" }] },
      cwd,
      { format: "prettier" },
    );

    const oldPath = path.join(cwd, ".changeset", "taken.md");
    expect(await fs.readFile(oldPath, "utf8")).toBe(original);

    const newPath = path.join(cwd, ".changeset", "fresh.md");
    const contents = await fs.readFile(newPath, "utf8");
    expect(id).toBe("fresh");
    expect(parse(contents).summary).toBe("Fix a typo.");
    expect(format).toHaveBeenCalledExactlyOnceWith([newPath], {
      cwd,
      formatter: "prettier",
    });
  });

  it("should report the first collision if all three ids are taken", async () => {
    const cwd = await testdir({
      ".changeset/first.md": "",
      ".changeset/second.md": "",
      ".changeset/third.md": "",
    });
    mockedHumanId
      .mockReturnValueOnce("first")
      .mockReturnValueOnce("second")
      .mockReturnValueOnce("third");

    await expect(
      writeChangeset({ summary: "", releases: [] }, cwd, { format: false }),
    ).rejects.toMatchObject({
      code: "EEXIST",
      path: path.join(cwd, ".changeset", "first.md"),
    });
    expect(mockedHumanId).toHaveBeenCalledTimes(3);
  });
});
