import fs from "node:fs/promises";
import path from "node:path";
import {
  gitdir,
  outputFile,
  shallowClone,
  testdir,
} from "@changesets/test-utils";
import { writeChangeset } from "@changesets/write";
import { exec } from "tinyexec";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  add,
  commit,
  getAllTags,
  getChangedChangesetFilesSinceRef,
  getChangedFilesSince,
  getChangedPackagesSinceRef,
  getCommitsThatAddFiles,
  getCurrentCommitId,
  getDivergedCommit,
  remoteTagExists,
  tag,
  tagExists,
} from "./index.ts";

async function getCommitCount(cwd: string) {
  const cmd = await exec("git", ["rev-list", "--count", "HEAD"], {
    nodeOptions: { cwd },
  });
  return parseInt(cmd.stdout.toString(), 10);
}

/**
 * Creates a number of empty commits; this is useful to ensure
 * that a particular commit doesn't make it into a shallow clone.
 */
async function createDummyCommits(count: number, cwd: string) {
  for (let i = 0; i < count; i++) {
    // oxlint-disable-next-line no-await-in-loop
    await commit("dummy commit", cwd);
  }
}

async function addFileAndCommit(file: string, cwd: string) {
  await add(file, cwd);
  await commit(`add file ${file}`, cwd);
  const commitSha = await getCurrentCommitId({ cwd });
  return commitSha;
}

async function renameFileAndCommit(fileA: string, fileB: string, cwd: string) {
  await fs.rename(path.join(cwd, fileA), path.join(cwd, fileB));
  await add(fileA, cwd);
  await add(fileB, cwd);
  await commit(`rename file ${fileA} to ${fileB}`, cwd);
}

describe("git", { tags: ["slow"] }, () => {
  describe("getDivergedCommit", () => {
    it("should return same commit when branches have not diverged", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
        "b.js": 'export default "b"',
      });

      const firstSha = await getCurrentCommitId({ cwd });

      await outputFile(path.join(cwd, "b.js"), 'export default "updated b"');
      await commit("update b", cwd);

      const secondSha = await getCurrentCommitId({ cwd });
      const divergedSha = await getDivergedCommit(cwd, "main");
      expect(firstSha).not.toBe(secondSha);
      expect(divergedSha).toBe(secondSha);
    });

    it("should find commit where branch diverged", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
        "b.js": 'export default "b"',
      });

      // This is the first commit. We branch (diverge) from here.
      const mainSha = await getCurrentCommitId({ cwd });

      // Create a new branch, and add a commit to it.
      await exec("git", ["checkout", "-b", "my-branch"], {
        nodeOptions: { cwd },
      });

      await outputFile(path.join(cwd, "b.js"), 'export default "updated b"');
      await commit("update b", cwd);

      // Now, get the latest commit from our new branch.
      const branchSha = await getCurrentCommitId({ cwd });

      // Finally, get the divergent commit.
      const divergedSha = await getDivergedCommit(cwd, "main");
      expect(mainSha).not.toBe(branchSha);
      expect(divergedSha).toBe(mainSha);
    });
  });

  describe("add", () => {
    it("should add a file to the staging area", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
        "b.js": 'export default "b"',
      });

      await outputFile(path.join(cwd, "a.js"), 'export default "updated a"');
      await add("a.js", cwd);

      const gitCmd = await exec("git", ["diff", "--name-only", "--cached"], {
        nodeOptions: { cwd },
      });
      const stagedFiles = gitCmd.stdout
        .toString()
        .split("\n")
        .filter((a) => a);

      expect(stagedFiles).toEqual(["a.js"]);
    });

    it("should add multiple files to the staging area", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
        "b.js": 'export default "b"',
        "c.js": 'export default "c"',
      });

      await outputFile(path.join(cwd, "a.js"), 'export default "updated a"');
      await outputFile(path.join(cwd, "c.js"), 'export default "updated c"');
      await add("a.js", cwd);
      await add("c.js", cwd);

      const gitCmd = await exec("git", ["diff", "--name-only", "--cached"], {
        nodeOptions: { cwd },
      });
      const stagedFiles = gitCmd.stdout
        .toString()
        .split("\n")
        .filter((a) => a);

      expect(stagedFiles).toHaveLength(2);
      expect(stagedFiles[0]).toEqual("a.js");
      expect(stagedFiles[1]).toEqual("c.js");
    });

    it("should add a directory", async () => {
      const cwd = await gitdir({
        "foo/a.js": 'export default "a"',
        "foo/b.js": 'export default "b"',
      });

      await outputFile(
        path.join(cwd, "foo/a.js"),
        'export default "updated a"',
      );
      await outputFile(
        path.join(cwd, "foo/b.js"),
        'export default "updated b"',
      );
      await add("foo", cwd);

      const gitCmd = await exec("git", ["diff", "--name-only", "--cached"], {
        nodeOptions: { cwd },
      });
      const stagedFiles = gitCmd.stdout
        .toString()
        .split("\n")
        .filter((a) => a);

      expect(stagedFiles).toEqual(["foo/a.js", "foo/b.js"]);
    });
  });

  describe("commit", () => {
    it("should commit a file", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      await outputFile(path.join(cwd, "a.js"), 'export default "updated a"');
      await add("a.js", cwd);
      await commit("update a.js", cwd);

      const gitCmd = await exec("git", ["log", "-1", "--pretty=%B"], {
        nodeOptions: { cwd },
      });
      const commitMessage = gitCmd.stdout.toString().trim();

      expect(commitMessage).toEqual("update a.js");
    });
  });

  describe("getAllTags", () => {
    it("should retrieve all git tags", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      await tag("test_tag", cwd);
      await tag("test_tag2", cwd);
      const tags = await getAllTags(cwd);
      expect(tags).toContain("test_tag");
      expect(tags).toContain("test_tag2");
    });
  });

  describe("tag", () => {
    it("should create a tag for the current head", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      const head = await exec("git", ["rev-parse", "HEAD"], {
        nodeOptions: { cwd },
      });
      await tag("tag_message", cwd);

      // Gets the hash of the commit the tag is referring to, not the hash of the tag itself
      const tagRef = await exec("git", ["rev-list", "-n", "1", "tag_message"], {
        nodeOptions: { cwd },
      });
      expect(tagRef).toEqual(head);
    });

    it("should create a tag, make a new commit, then create a second tag", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
        "b.js": 'export default "b"',
      });

      const initialHead = await exec("git", ["rev-parse", "HEAD"], {
        nodeOptions: { cwd },
      });
      await tag("tag_message", cwd);

      await outputFile(path.join(cwd, "b.js"), 'export default "updated b"');
      await add("b.js", cwd);
      await commit("update b", cwd);

      const newHead = await exec("git", ["rev-parse", "HEAD"], {
        nodeOptions: { cwd },
      });
      await tag("new_tag", cwd);

      // Gets the hash of the commit the tag is referring to, not the hash of the tag itself
      const firstTagRef = await exec(
        "git",
        ["rev-list", "-n", "1", "tag_message"],
        { nodeOptions: { cwd } },
      );
      const secondTagRef = await exec(
        "git",
        ["rev-list", "-n", "1", "new_tag"],
        { nodeOptions: { cwd } },
      );

      expect(firstTagRef).toEqual(initialHead);
      expect(secondTagRef).toEqual(newHead);
    });
  });

  describe("tagExists", () => {
    it("returns false when no tag exists", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      expect(await tagExists("tag_which_doesn't_exist", cwd)).toBe(false);
    });

    it("returns true when tag exists", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      await tag("tag_message", cwd);

      expect(await tagExists("tag_message", cwd)).toBe(true);
    });
  });

  describe("remoteTagExists", () => {
    it("does not match the tag of a scoped package with the same suffix", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      await exec("git", ["remote", "add", "origin", cwd], {
        nodeOptions: { cwd },
      });
      await exec("git", ["tag", "@scope/pkg@1.0.0"], { nodeOptions: { cwd } });

      expect(await remoteTagExists("pkg@1.0.0", cwd)).toBe(false);
      expect(await remoteTagExists("@scope/pkg@1.0.0", cwd)).toBe(true);

      await exec("git", ["tag", "pkg@1.0.0"], { nodeOptions: { cwd } });

      expect(await remoteTagExists("pkg@1.0.0", cwd)).toBe(true);
    });
  });

  describe("getCommitsThatAddFiles", () => {
    it("should get the hash of the commit that added a file", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      const headSha = await getCurrentCommitId({ cwd });
      const commitHash = await getCommitsThatAddFiles(["a.js"], {
        cwd,
      });

      expect(commitHash).toEqual([headSha]);
    });

    describe("with shallow clone", () => {
      // Roughly how many commits will the deepening algorithm
      // deepen each time?  We use this to set up test data to
      // check that the deepens the clone but doesn't need to *fully* unshallow
      // the clone.
      const shallowCloneDeepeningAmount = 50;

      it("reads the SHA of a file-add without deepening if commit already included in the shallow clone", async () => {
        const cwd = await gitdir({
          "a.js": 'export default "a"',
        });

        // We create a repo that we shallow-clone;
        // the commit we're going to scan for is the latest commit,
        // so will be in the shallow clone immediately without deepening
        await createDummyCommits(10, cwd);
        await outputFile(path.join(cwd, "b.js"), 'export default "b"');
        const originalCommit = await addFileAndCommit("b.js", cwd);

        const clone = await shallowClone(cwd, 5);

        // This file was added in the head commit, so will definitely be in our
        // 1-commit clone.
        const commits = await getCommitsThatAddFiles(["b.js"], { cwd: clone });
        expect(commits).toEqual([originalCommit]);

        // We should not need to have deepened the clone for this
        expect(await getCommitCount(clone)).toEqual(5);
      });

      it("reads the SHA of a file-add even if not already included in the shallow clone", async () => {
        const cwd = await gitdir({
          "a.js": 'export default "a"',
        });

        // We're going to create a repo where the commit we're looking for isn't
        // in the shallow clone, so we'll need to deepen it to locate it.
        await createDummyCommits((shallowCloneDeepeningAmount * 2) / 3, cwd);
        await outputFile(path.join(cwd, "b.js"), 'export default "b"');
        const originalCommit = await addFileAndCommit("b.js", cwd);
        await createDummyCommits((shallowCloneDeepeningAmount * 2) / 3, cwd);

        const clone = await shallowClone(cwd, 5);

        // Finding this commit will require deepening the clone until it appears.
        const commit = (
          await getCommitsThatAddFiles(["b.js"], { cwd: clone })
        )[0];
        expect(commit).toEqual(originalCommit);

        // It should not have completely unshallowed the clone; just enough.
        const originalRepoDepth = await getCommitCount(cwd);
        expect(await getCommitCount(clone)).toBeGreaterThan(5);
        expect(await getCommitCount(clone)).toBeLessThan(originalRepoDepth);
      });

      it("reads the SHA of a file-add even if the first commit of a repo", async () => {
        const cwd = await gitdir({
          "a.js": 'export default "a"',
        });

        // Finding this commit will require deepening the clone right to the start
        // of the repo history, and coping with a commit that has no parent.
        const originalCommit = await getCurrentCommitId({ cwd });
        await createDummyCommits(shallowCloneDeepeningAmount * 2, cwd);
        const clone = await shallowClone(cwd, 5);

        // Finding this commit will require fully deepening the repo
        const commit = (
          await getCommitsThatAddFiles(["a.js"], { cwd: clone })
        )[0];
        expect(commit).toEqual(originalCommit);

        // We should have fully deepened
        const originalRepoDepth = await getCommitCount(cwd);
        expect(await getCommitCount(clone)).toEqual(originalRepoDepth);
      });

      it("can return SHAs for multiple files including return blanks for missing files", async () => {
        const cwd = await gitdir({
          "a.js": 'export default "a"',
        });
        // We want to ensure that we can retrieve SHAs for multiple files at the same time,
        // and also that requesting missing files doesn't affect the location of commits
        // for the files that succeed.
        await createDummyCommits(shallowCloneDeepeningAmount, cwd);

        await outputFile(path.join(cwd, "b.js"), 'export default "b"');
        const originalCommit1 = await addFileAndCommit("b.js", cwd);

        await createDummyCommits(shallowCloneDeepeningAmount, cwd);

        await outputFile(path.join(cwd, "c.js"), 'export default "c"');
        const originalCommit2 = await addFileAndCommit("c.js", cwd);

        const clone = await shallowClone(cwd, 5);

        const commits = await getCommitsThatAddFiles(
          ["b.js", "this-file-does-not-exist", "c.js"],
          { cwd: clone },
        );

        expect(commits).toEqual([originalCommit1, undefined, originalCommit2]);
      });

      it("reads the SHA of a file-add even if renamed", async () => {
        const cwd = await gitdir({
          "a.js": 'export default "a"',
        });
        const originalCommit = await getCurrentCommitId({ cwd });

        await renameFileAndCommit("a.js", "b.js", cwd);

        const clone = await shallowClone(cwd, 1);
        const commits = await getCommitsThatAddFiles(["b.js"], { cwd: clone });
        expect(commits).toEqual([originalCommit]);
      });

      it("reads the SHA of a file-add even if renamed in later commits", async () => {
        const cwd = await gitdir({});
        await outputFile(path.join(cwd, "a.js"), 'export default "a"');
        const originalCommit = await addFileAndCommit("a.js", cwd);

        await renameFileAndCommit("a.js", "b.js", cwd);

        const clone = await shallowClone(cwd, 1);
        const commits = await getCommitsThatAddFiles(["b.js"], { cwd: clone });
        expect(commits).toEqual([originalCommit]);
      });

      it("reads the SHA of a file-add when tweaked then moved to pre", async () => {
        const cwd = await gitdir({});
        await outputFile(path.join(cwd, "a.js"), 'export default "Andarist"');
        const originalCommit = await addFileAndCommit("a.js", cwd);

        await outputFile(
          path.join(cwd, "a.js"),
          'export default "Andarist tweaked"',
        );
        await add("a.js", cwd);
        await commit("tweak a.js", cwd);

        await fs.mkdir(path.join(cwd, "pre"));
        await renameFileAndCommit("a.js", "pre/a.js", cwd);

        const clone = await shallowClone(cwd, 1);
        const commits = await getCommitsThatAddFiles(["pre/a.js"], {
          cwd: clone,
        });
        expect(commits).toEqual([originalCommit]);
      });

      it("reads the SHA of a file-add when moved to pre then tweaked", async () => {
        const cwd = await gitdir({});
        await outputFile(path.join(cwd, "a.js"), 'export default "bluwy"');
        const originalCommit = await addFileAndCommit("a.js", cwd);

        await fs.mkdir(path.join(cwd, "pre"));
        await renameFileAndCommit("a.js", "pre/a.js", cwd);

        await outputFile(
          path.join(cwd, "pre/a.js"),
          'export default "bluwy tweaked"',
        );
        await add("pre/a.js", cwd);
        await commit("tweak pre/a.js", cwd);

        const clone = await shallowClone(cwd, 1);
        const commits = await getCommitsThatAddFiles(["pre/a.js"], {
          cwd: clone,
        });
        expect(commits).toEqual([originalCommit]);
      });

      it("reads the SHA of a file-add even if it is an exact copy of a previously added file", async () => {
        const cwd = await gitdir({});
        await outputFile(path.join(cwd, "a.js"), 'export default "foo"');
        await addFileAndCommit("a.js", cwd);

        await outputFile(path.join(cwd, "b.js"), 'export default "foo"');
        const secondCommit = await addFileAndCommit("b.js", cwd);

        const clone = await shallowClone(cwd, 2);
        const commits = await getCommitsThatAddFiles(["b.js"], { cwd: clone });
        expect(commits).toEqual([secondCommit]);
      });

      it("reads the SHA of a file-add even if it is highly similar to a previously added file", async () => {
        const cwd = await gitdir({});
        const contentA =
          "---\n'pkg': patch\n---\n\nThis is a rather long and completely identical summary sentence to ensure Git detects similarity. Adds a brand new function export: foo\n";
        await outputFile(path.join(cwd, "a.md"), contentA);
        await addFileAndCommit("a.md", cwd);

        const contentB =
          "---\n'pkg': patch\n---\n\nThis is a rather long and completely identical summary sentence to ensure Git detects similarity. Adds a brand new function export: bar\n";
        await outputFile(path.join(cwd, "b.md"), contentB);
        const secondCommit = await addFileAndCommit("b.md", cwd);

        const clone = await shallowClone(cwd, 2);
        const commits = await getCommitsThatAddFiles(["b.md"], { cwd: clone });
        expect(commits).toEqual([secondCommit]);
      });

      it("reads the SHA of a file-add across a chain of renames", async () => {
        const cwd = await gitdir({});
        await outputFile(path.join(cwd, "a.js"), 'export default "a"');
        const originalCommit = await addFileAndCommit("a.js", cwd);

        await renameFileAndCommit("a.js", "b.js", cwd);
        await renameFileAndCommit("b.js", "c.js", cwd);

        const clone = await shallowClone(cwd, 1);
        const commits = await getCommitsThatAddFiles(["c.js"], { cwd: clone });
        expect(commits).toEqual([originalCommit]);
      });
      it("reads the SHA of a file-add when a renamed file returns to an earlier name", async () => {
        const cwd = await gitdir({});
        await outputFile(path.join(cwd, "z.js"), 'export default "z"');
        const originalCommit = await addFileAndCommit("z.js", cwd);

        await renameFileAndCommit("z.js", "a.js", cwd);
        await renameFileAndCommit("a.js", "b.js", cwd);
        await renameFileAndCommit("b.js", "a.js", cwd);

        const clone = await shallowClone(cwd, 1);
        const commits = await getCommitsThatAddFiles(["a.js"], { cwd: clone });
        expect(commits).toEqual([originalCommit]);
      });
    });
  });

  describe("getChangedFilesSince", () => {
    it("should be empty if no changes (partial path)", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      const head = await getCurrentCommitId({ cwd });
      const changedFiles = await getChangedFilesSince({
        ref: head,
        cwd,
        fullPath: false,
      });

      expect(changedFiles).toHaveLength(0);
    });

    it("should be empty if no changes (full path)", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
      });

      const head = await getCurrentCommitId({ cwd });
      const changedFiles = await getChangedFilesSince({
        ref: head,
        cwd,
        fullPath: true,
      });

      expect(changedFiles).toHaveLength(0);
    });

    it("should get list of files that have been committed", async () => {
      const cwd = await gitdir({
        "a.js": 'export default "a"',
        "b.js": 'export default "b"',
        "c.js": 'export default "c"',
        "d.js": 'export default "d"',
      });

      const firstRef = await getCurrentCommitId({ cwd });
      await outputFile(path.join(cwd, "b.js"), 'export default "updated b"');
      await add("b.js", cwd);
      await commit("update b.js", cwd);

      const secondRef = await getCurrentCommitId({ cwd });
      await outputFile(path.join(cwd, "d.js"), 'export default "updated d"');
      await add("d.js", cwd);
      await commit("update d.js", cwd);

      const filesChangedSinceFirstRef = await getChangedFilesSince({
        ref: firstRef,
        cwd,
      });
      expect(filesChangedSinceFirstRef).toEqual(["b.js", "d.js"]);

      const filesChangedSinceSecondRef = await getChangedFilesSince({
        ref: secondRef,
        cwd,
      });
      expect(filesChangedSinceSecondRef).toEqual(["d.js"]);
    });
    it("should get correct full paths of changed files irrespective of cwd", async () => {
      const cwd = await gitdir({
        "packages/pkg-a/a.js": 'export default "a"',
        "packages/pkg-b/b.js": 'export default "b"',
        "packages/pkg-c/c.js": 'export default "c"',
      });

      const ref = await getCurrentCommitId({ cwd });

      await outputFile(
        path.join(cwd, "packages/pkg-b/b.js"),
        'export default "updated b"',
      );
      await add("packages/pkg-b/b.js", cwd);
      await commit("update b.js", cwd);

      await outputFile(
        path.join(cwd, "packages/pkg-c/c.js"),
        'export default "updated c"',
      );
      await add("packages/pkg-c/c.js", cwd);
      await commit("update c.js", cwd);

      const filesChangedSinceRef = await getChangedFilesSince({
        ref,
        cwd,
        fullPath: true,
      });
      expect(filesChangedSinceRef).toEqual([
        path.resolve(cwd, "packages/pkg-b/b.js"),
        path.resolve(cwd, "packages/pkg-c/c.js"),
      ]);

      const filesChangedSinceRef2 = await getChangedFilesSince({
        ref,
        cwd: path.resolve(cwd, "packages"),
        fullPath: true,
      });
      expect(filesChangedSinceRef2).toEqual([
        path.resolve(cwd, "packages/pkg-b/b.js"),
        path.resolve(cwd, "packages/pkg-c/c.js"),
      ]);
    });
  });

  describe("getChangedPackagesSinceRef", () => {
    it("should return an empty list if no packages have changed", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        "packages/pkg-a/a.js": 'export default "a"',
      });

      await outputFile(
        path.join(cwd, "packages/pkg-a/a.js"),
        'export default "updated a"',
      );
      await add("packages/pkg-a/a.js", cwd);
      await commit("update a.js", cwd);

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });
      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
      });
      expect(changedPackages).toHaveLength(0);
    });

    it("should check changed packages on a branch against base branch", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        "packages/pkg-b/package.json": JSON.stringify({
          name: "pkg-b",
        }),
        "packages/pkg-c/package.json": JSON.stringify({
          name: "pkg-c",
        }),
        "packages/pkg-d/package.json": JSON.stringify({
          name: "pkg-d",
        }),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      await outputFile(
        path.join(cwd, "packages/pkg-b/package.json"),
        JSON.stringify({
          name: "pkg-b",
          private: true,
        }),
      );
      await commit("update pkg-b", cwd);

      await outputFile(
        path.join(cwd, "packages/pkg-d/package.json"),
        JSON.stringify({
          name: "pkg-d",
          private: true,
        }),
      );
      await commit("update pkg-d", cwd);

      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
      });

      expect(changedPackages.map((pkg) => pkg.packageJson.name)).toEqual([
        "pkg-b",
        "pkg-d",
      ]);
    });

    it("should return the closest package for a changed file (shorter workspace pattern before a longer one)", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*", "packages/*/examples/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        "packages/pkg-a/examples/example-a/package.json": JSON.stringify({
          name: "example-a",
        }),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      const newFilePath = "packages/pkg-a/examples/example-a/file.js";

      await outputFile(
        path.join(cwd, newFilePath),
        "console.log('hello world');",
      );

      await add(newFilePath, cwd);
      await commit("new file in the example", cwd);

      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
      });

      expect(changedPackages.map((pkg) => pkg.packageJson.name)).toEqual([
        "example-a",
      ]);
    });

    it("should return the closest package for a changed file (longer workspace pattern before a shorter one)", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*/examples/*", "packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        "packages/pkg-a/examples/example-a/package.json": JSON.stringify({
          name: "example-a",
        }),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      const newFilePath = "packages/pkg-a/examples/example-a/file.js";

      await outputFile(
        path.join(cwd, newFilePath),
        "console.log('hello world');",
      );

      await add(newFilePath, cwd);
      await commit("new file in the example", cwd);

      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
      });

      expect(changedPackages.map((pkg) => pkg.packageJson.name)).toEqual([
        "example-a",
      ]);
    });

    it("should not return package as changed when a file not matching the changed pattern has been changed", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      const newFilePath = "packages/pkg-a/__tests__/file.js";

      await outputFile(path.join(cwd, newFilePath), "expect(answer).toBe(42);");

      await add(newFilePath, cwd);
      await commit("new test file", cwd);

      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
        changedFilePatterns: ["src/**"],
      });

      expect(changedPackages.map((pkg) => pkg.packageJson.name)).toEqual([]);
    });

    it("should return package as changed when a file matching the changed pattern has been changed", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      const newFilePath = "packages/pkg-a/src/index.js";

      await outputFile(
        path.join(cwd, newFilePath),
        "export const answer = 42;",
      );

      await add(newFilePath, cwd);
      await commit("awesome implementation file", cwd);

      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
        changedFilePatterns: ["src/**"],
      });

      expect(changedPackages.map((pkg) => pkg.packageJson.name)).toEqual([
        "pkg-a",
      ]);
    });

    it("should return package as changed when a file in a directory starting with two dots has been changed", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      const newFilePath = "packages/pkg-a/..config/settings.json";

      await outputFile(path.join(cwd, newFilePath), "{}");

      await add(newFilePath, cwd);
      await commit("new config file", cwd);

      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
        changedFilePatterns: ["..config/**"],
      });

      expect(changedPackages.map((pkg) => pkg.packageJson.name)).toEqual([
        "pkg-a",
      ]);
    });

    it("should return package as changed when a file starting with two dots has been changed", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      const newFilePath = "packages/pkg-a/..env";

      await outputFile(path.join(cwd, newFilePath), "ANSWER=42");

      await add(newFilePath, cwd);
      await commit("new env file", cwd);

      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
        changedFilePatterns: ["..env"],
      });

      expect(changedPackages.map((pkg) => pkg.packageJson.name)).toEqual([
        "pkg-a",
      ]);
    });

    it("should not return the enclosing package for a file in a directory starting with two dots inside a nested package", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*", "packages/*/examples/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        "packages/pkg-a/examples/example-a/package.json": JSON.stringify({
          name: "example-a",
        }),
      });

      await exec("git", ["checkout", "-b", "new-branch"], {
        nodeOptions: { cwd },
      });

      const newFilePath =
        "packages/pkg-a/examples/example-a/..config/settings.json";

      await outputFile(path.join(cwd, newFilePath), "{}");

      await add(newFilePath, cwd);
      await commit("new config file in the example", cwd);

      const changedPackages = await getChangedPackagesSinceRef({
        cwd,
        ref: "main",
        changedFilePatterns: ["examples/example-a/..config/**"],
      });

      expect(changedPackages.map((pkg) => pkg.packageJson.name)).toEqual([]);
    });
  });

  describe("getChangedChangesetFilesSinceRef", () => {
    it("should be empty if no changeset files have been added", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        ".changeset/config.json": JSON.stringify({}),
      });

      const files = await getChangedChangesetFilesSinceRef({
        cwd,
        ref: "main",
      });
      expect(files).toHaveLength(0);
    });

    it("should get the relative path to the changeset file", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        ".changeset/config.json": JSON.stringify({}),
      });

      const changesetId = await writeChangeset(
        {
          releases: [
            {
              name: "pkg-a",
              type: "minor",
            },
          ],
          summary: "Awesome summary",
        },
        cwd,
      );
      await add(".changeset", cwd);

      const files = await getChangedChangesetFilesSinceRef({
        cwd,
        ref: "main",
      });
      expect(files).toEqual([`.changeset/${changesetId}.md`]);
    });
    it("should work on a ref that isn't the base branch", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        ".changeset/config.json": JSON.stringify({}),
      });

      await exec("git", ["checkout", "-b", "some-branch"], {
        nodeOptions: { cwd },
      });

      const changesetId = await writeChangeset(
        {
          releases: [
            {
              name: "pkg-a",
              type: "minor",
            },
          ],
          summary: "Awesome summary",
        },
        cwd,
      );
      await add(".changeset", cwd);

      const files = await getChangedChangesetFilesSinceRef({
        cwd,
        ref: "some-branch",
      });
      expect(files).toEqual([`.changeset/${changesetId}.md`]);
    });

    it("should still get the relative path to the changeset file if git config relative has been set to true", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        ".changeset/config.json": JSON.stringify({}),
      });

      await exec("git", ["config", "diff.relative", "true"], {
        nodeOptions: { cwd },
      });

      const changesetId = await writeChangeset(
        {
          releases: [
            {
              name: "pkg-a",
              type: "minor",
            },
          ],
          summary: "Awesome summary",
        },
        cwd,
      );
      await add(".changeset", cwd);

      const files = await getChangedChangesetFilesSinceRef({
        cwd: path.join(cwd, ".changeset"),
        ref: "main",
      });
      expect(files).toEqual([`.changeset/${changesetId}.md`]);
    });
  });

  describe("inherited git environment variables", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("should resolve the repository from cwd even when GIT_DIR points at another repository", async () => {
      const cwd = await gitdir({ "a.js": 'export default "a"' });
      const otherRepo = await gitdir({ "b.js": 'export default "b"' });
      const headOfCwd = await getCurrentCommitId({ cwd });

      vi.stubEnv("GIT_DIR", path.join(otherRepo, ".git"));

      expect(await getCurrentCommitId({ cwd })).toBe(headOfCwd);
      expect(await getCurrentCommitId({ cwd: otherRepo })).not.toBe(headOfCwd);
    });

    it("should get the relative path to the changeset file when GIT_DIR is inherited and cwd is a subdirectory", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        ".changeset/config.json": JSON.stringify({}),
      });

      const changesetId = await writeChangeset(
        {
          releases: [{ name: "pkg-a", type: "minor" }],
          summary: "Awesome summary",
        },
        cwd,
      );
      await add(".changeset", cwd);

      // `GIT_DIR` without `GIT_WORK_TREE` makes git treat the directory it runs in as the root
      // of the work tree, which is not where the repository actually starts here
      vi.stubEnv("GIT_DIR", path.join(cwd, ".git"));

      const files = await getChangedChangesetFilesSinceRef({
        cwd: path.join(cwd, ".changeset"),
        ref: "main",
      });
      expect(files).toEqual([`.changeset/${changesetId}.md`]);
    });

    it("should get the relative path to the changeset file in a worktree entered with the environment of a git hook", async () => {
      const cwd = await gitdir({
        "package.json": JSON.stringify({
          private: true,
          workspaces: ["packages/*"],
        }),
        "package-lock.json": "",
        "packages/pkg-a/package.json": JSON.stringify({
          name: "pkg-a",
        }),
        ".changeset/config.json": JSON.stringify({}),
      });

      const worktree = path.join(await testdir(), "feature-worktree");
      await exec("git", ["worktree", "add", worktree, "-b", "feature"], {
        nodeOptions: { cwd },
      });

      const changesetId = await writeChangeset(
        {
          releases: [{ name: "pkg-a", type: "minor" }],
          summary: "Awesome summary",
        },
        worktree,
      );
      await add(".changeset", worktree);

      // this is what git puts in the environment of a hook that runs in a worktree, it points at
      // the worktree specific git directory and it comes without a matching `GIT_WORK_TREE`
      const worktreeGitDir = (
        await exec("git", ["rev-parse", "--git-dir"], {
          nodeOptions: { cwd: worktree },
        })
      ).stdout
        .toString()
        .trim();
      vi.stubEnv("GIT_DIR", path.resolve(worktree, worktreeGitDir));

      const files = await getChangedChangesetFilesSinceRef({
        cwd: path.join(worktree, ".changeset"),
        ref: "main",
      });
      expect(files).toEqual([`.changeset/${changesetId}.md`]);
    });

    it("should read the remotes of the repository given by cwd when GIT_DIR points at another repository", async () => {
      // an inherited `GIT_DIR` would otherwise win over `cwd` and resolve `origin` in that
      // repository instead
      const gitdirWithRemoteTag = async (tagStr: string) => {
        const remote = await testdir();
        await exec("git", ["init", "--bare"], { nodeOptions: { cwd: remote } });

        const cwd = await gitdir({ "a.js": 'export default "a"' });
        await exec("git", ["remote", "add", "origin", remote], {
          nodeOptions: { cwd },
        });
        await tag(tagStr, cwd);
        await exec("git", ["push", "origin", tagStr], {
          nodeOptions: { cwd },
        });

        return cwd;
      };

      const cwd = await gitdirWithRemoteTag("v1.0.0");
      const otherRepo = await gitdirWithRemoteTag("v2.0.0");

      vi.stubEnv("GIT_DIR", path.join(otherRepo, ".git"));

      expect(await remoteTagExists("v1.0.0", cwd)).toBe(true);
      expect(await remoteTagExists("v2.0.0", cwd)).toBe(false);
    });
  });
});
