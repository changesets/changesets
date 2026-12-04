import c from "@changesets/color";
import { readConfig as originalReadConfig } from "@changesets/config";
import { ExitError } from "@changesets/errors";
import type { Config, Packages } from "@changesets/types";
import { log } from "@clack/prompts";

export async function readConfig(packages: Packages): Promise<Config> {
  return (await readConfigResult(packages)).config;
}

export async function readConfigResult(packages: Packages) {
  const result = await originalReadConfig(packages.rootDir, packages);
  const { warnings, errors } = result;

  const messages: string[] = [];

  for (const warning of warnings) {
    messages.push(c.yellow(warning));
  }
  if (errors != null) {
    for (const error of errors) {
      messages.push(c.red(error));
    }
  }

  const logFn = errors != null ? log.error : log.warn;
  if (messages.length !== 0) {
    logFn(`Found issues in your config:\n- ${messages.join("\n- ")}`);
  }

  if (errors != null) {
    throw new ExitError(1, { cause: new Error(errors.join("\n")) });
  }

  return result;
}
