import fs from "node:fs/promises";
import path from "node:path";

export type OutputEvent = {
  type: "git-tag";
  tag: string;
  packageName: string;
};

export interface OutputReporter {
  write(event: OutputEvent): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

export async function createOutputReport(
  outputPath: string | undefined,
): Promise<OutputReporter | undefined> {
  if (!outputPath) {
    return undefined;
  }

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  // Some platforms (Windows) open a directory for appending without an error.
  const stat = await fs.stat(outputPath).catch(() => undefined);
  if (stat?.isDirectory()) {
    throw new Error(
      `The output path "${outputPath}" is a directory. Pass a file path instead.`,
    );
  }
  // Open failures (EACCES, ...) reject here, before anything is published.
  const handle = await fs.open(outputPath, "a");

  return {
    async write(event) {
      await handle.appendFile(`${JSON.stringify(event)}\n`);
    },
    async [Symbol.asyncDispose]() {
      await handle.close();
    },
  };
}
