import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { confirm, isCancel } from "@clack/prompts";
import launchEditor from "launch-editor";

async function createEditorTempDir() {
  const directory = await fs.mkdtemp(path.join(tmpdir(), "changeset-"));
  return {
    path: directory,
    async [Symbol.asyncDispose]() {
      await fs.rm(directory, { recursive: true, force: true });
    },
  };
}

// Does not exit the process if canceled but returns an empty string instead
// This is because we often want to handle the case rather than exiting immediately
export async function askWithEditor(initialContents = ""): Promise<string> {
  await using tmpDir = await createEditorTempDir();
  const tmpFile = path.join(tmpDir.path, "changeset.md");

  await fs.writeFile(tmpFile, initialContents);
  launchEditor(tmpFile);

  const done = await confirm({
    message: "Opening external editor...",
    active: "Continue",
    inactive: "Cancel",
    initialValue: true,
  });
  if (!done || isCancel(done)) {
    return "";
  }

  const contents = await fs.readFile(tmpFile, "utf8");

  return contents
    .replace(/^#.*\n?/gm, "")
    .replace(/\n+$/g, "")
    .trim();
}
