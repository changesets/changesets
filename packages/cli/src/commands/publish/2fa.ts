/* oxlint-disable no-await-in-loop */
import { setTimeout } from "node:timers/promises";

function isTokenResponse(data: unknown): data is { token: string } {
  return (
    data != null &&
    typeof data === "object" &&
    "token" in data &&
    typeof data.token === "string" &&
    data.token.trim().length > 0 &&
    !data.token.includes("\0")
  );
}

export async function pollForToken(
  doneUrl: string,
): Promise<{ token: string } | { error: string }> {
  // Use the same timeout for all requests and the waits between them.
  const timeout = Number(process.env.CHANGESETS_2FA_TIMEOUT || 60_000);
  const signal = AbortSignal.timeout(timeout);

  try {
    while (true) {
      const response = await fetch(doneUrl, { signal, redirect: "manual" });

      if (response.status !== 200) {
        await response.body?.cancel();

        if (response.status !== 202) {
          return {
            error: `2FA verification failed (HTTP ${response.status}).`,
          };
        }

        const retryAfter = Number(response.headers.get("retry-after") ?? "1.5");
        const delay =
          retryAfter >= 0 ? Math.min(retryAfter * 1000, timeout) : 1500;

        await setTimeout(delay, undefined, { signal });
        continue;
      }

      const data: unknown = await response.json();
      signal.throwIfAborted();

      if (!isTokenResponse(data)) {
        return { error: "Invalid 2FA response from the registry." };
      }

      return { token: data.token };
    }
  } catch (error) {
    if (signal.aborted) {
      return { error: "2FA flow timed out." };
    }

    // The original error may include the session URL or the response body.
    if (error instanceof SyntaxError) {
      return { error: "Invalid 2FA response from the registry." };
    }

    return { error: "Could not reach the registry to verify 2FA." };
  }
}
