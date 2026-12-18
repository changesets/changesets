import { tagExists } from "@changesets/git";
import { describe, expect, it } from "vitest";
import {
  createPkgAFixture,
  getPmBinPath,
  pmCases,
  runCliCommand,
} from "./e2e-utils.ts";
import { createPackedDir } from "./publish-test-fixtures.ts";
import { sanitizePublishLog } from "./sanitize-publish-log.ts";
import {
  createPmContext,
  createTestRegistry,
  fetchPackument,
} from "./test-registry.ts";

describe("Publish command e2e", () => {
  describe.each(pmCases)("$name", (pm) => {
    it("publishes a new version of a package", async ({ signal }) => {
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

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect.soft(publishRequests).toEqual([
        expect.objectContaining({
          authorization: `Bearer ${registry.pnprToken}`,
          otpCode: undefined,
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
    });

    it("surfaces pre-publish errors", async ({ signal }) => {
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
        createPmContext(registry, pmBinPath, { signal }),
        {
          ...createPkgAFixture(),
          "packages/pkg-a/package.json": JSON.stringify({
            name: "pkg-a",
            version: "1.0.0",
            description: "",
            files: ["index.js"],
            license: "MIT",
            scripts: {
              prepack:
                "node -e \"console.log(JSON.stringify({ lifecycle: 'output' })); console.error('prepack failed'); process.exit(1)\"",
            },
            type: "module",
          }),
        },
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
      expect.soft(publishRequests).toEqual([]);

      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toMatchObject({
        "dist-tags": {
          latest: "0.0.1",
        },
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

    it("publishes a first version of a package", async ({ signal }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(await createTestRegistry({ signal }));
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
      expect.soft(result.stderr).toBe("");
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .toMatchSnapshot();

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect.soft(publishRequests).toEqual([
        expect.objectContaining({
          authorization: `Bearer ${registry.pnprToken}`,
          otpCode: undefined,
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
          "1.0.0": {
            name: "pkg-a",
            version: "1.0.0",
          },
        },
      });
    });

    it("handles lifecycle stdout while publishing", async ({ signal }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(await createTestRegistry({ signal }));
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        {
          ...createPkgAFixture(),
          "packages/pkg-a/package.json": JSON.stringify({
            name: "pkg-a",
            version: "1.0.0",
            description: "",
            files: ["index.js"],
            license: "MIT",
            scripts: {
              prepack:
                "node -e \"console.log(JSON.stringify({ lifecycle: 'output' }))\"",
            },
            type: "module",
          }),
        },
      );

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).toBe(0);
      expect.soft(result.stderr).toBe("");
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .toMatchSnapshot();

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect.soft(publishRequests).toEqual([
        expect.objectContaining({
          authorization: `Bearer ${registry.pnprToken}`,
          otpCode: undefined,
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
          "1.0.0": {
            name: "pkg-a",
            version: "1.0.0",
          },
        },
      });
    });

    it("publishes a new pre version of an only-pre package without existing latest tag", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["1.0.0-beta.0"],
              tags: { beta: "1.0.0-beta.0" },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        createPkgAFixture({ version: "1.0.0-beta.1", pre: "beta" }),
      );

      const initialPackument = await fetchPackument(registry, "pkg-a");
      expect.soft(initialPackument).toMatchObject({
        "dist-tags": {
          beta: "1.0.0-beta.0",
        },
        name: "pkg-a",
      });
      expect.soft(initialPackument).not.toMatchObject({
        "dist-tags": {
          latest: expect.anything(),
        },
      });

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).toBe(0);

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect.soft(publishRequests).toEqual([
        expect.objectContaining({
          authorization: `Bearer ${registry.pnprToken}`,
          otpCode: undefined,
          statusCode: 201,
        }),
      ]);
      await expect
        .soft(tagExists("pkg-a@1.0.0-beta.1", cwd))
        .resolves.toBe(true);

      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toMatchObject({
        "dist-tags": {
          beta: "1.0.0-beta.1",
        },
        name: "pkg-a",
        versions: {
          "1.0.0-beta.0": {
            name: "pkg-a",
            version: "1.0.0-beta.0",
          },
          "1.0.0-beta.1": {
            name: "pkg-a",
            version: "1.0.0-beta.1",
          },
        },
      });
    });

    it("publishes a new pre version of an only-pre package with existing latest tag", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["1.0.0-beta.0"],
              tags: {
                beta: "1.0.0-beta.0",
                latest: "1.0.0-beta.0",
              },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        createPkgAFixture({ version: "1.0.0-beta.1", pre: "beta" }),
      );

      const initialPackument = await fetchPackument(registry, "pkg-a");
      expect.soft(initialPackument).toMatchObject({
        "dist-tags": {
          beta: "1.0.0-beta.0",
          latest: "1.0.0-beta.0",
        },
        name: "pkg-a",
      });

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).toBe(0);

      const publishRequests = registry.requests.filter(
        (request) => request.method === "PUT" && request.pathname === "/pkg-a",
      );
      expect.soft(publishRequests).toEqual([
        expect.objectContaining({
          authorization: `Bearer ${registry.pnprToken}`,
          otpCode: undefined,
          statusCode: 201,
        }),
      ]);
      await expect
        .soft(tagExists("pkg-a@1.0.0-beta.1", cwd))
        .resolves.toBe(true);

      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toMatchObject({
        "dist-tags": {
          beta: "1.0.0-beta.0",
          latest: "1.0.0-beta.1",
        },
        name: "pkg-a",
        versions: {
          "1.0.0-beta.0": {
            name: "pkg-a",
            version: "1.0.0-beta.0",
          },
          "1.0.0-beta.1": {
            name: "pkg-a",
            version: "1.0.0-beta.1",
          },
        },
      });
    });

    it("skips already-published pre version of an only-pre package without existing latest tag", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["1.0.0-beta.1"],
              tags: { beta: "1.0.0-beta.1" },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        createPkgAFixture({ version: "1.0.0-beta.1", pre: "beta" }),
      );

      const initialPackument = await fetchPackument(registry, "pkg-a");
      expect.soft(initialPackument).not.toMatchObject({
        "dist-tags": {
          latest: expect.anything(),
        },
      });

      const result = await runCliCommand({
        command: "publish",
        cwd,
        pmBinPath,
        signal,
      });

      expect.soft(result.exitCode).toBe(0);
      expect
        .soft(sanitizePublishLog(result.stdout, registry.url))
        .not.toContain("Published pkg-a@1.0.0-beta.1!");
      await expect
        .soft(tagExists("pkg-a@1.0.0-beta.1", cwd))
        .resolves.toBe(false);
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
          beta: "1.0.0-beta.1",
        },
        name: "pkg-a",
        versions: {
          "1.0.0-beta.1": {
            name: "pkg-a",
            version: "1.0.0-beta.1",
          },
        },
      });
      expect.soft(packument).not.toMatchObject({
        "dist-tags": {
          latest: expect.anything(),
        },
      });
    });

    it("skips already-published pre version of an only-pre package with existing latest tag", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["1.0.0-beta.1"],
              tags: {
                beta: "1.0.0-beta.1",
                latest: "1.0.0-beta.1",
              },
            },
          },
        }),
      );
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        createPkgAFixture({ version: "1.0.0-beta.1", pre: "beta" }),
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
        .not.toContain("Published pkg-a@1.0.0-beta.1!");
      await expect
        .soft(tagExists("pkg-a@1.0.0-beta.1", cwd))
        .resolves.toBe(false);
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
          beta: "1.0.0-beta.1",
          latest: "1.0.0-beta.1",
        },
        name: "pkg-a",
        versions: {
          "1.0.0-beta.1": {
            name: "pkg-a",
            version: "1.0.0-beta.1",
          },
        },
      });
    });

    it.runIf(pm.name !== "yarn 4")(
      "publishes from a pack directory",
      async ({ signal }) => {
        await using stack = new AsyncDisposableStack();
        const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
        const registry = stack.use(await createTestRegistry({ signal }));
        const cwd = await pm.gitdir(
          createPmContext(registry, pmBinPath, { signal }),
          createPkgAFixture(),
        );
        const packedDir = await createPackedDir(cwd, [
          { name: "pkg-a", version: "1.0.0" },
        ]);

        const result = await runCliCommand({
          command: "publish",
          args: ["--from-pack-dir", packedDir],
          cwd,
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
            authorization: `Bearer ${registry.pnprToken}`,
            otpCode: undefined,
            statusCode: 201,
          }),
        ]);

        await expect.soft(tagExists("pkg-a@1.0.0", cwd)).resolves.toBe(true);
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
              changesetsPackedManifest: true,
            },
          },
        });
      },
    );
  });
});
