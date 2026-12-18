/* oxlint-disable no-await-in-loop */
import { setTimeout } from "node:timers/promises";
import { ExitError } from "@changesets/errors";
import { log } from "@clack/prompts";
import type { PublishResultFailedNeeds2fa } from "../../lib/types.ts";
import { importantWarning } from "../../utils/cli-utilities.ts";

const POLL_TIMEOUT = Number(process.env.CHANGESETS_2FA_TIMEOUT || 60_000);

export async function handle2fa(
  result: PublishResultFailedNeeds2fa,
): Promise<string> {
  importantWarning(`Authenticate your account at:\n${result.authUrl}`);

  const startedAt = Date.now();
  do {
    const response = await fetch(result.doneUrl!);
    if (response.status === 200) {
      const data = (await response.json()) as { token?: string };

      if (!data.token) continue;

      return data.token;
    } else {
      await response.body?.cancel();
    }

    await setTimeout(Number(response.headers.get("retry-after") || 1.5) * 1000);
  } while (startedAt + POLL_TIMEOUT >= Date.now());

  log.error("2FA flow timed out.");
  throw new ExitError(1);
}
