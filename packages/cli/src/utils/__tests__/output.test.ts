import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { createOutputReport } from "../output.ts";

describe("createOutputReport", () => {
  // /dev/full opens fine but fails every write with ENOSPC (Linux only).
  it.skipIf(process.platform !== "linux")(
    "reports a write error on dispose instead of crashing",
    async () => {
      const report = await createOutputReport("/dev/full");
      report!.write({
        type: "git-tag",
        tag: "pkg-a@1.0.0",
        packageName: "pkg-a",
      });
      // Let the failed write land before disposing.
      await delay(100);
      await expect(report![Symbol.asyncDispose]()).rejects.toMatchObject({
        code: "ENOSPC",
      });
    },
  );
});
