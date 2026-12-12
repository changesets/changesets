import { tagExists } from "@changesets/git";
import { describe, expect, it } from "vitest";
import {
  createPkgAFixture,
  getPmBinPath,
  pmCases,
  runCliCommand,
} from "./e2e-utils.ts";
import {
  createFourPackageFixture,
  createPackedDir,
} from "./publish-test-fixtures.ts";
import {
  createPmContext,
  createTestRegistry,
  fetchPackument,
  fetchStage,
} from "./test-registry.ts";

const stagingPmCases = pmCases.filter(
  ({ name }) => name === "npm 12" || name === "pnpm 11" || name === "yarn 4",
);

describe("Publish command e2e", () => {
  describe.each(stagingPmCases)("$name", (pm) => {
    it("rejects staging a version published after preflight", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          async middleware({ request, record, pnpr }) {
            if (
              request.method !== "POST" ||
              record.pathname !== "/-/stage/package/pkg-a"
            )
              return;
            await pnpr.seedPackage("pkg-a", {
              versions: ["1.0.0"],
              tags: { latest: "1.0.0" },
            });
            return Response.json(
              { error: 'Cannot stage previously published version "1.0.0".' },
              { status: 409 },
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
        args: ["--stage"],
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).not.toBe(0);
      expect.soft(await tagExists("pkg-a@1.0.0", cwd)).toBe(false);
      const conflictIndex = registry.requests.findIndex(
        (request) => request.statusCode === 409,
      );
      expect.soft(conflictIndex).toBeGreaterThanOrEqual(0);
      expect
        .soft(
          registry.requests
            .slice(conflictIndex + 1)
            .some(
              (request) =>
                request.method === "GET" && request.pathname === "/pkg-a",
            ),
        )
        .toBe(true);
      expect
        .soft(result.stdout + result.stderr)
        .toContain('Cannot stage previously published version "1.0.0".');
    });

    it("preserves the staging conflict when recovery info is unauthorized", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      let conflicted = false;
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": {
              versions: ["0.9.0", { version: "1.0.0", staged: true }],
              tags: { latest: "0.9.0" },
            },
          },
          async middleware({ request, record }) {
            if (
              request.method === "POST" &&
              record.pathname === "/-/stage/package/pkg-a"
            ) {
              conflicted = true;
              return Response.json(
                {
                  error: 'Cannot stage previously published version "1.0.0".',
                },
                { status: 409 },
              );
            }
            if (
              conflicted &&
              request.method === "GET" &&
              record.pathname === "/pkg-a"
            ) {
              return Response.json({ error: "Unauthorized" }, { status: 401 });
            }
          },
        }),
      );
      const packument = await fetchPackument(registry, "pkg-a");
      expect.soft(packument).toHaveProperty(["versions", "0.9.0"]);
      expect.soft(packument).not.toHaveProperty(["versions", "1.0.0"]);
      expect.soft(packument).toHaveProperty(["dist-tags", "latest"], "0.9.0");
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        createPkgAFixture(),
      );
      const result = await runCliCommand({
        command: "publish",
        args: ["--stage"],
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).not.toBe(0);
      expect.soft(await tagExists("pkg-a@1.0.0", cwd)).toBe(false);
      const conflictIndex = registry.requests.findIndex(
        (request) => request.statusCode === 409,
      );
      expect.soft(conflictIndex).toBeGreaterThanOrEqual(0);
      expect
        .soft(
          registry.requests
            .slice(conflictIndex + 1)
            .some(
              (request) =>
                request.method === "GET" && request.pathname === "/pkg-a",
            ),
        )
        .toBe(true);
      expect
        .soft(result.stdout + result.stderr)
        .toContain('Cannot stage previously published version "1.0.0".');
    });

    it("rejects publishing over a staged version during sequential publishing", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      let writes = 0;
      let conflictName: string | undefined;
      const registry = stack.use(
        await createTestRegistry({
          signal,
          async middleware({ request, pnpr, record }) {
            if (request.method !== "PUT" || ++writes !== 1) return;
            conflictName = record.packageName;
            await pnpr.seedPackage(conflictName!, {
              versions: [{ version: "1.0.0", staged: true }],
              tags: { latest: "1.0.0" },
            });
            return Response.json(
              {
                error: 'Cannot publish over previously staged version "1.0.0".',
              },
              { status: 409 },
            );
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
      expect.soft(result.exitCode).not.toBe(0);
      expect.soft(conflictName).toBeDefined();
      expect.soft(await tagExists(`${conflictName}@1.0.0`, cwd)).toBe(false);
      expect
        .soft(registry.requests.some((request) => request.statusCode === 409))
        .toBe(true);
    });

    it("rejects publishing over a staged version during bulk publishing", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      let writes = 0;
      let conflictName: string | undefined;
      const registry = stack.use(
        await createTestRegistry({
          signal,
          async middleware({ request, pnpr, record }) {
            if (request.method !== "PUT" || ++writes !== 2) return;
            conflictName = record.packageName;
            await pnpr.seedPackage(conflictName!, {
              versions: [{ version: "1.0.0", staged: true }],
              tags: { latest: "1.0.0" },
            });
            return Response.json(
              {
                error: 'Cannot publish over previously staged version "1.0.0".',
              },
              { status: 409 },
            );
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
      expect.soft(result.exitCode).not.toBe(0);
      expect.soft(conflictName).toBeDefined();
      expect.soft(await tagExists(`${conflictName}@1.0.0`, cwd)).toBe(false);
      expect
        .soft(registry.requests.some((request) => request.statusCode === 409))
        .toBe(true);
    });

    it("skips duplicate stages before and after switching to bulk", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      let stages = 0;
      const duplicates = new Set<string>();
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": { versions: ["0.9.0"], tags: { latest: "0.9.0" } },
          },
          async middleware({ request, record, pnpr }) {
            if (
              request.method !== "POST" ||
              !record.pathname.startsWith("/-/stage/package/")
            )
              return;
            if (++stages !== 1 && stages !== 3) return;
            const name = record.pathname.slice("/-/stage/package/".length);
            duplicates.add(name);
            await pnpr.seedPackage(name, {
              versions: [{ version: "1.0.0", staged: true }],
              tags: { latest: "1.0.0" },
            });
            return Response.json(
              { error: 'Cannot stage previously published version "1.0.0".' },
              { status: 409 },
            );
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
        args: ["--stage"],
        cwd,
        pmBinPath,
        signal,
        tty: false,
      });
      expect.soft(result.exitCode).toBe(0);
      const requests = registry.requests.filter(
        (request) =>
          request.method === "POST" &&
          request.pathname.startsWith("/-/stage/package/"),
      );
      expect
        .soft(requests.slice(0, 2).map((request) => request.statusCode))
        .toEqual([409, 201]);
      expect
        .soft(
          requests
            .map((request) => request.statusCode)
            .toSorted((a, b) => (a ?? Infinity) - (b ?? Infinity)),
        )
        .toEqual([201, 201, 409, 409]);
      expect.soft(requests).toHaveLength(4);
      for (const name of duplicates) {
        const conflictIndex = registry.requests.findIndex(
          (request) =>
            request.statusCode === 409 &&
            request.pathname === `/-/stage/package/${name}`,
        );
        expect
          .soft(
            registry.requests
              .slice(conflictIndex + 1)
              .some(
                (request) =>
                  request.method === "GET" &&
                  decodeURIComponent(request.pathname) === `/${name}`,
              ),
          )
          .toBe(true);
      }
      for (const name of ["pkg-a", "pkg-b", "pkg-c", "pkg-d"]) {
        expect
          .soft(await tagExists(`${name}@1.0.0`, cwd))
          .toBe(!duplicates.has(name));
      }
      expect
        .soft(result.stdout)
        .not.toContain("Some packages failed to publish");
    });

    it("stages the first version of a package with --stage", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      let stages = 0;
      const registry = stack.use(
        await createTestRegistry({
          signal,
          async middleware({ request, record }) {
            if (
              request.method === "POST" &&
              record.pathname === "/-/stage/package/pkg-a" &&
              ++stages === 2
            ) {
              return Response.json(
                {
                  error: 'Cannot stage previously published version "1.0.0".',
                },
                { status: 409 },
              );
            }
          },
        }),
      );
      const fixture = createPkgAFixture();
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        fixture,
      );

      const stageResult = await runCliCommand({
        command: "publish",
        args: ["--stage"],
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(stageResult.exitCode).toBe(0);
      const stageId = registry.requests.find(
        (request) => request.stageId,
      )?.stageId;
      expect(stageId).toEqual(expect.any(String));
      expect.soft(await fetchStage(registry, stageId!)).toMatchObject({
        id: stageId,
        packageName: "pkg-a",
        version: "1.0.0",
        tag: "latest",
      });
      expect.soft(await tagExists("pkg-a@1.0.0", cwd)).toBe(true);

      const response = await fetch(new URL("pkg-a", registry.url));
      expect.soft(response.status).toBe(404);
      const rerun = await runCliCommand({
        command: "publish",
        args: ["--stage"],
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(rerun.exitCode).toBe(0);
      expect
        .soft(
          registry.requests
            .filter((request) => request.method === "POST")
            .map((request) => request.statusCode),
        )
        .toEqual([201, 409]);
    });

    it("stages an existing package when enabled in config", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(
        await createTestRegistry({
          signal,
          packages: {
            "pkg-a": { versions: ["0.0.1"], tags: { latest: "0.0.1" } },
          },
        }),
      );
      const fixture = createPkgAFixture();
      const config = JSON.parse(fixture[".changeset/config.json"] as string);
      fixture[".changeset/config.json"] = JSON.stringify({
        ...config,
        stagedPublishing: true,
      });
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        fixture,
      );

      const stageResult = await runCliCommand({
        command: "publish",
        args: [],
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(stageResult.exitCode).toBe(0);
      const stageId = registry.requests.find(
        (request) => request.stageId,
      )?.stageId;
      expect(stageId).toEqual(expect.any(String));
      expect.soft(await fetchStage(registry, stageId!)).toMatchObject({
        id: stageId,
        packageName: "pkg-a",
        version: "1.0.0",
        tag: "latest",
      });
      expect.soft(await tagExists("pkg-a@1.0.0", cwd)).toBe(true);

      const response = await fetch(new URL("pkg-a", registry.url));
      expect.soft(response.status).toBe(200);
      const packument = await response.json();
      expect.soft(packument).not.toHaveProperty(["versions", "1.0.0"]);
    });

    it("publishes with --no-stage when staging is enabled in config", async ({
      signal,
    }) => {
      await using stack = new AsyncDisposableStack();
      const { pmBinPath } = stack.use(await getPmBinPath(pm.bins));
      const registry = stack.use(await createTestRegistry({ signal }));
      const fixture = createPkgAFixture();
      const config = JSON.parse(fixture[".changeset/config.json"] as string);
      fixture[".changeset/config.json"] = JSON.stringify({
        ...config,
        stagedPublishing: true,
      });
      const cwd = await pm.gitdir(
        createPmContext(registry, pmBinPath, { signal }),
        fixture,
      );
      const result = await runCliCommand({
        command: "publish",
        args: ["--no-stage"],
        cwd,
        pmBinPath,
        signal,
      });
      expect.soft(result.exitCode).toBe(0);
      expect
        .soft(await fetchPackument(registry, "pkg-a"))
        .toHaveProperty(["versions", "1.0.0"]);
      expect
        .soft(
          registry.requests.some((request) =>
            request.pathname.startsWith("/-/stage/"),
          ),
        )
        .toBe(false);
    });

    it.runIf(pm.name !== "yarn 4")(
      "stages a package from a packed publish plan",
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
          args: ["--stage", "--from-pack-dir", packedDir],
          cwd,
          pmBinPath,
          signal,
        });
        expect.soft(result.exitCode).toBe(0);
        expect
          .soft(
            registry.requests
              .filter((request) => request.method === "POST")
              .map((request) => request.pathname),
          )
          .toEqual(["/-/stage/package/pkg-a"]);
        expect.soft(await tagExists("pkg-a@1.0.0", cwd)).toBe(true);
      },
    );
  });
});
