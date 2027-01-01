import fs from "node:fs/promises";
import path from "node:path";
import { testdir } from "@changesets/test-utils";
import { confirm } from "@clack/prompts";
import { afterEach, expect, test, vi } from "vitest";
import { askWithEditor } from "./askWithEditor.ts";

vi.mock("@clack/prompts", { spy: true });

afterEach(() => vi.unstubAllEnvs());

test.each([true, false])(
  "uses the system temporary directory and cleans it up (confirm: %s)",
  async (confirmed) => {
    const fixtureDir = await testdir({
      tmp: {},
      "editor.cjs": `
        const fs = require("node:fs");
        const file = process.argv[2];
        const initialContents = fs.readFileSync(file, "utf8");
        fs.writeFileSync(file, initialContents + " (edited)\\n# Ignored comment\\n");
        fs.writeFileSync(process.env.EDITOR_RESULT, file);
      `,
      "editor.sh": '#!/bin/sh\nexec "$EDITOR_NODE" "$EDITOR_SCRIPT" "$1"\n',
      "editor.cmd": '@"%EDITOR_NODE%" "%EDITOR_SCRIPT%" "%~1"\r\n',
    });
    const tempDir = path.join(fixtureDir, "tmp");
    const editorResult = path.join(fixtureDir, "editor-result");
    const editor = path.join(
      fixtureDir,
      process.platform === "win32" ? "editor.cmd" : "editor.sh",
    );
    if (process.platform !== "win32") {
      await fs.chmod(editor, 0o755);
    }

    vi.stubEnv("TMPDIR", tempDir);
    vi.stubEnv("TMP", tempDir);
    vi.stubEnv("TEMP", tempDir);
    vi.stubEnv("LAUNCH_EDITOR", editor);
    vi.stubEnv("EDITOR_NODE", process.execPath);
    vi.stubEnv("EDITOR_SCRIPT", path.join(fixtureDir, "editor.cjs"));
    vi.stubEnv("EDITOR_RESULT", editorResult);

    vi.mocked(confirm).mockImplementation(async () => {
      await expect
        .poll(() => fs.readFile(editorResult, "utf8"))
        .toContain("changeset.md");
      return confirmed;
    });

    await expect(askWithEditor("Change summary")).resolves.toBe(
      confirmed ? "Change summary (edited)" : "",
    );

    const tempFile = await fs.readFile(editorResult, "utf8");
    expect(path.dirname(path.dirname(tempFile))).toBe(tempDir);
    await expect(fs.readdir(tempDir)).resolves.toEqual([]);
  },
);
