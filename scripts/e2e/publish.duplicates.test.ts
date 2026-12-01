import { tagExists } from "@changesets/git";
import { describe, expect, it } from "vitest";
import {
  createPkgAFixture,
  getPmBinPath,
  pmCases,
  runCliCommand,
} from "./e2e-utils.ts";
import { createFourPackageFixture } from "./publish-test-fixtures.ts";
import { sanitizePublishLog } from "./sanitize-publish-log.ts";
import {
  createPmContext,
  createTestRegistry,
  fetchPackument,
} from "./test-registry.ts";

describe("Publish command e2e", () => {
  describe.each(pmCases)("$name", (pm) => {
    it("tolerates duplicate publishes in bulk", async ({ signal }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      let writes = 0;
      const duplicates = new Set<string>();
      const registry = stack.use(
        await createTestRegistry({
          signal,
          async middleware({ request, pnpr, record }) {
            if (request.method !== "PUT") return;
            if (++writes === 1 || writes === 3) {
              duplicates.add(record.packageName!);
              return Response.json(
                {
                  error:
                    "You cannot publish over the previously published versions: 1.0.0.",
                },
                { status: 403 },
              );
            }
            return pnpr.fetch(request);
          },
        }),
      );
      const fixture = createFourPackageFixture();
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        fixture,
      );
      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
        tty: false,
      });
      expect.soft(result.exitCode).toBe(0);
      expect.soft(writes).toBe(4);
      expect.soft(duplicates.size).toBe(2);
      for (const name of ["pkg-a", "pkg-b", "pkg-c", "pkg-d"])
        expect
          .soft(await tagExists(`${name}@1.0.0`, cwd))
          .toBe(!duplicates.has(name));
    });

    it("tolerates duplicate publishes before and after switching to bulk", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      let writes = 0;
      const duplicates = new Set<string>();
      const registry = stack.use(
        await createTestRegistry({
          signal,
          async middleware({ request, pnpr, record }) {
            if (request.method !== "PUT") return;
            if (++writes === 1 || writes === 3) {
              duplicates.add(record.packageName!);
              return Response.json(
                {
                  error:
                    "You cannot publish over the previously published versions: 1.0.0.",
                },
                { status: 403 },
              );
            }
            return pnpr.fetch(request);
          },
        }),
      );
      const fixture = createFourPackageFixture();
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        fixture,
      );
      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
        tty: true,
      });
      expect.soft(result.exitCode).toBe(0);
      expect.soft(writes).toBe(4);
      expect.soft(duplicates.size).toBe(2);
      for (const name of ["pkg-a", "pkg-b", "pkg-c", "pkg-d"])
        expect
          .soft(await tagExists(`${name}@1.0.0`, cwd))
          .toBe(!duplicates.has(name));
    });

    it("does not publish an already-published version", async ({ signal }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["1.0.0"],
              tags: { latest: "1.0.0" },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        createPkgAFixture(),
      );

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });

      expect.soft(result.exitCode).toBe(0);
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .not.toContain("Published pkg-a@1.0.0!");
      await expect.soft(tagExists("pkg-a@1.0.0", cwd)).resolves.toBe(false);
      expect
        .soft(
          registry.requests.filter(
            (request) =>
              request.method === "PUT" && request.pathname === "/pkg-a",
          ),
        )
        .toEqual([]);

      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toMatchObject({
        "dist-tags": {
          latest: "1.0.0",
        },
        name: "pkg-a",
        versions: {
          "1.0.0": {
            name: "pkg-a",
            version: "1.0.0",
          },
        },
      });
    });

    it("skips already-published version publish errors after our publish plan preflight", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      let packageSeeded = false;
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["0.0.1"],
              tags: { latest: "0.0.1" },
            },
          },
          async middleware({ pnpr, record, request }) {
            if (record.packageName !== "pkg-a") {
              return;
            }

            if (request.method === "GET" && !packageSeeded) {
              const response = await pnpr.fetch(request);
              await pnpr.seedPackage("pkg-a", {
                versions: ["1.0.0"],
                tags: { latest: "1.0.0" },
              });
              packageSeeded = true;
              return response;
            }

            if (request.method === "PUT") {
              // pnpr currently accepts publishing over an existing version here, while
              // npm rejects it. Keep this response synthetic to exercise npm's
              // already-published race semantics.
              return Response.json(
                {
                  error:
                    "You cannot publish over the previously published versions: 1.0.0.",
                  success: false,
                },
                { status: 403 },
              );
            }
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        createPkgAFixture(),
      );

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).toBe(0);
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .not.toContain("Published pkg-a@1.0.0!");
      await expect.soft(tagExists("pkg-a@1.0.0", cwd)).resolves.toBe(false);

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect.soft(publishRequests.map((request) => request.statusCode)).toEqual(
        // npm 11+ rejects an already-published version during its local
        // preflight, including when pnpm 10 delegates to npm. Other clients
        // send the PUT and receive the registry's 403.
        ["npm 11", "npm 12", "pnpm 10 + npm 12"].includes(pm.name) ? [] : [403],
      );
    });

    it("skips already-published version publish errors after possible package manager preflights", async ({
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
          async middleware({ pnpr, record, request }) {
            if (request.method !== "PUT" || record.packageName !== "pkg-a") {
              return;
            }

            const body = record.bodyJson;
            const requestedVersions =
              body &&
              typeof body === "object" &&
              "versions" in body &&
              body.versions &&
              typeof body.versions === "object"
                ? Object.keys(body.versions)
                : [];

            if (!requestedVersions.includes("1.0.0")) {
              return pnpr.fetch(request);
            }

            await pnpr.seedPackage("pkg-a", {
              versions: ["1.0.0"],
              tags: { latest: "1.0.0" },
            });
            // pnpr currently accepts publishing over an existing version here, while
            // npm rejects it. Keep this response synthetic to exercise npm's
            // already-published race semantics.
            return Response.json(
              {
                error:
                  "You cannot publish over the previously published versions: 1.0.0.",
                success: false,
              },
              { status: 403 },
            );
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        createPkgAFixture(),
      );

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });
      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect.soft(result.exitCode).toBe(0);
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .not.toContain("Published pkg-a@1.0.0!");
      await expect.soft(tagExists("pkg-a@1.0.0", cwd)).resolves.toBe(false);
      expect.soft(publishRequests).toEqual([
        expect.objectContaining({
          authorization: `Bearer ${registry.pnprToken}`,
          statusCode: 403,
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
    });
  });
});
