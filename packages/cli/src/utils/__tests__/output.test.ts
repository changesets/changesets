import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { setImmediate as nextLoop } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import { createOutputReport } from "../output.ts";

vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  // A stream that opens, then fails every write, like a full disk.
  createWriteStream: () => {
    const stream = new Writable({
      write(_chunk, _encoding, callback) {
        callback(
          Object.assign(new Error("no space left"), { code: "ENOSPC" }),
        );
      },
    });
    process.nextTick(() => stream.emit("open"));
    return stream;
  },
}));

describe("createOutputReport", () => {
  it("reports a write error on dispose instead of crashing", async () => {
    const report = await createOutputReport(
      path.join(os.tmpdir(), "changesets-output.jsonl"),
    );
    report!.write({
      type: "git-tag",
      tag: "pkg-a@1.0.0",
      packageName: "pkg-a",
    });
    // The failed write's "error" event fires on a later tick.
    await nextLoop();
    await expect(report![Symbol.asyncDispose]()).rejects.toMatchObject({
      code: "ENOSPC",
    });
  });
});
