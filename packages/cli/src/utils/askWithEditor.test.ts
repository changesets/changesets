import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { confirm } from "@clack/prompts";
import launchEditor from "launch-editor";
import { expect, test, vi } from "vitest";
import { askWithEditor } from "./askWithEditor";

vi.mock("node:os", { spy: true });
vi.mock("@clack/prompts", { spy: true });
vi.mock("launch-editor");

test("opens the editor on a file inside the system temporary directory", async () => {
  const testDir = await fs.mkdtemp(
    path.join(tmpdir(), "changesets-editor-test-"),
  );
  const tempDir = path.join(testDir, "tmp");

  try {
    await fs.mkdir(tempDir);
    vi.mocked(tmpdir).mockReturnValue(tempDir);
    vi.mocked(confirm).mockResolvedValue(true);

    await expect(askWithEditor("Change summary")).resolves.toBe(
      "Change summary",
    );

    expect(launchEditor).toHaveBeenCalledTimes(1);
    const [tempFile] = vi.mocked(launchEditor).mock.calls[0];
    expect(path.dirname(path.dirname(tempFile))).toBe(tempDir);
  } finally {
    await fs.rm(testDir, { recursive: true, force: true });
  }
});
