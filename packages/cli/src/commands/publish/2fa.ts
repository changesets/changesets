import { setTimeout } from "node:timers/promises";
import type { PublishResultFailedNeeds2fa } from "../../lib/types.ts";
import { importantWarning } from "../../utils/cli-utilities.ts";

const POLL_TIMEOUT = Number(process.env.CHANGESETS_2FA_TIMEOUT || 60_000);

export async function handle2fa(
  result: PublishResultFailedNeeds2fa,
): Promise<string> {
  // show url + "press enter to open in browser"
  importantWarning(
    `You need to perform 2FA to publish this package.\n${result.authUrl}`,
  );

  const startedAt = Date.now();
  /* oxlint-disable no-await-in-loop -- Polls must honor the previous response's retry delay. */
  do {
    const response = await fetch(result.doneUrl!);
    if (response.status === 200) {
      const data = (await response.json()) as { token?: string };
      if (data.token) return data.token;
    } else {
      await response.body?.cancel();
    }

    await setTimeout(Number(response.headers.get("retry-after") || 1.5) * 1000);
  } while (startedAt + POLL_TIMEOUT >= Date.now());
  /* oxlint-enable no-await-in-loop */

  throw new Error("2FA flow timed out.");
}
