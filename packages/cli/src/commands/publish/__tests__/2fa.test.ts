import { describe, expect, it, vi } from "vitest";
import { pollForToken } from "../2fa.ts";

const doneUrl = "https://registry.example.com/-/v1/done?authId=private";

describe("pollForToken", () => {
  it("polls until the registry returns a token", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({}, { status: 202, headers: { "Retry-After": "0" } }),
      )
      .mockResolvedValueOnce(Response.json({ token: "approved" }));

    const result = await pollForToken(doneUrl);

    expect(result).toEqual({ token: "approved" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith(
      doneUrl,
      expect.objectContaining({ redirect: "manual" }),
    );
    expect(fetch.mock.calls[1][1]?.signal).toBe(fetch.mock.calls[0][1]?.signal);
  });

  it.each([302, 401, 410, 500])("stops polling on HTTP %i", async (status) => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({}, { status }));

    const result = await pollForToken(doneUrl);

    expect(result).toEqual({
      error: `2FA verification failed (HTTP ${status}).`,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    "not JSON",
    "null",
    "{}",
    '{"token":42}',
    '{"token":" "}',
    '{"token":"bad\\u0000token"}',
  ])("rejects a 200 response without a valid token: %s", async (body) => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(body));

    const result = await pollForToken(doneUrl);

    expect(result).toEqual({
      error: "Invalid 2FA response from the registry.",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not include the session URL in network errors", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error(doneUrl));

    await expect(pollForToken(doneUrl)).resolves.toEqual({
      error: "Could not reach the registry to verify 2FA.",
    });
  });

  it("aborts the pending request when verification times out", async () => {
    vi.stubEnv("CHANGESETS_2FA_TIMEOUT", "20");

    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init!.signal!;
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

    await expect(pollForToken(doneUrl)).resolves.toEqual({
      error: "2FA flow timed out.",
    });
  });

  it("stops polling if verification times out between requests", async () => {
    vi.stubEnv("CHANGESETS_2FA_TIMEOUT", "20");

    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({}, { status: 202, headers: { "Retry-After": "60" } }),
      );

    const result = await pollForToken(doneUrl);

    expect(result).toEqual({ error: "2FA flow timed out." });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
