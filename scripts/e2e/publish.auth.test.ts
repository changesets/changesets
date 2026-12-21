import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  createPkgAFixture,
  getPmBinPath,
  pmCases,
  runCliCommand,
} from "./e2e-utils.ts";
import { sanitizePublishLog } from "./sanitize-publish-log.ts";
import {
  createPmContext,
  createTestRegistry,
  fetchPackument,
} from "./test-registry.ts";

// This token models npmjs-facing auth at the proxy layer. pnpr's own token is still needed upstream.
// We can't reliably use pnpr tokens to check validity at publish time (read and write accesses can be configured differently).
// We could get away with just using matching read/write $authenticated settings, but
// - pnpr /GET can't reliably distinguish between "missing package" + "bad token"/"good token"
// - it doesn't seem to even validate the tokens for existing packages.
const CLIENT_AUTH_TOKEN = "publ1sh-t0k3n";
const BAD_CLIENT_AUTH_TOKEN = "wr0ng-t0k3n";

describe("Publish command e2e", () => {
  describe.each(pmCases)("$name", (pm) => {
    it("surfaces publish failures for bad credentials", async ({ signal }) => {
      if (pm.name === "yarn 4") {
        vi.stubEnv("YARN_NPM_AUTH_TOKEN", "ambient-yarn-token");
        onTestFinished(() => {
          vi.unstubAllEnvs();
        });
      }

      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["0.0.1"],
              tags: { latest: "0.0.1" },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, {
          signal,
          authToken: BAD_CLIENT_AUTH_TOKEN,
        }),
        createPkgAFixture(),
      );

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).toBe(1);
      expect.soft(result.stderr).toBe("");
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .toMatchSnapshot();

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect.soft(publishRequests).toEqual([
        expect.objectContaining({
          authorization: `Bearer ${BAD_CLIENT_AUTH_TOKEN}`,
          statusCode: 401,
        }),
      ]);

      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toMatchObject({
        "dist-tags": {
          latest: "0.0.1",
        },
        name: "pkg-a",
        versions: {
          "0.0.1": {
            name: "pkg-a",
            version: "0.0.1",
          },
        },
      });
      expect.soft(packument).not.toMatchObject({
        versions: {
          "1.0.0": expect.anything(),
        },
      });
    });

    it("surfaces publish failures when not logged in", async ({ signal }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["0.0.1"],
              tags: { latest: "0.0.1" },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal, authToken: null }),
        createPkgAFixture(),
      );

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).toBe(1);
      expect.soft(result.stderr).toBe("");
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .toMatchSnapshot();

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect
        .soft(
          publishRequests.map(({ authorization, statusCode }) => ({
            authorization,
            statusCode,
          })),
        )
        .toEqual(
          // Most package managers fail locally when no token is configured. pnpm 11+
          // still sends the publish request and lets the registry reject it.
          pm.name === "pnpm 11" || pm.name === "pnpm 12"
            ? [{ authorization: undefined, statusCode: 401 }]
            : [],
        );

      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toMatchObject({
        "dist-tags": {
          latest: "0.0.1",
        },
        name: "pkg-a",
        versions: {
          "0.0.1": {
            name: "pkg-a",
            version: "0.0.1",
          },
        },
      });
      expect.soft(packument).not.toMatchObject({
        versions: {
          "1.0.0": expect.anything(),
        },
      });
    });

    it.runIf(pm.name !== "yarn 4")(
      "reads initial otp from env in non-tty mode",
      async ({ signal }) => {
        await using stack = new AsyncDisposableStack();
        const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
        const registry = stack.use(
          await createTestRegistry({
            signal,
            packages: {
              "pkg-a": {
                versions: ["0.0.1"],
                tags: { latest: "0.0.1" },
              },
            },
            auth: {
              packages: {
                "pkg-a": {
                  token: CLIENT_AUTH_TOKEN,
                  otp: { code: "654321" },
                },
              },
            },
          }),
        );
        const cwd = await pm.gitdir(
          createPmContext(registry, pmBinPath, {
            signal,
            authToken: CLIENT_AUTH_TOKEN,
          }),
          createPkgAFixture(),
        );

        const result = await runCliCommand({
          command: "publish",
          cwd,
          env: {
            [pm.name === "pnpm 11" || pm.name === "pnpm 12"
              ? "PNPM_CONFIG_OTP"
              : "NPM_CONFIG_OTP"]: "654321",
          },
          pmBinPath,
          signal,
        });
        expect.soft(result.exitCode).toBe(0);

        const publishRequests = registry.requests.filter(
          (request) =>
            request.method === "PUT" && request.pathname === "/pkg-a",
        );
        expect.soft(publishRequests).toEqual([
          expect.objectContaining({
            authorization: `Bearer ${CLIENT_AUTH_TOKEN}`,
            otpCode: "654321",
            statusCode: 201,
          }),
        ]);

        const packument = await fetchPackument(registry, "pkg-a");
        expect.soft(packument).toMatchObject({
          "dist-tags": {
            latest: "1.0.0",
          },
          name: "pkg-a",
          versions: {
            "0.0.1": {
              name: "pkg-a",
              version: "0.0.1",
            },
            "1.0.0": {
              name: "pkg-a",
              version: "1.0.0",
            },
          },
        });
      },
    );

    it("surfaces web-auth OTP publish failures in non-tty mode", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["0.0.1"],
              tags: { latest: "0.0.1" },
            },
          },
          auth: {
            packages: {
              "pkg-a": {
                token: CLIENT_AUTH_TOKEN,
                otp: { code: "654321", webAuth: true },
              },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, {
          signal,
          authToken: CLIENT_AUTH_TOKEN,
        }),
        createPkgAFixture(),
      );

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).toBe(1);
      expect.soft(result.stderr).toBe("");
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .toMatchSnapshot();

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      // Yarn 4 retries with our fake otp code provided to it in the stdin in the non-tty mode
      expect.soft(publishRequests).toHaveLength(pm.name === "yarn 4" ? 2 : 1);
      expect.soft(publishRequests[0]).toEqual(
        expect.objectContaining({
          authorization: `Bearer ${CLIENT_AUTH_TOKEN}`,
          headers: expect.objectContaining({
            ...(pm.name !== "yarn 4" && {
              "npm-auth-type": "web",
              "npm-command": "publish",
            }),
          }),
          otpCode: undefined,
          statusCode: 401,
        }),
      );

      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toMatchObject({
        "dist-tags": {
          latest: "0.0.1",
        },
        name: "pkg-a",
        versions: {
          "0.0.1": {
            name: "pkg-a",
            version: "0.0.1",
          },
        },
      });
      expect.soft(packument).not.toMatchObject({
        versions: {
          "1.0.0": expect.anything(),
        },
      });
    });

    it("retries interactively after an OTP auth challenge", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["0.0.1"],
              tags: { latest: "0.0.1" },
            },
          },
          auth: {
            packages: {
              "pkg-a": {
                token: CLIENT_AUTH_TOKEN,
                otp: { code: "654321" },
              },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, {
          signal,
          authToken: CLIENT_AUTH_TOKEN,
        }),
        createPkgAFixture(),
      );

      let output = "";
      let otpWritten = false;
      const result = await runCliCommand({
        command: "publish",
        cwd,
        onData(chunk, write) {
          output += chunk;
          if (
            !otpWritten &&
            (output.includes("Enter OTP:") ||
              output.includes("One-time password:"))
          ) {
            otpWritten = true;
            write("654321\r");
          }
        },
        pmBinPath,
        signal,
        tty: true,
      });
      expect.soft(result.exitCode).toBe(0);
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .toMatchSnapshot();

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      // We end up with 3 requests because the first non-tty attempt fails without OTP,
      // then the secon interactive attempt fails without OTP, prompts the user for the OTP and then sends the third (but second to its CLI invocation) request with the OTP.
      // Yarn 4 retries with our fake otp code provided to it in the stdin in the non-tty mode so it has one extra.
      expect.soft(publishRequests).toHaveLength(pm.name === "yarn 4" ? 4 : 3);
      expect.soft(publishRequests[0]).toEqual(
        expect.objectContaining({
          authorization: `Bearer ${CLIENT_AUTH_TOKEN}`,
          otpCode: undefined,
          statusCode: 401,
        }),
      );
      expect.soft(publishRequests.at(-2)).toEqual(
        expect.objectContaining({
          authorization: `Bearer ${CLIENT_AUTH_TOKEN}`,
          otpCode: undefined,
          statusCode: 401,
        }),
      );
      expect.soft(publishRequests.at(-1)).toEqual(
        expect.objectContaining({
          authorization: `Bearer ${CLIENT_AUTH_TOKEN}`,
          otpCode: "654321",
          statusCode: 201,
        }),
      );

      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toMatchObject({
        "dist-tags": {
          latest: "1.0.0",
        },
        name: "pkg-a",
        versions: {
          "0.0.1": {
            name: "pkg-a",
            version: "0.0.1",
          },
          "1.0.0": {
            name: "pkg-a",
            version: "1.0.0",
          },
        },
      });
    });
  });
});
