import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { temporarilySilenceLogs } from "@changesets/test-utils";
import type { Package } from "@changesets/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDependencyGraph } from "./get-dependency-graph.ts";

const consoleError = console.error;

const pkg = (name: string) => ({
  dir: `packages/${name}`,
  packageJson: { name, version: "1.0.0" },
});

beforeEach(() => {
  console.error = vi.fn();
});

afterEach(() => {
  console.error = consoleError;
});

describe("getting the dependency graph", function () {
  it("should skip dependencies specified through the link protocol", function () {
    const rootPackage: Package = {
      dir: path.resolve(),
      packageJson: { name: "root", version: "1.0.0" },
    };
    const { graph, valid } = getDependencyGraph(
      {
        tool: { type: "yarn" },
        rootDir: rootPackage.dir,
        rootPackage,
        packages: [
          {
            dir: "foo",
            packageJson: {
              name: "foo",
              version: "1.0.0",
              devDependencies: {
                bar: "link:../bar",
              },
            },
          },
          {
            dir: "bar",
            packageJson: {
              name: "bar",
              version: "1.0.0",
            },
          },
        ],
      },
      rootPackage,
    );
    expect(graph.get("foo")!.dependencies).toStrictEqual([]);
    expect(valid).toBeTruthy();
    expect((console.error as any).mock.calls).toMatchInlineSnapshot(`[]`);
  });

  it("should skip dependencies specified using a tag", function () {
    const rootPackage: Package = {
      dir: path.resolve(),
      packageJson: { name: "root", version: "1.0.0" },
    };
    const { graph, valid } = getDependencyGraph(
      {
        tool: { type: "yarn" },
        rootDir: rootPackage.dir,
        rootPackage,
        packages: [
          {
            dir: "examples/foo",
            packageJson: {
              name: "foo-example",
              version: "1.0.0",
              dependencies: {
                bar: "latest",
              },
            },
          },
          {
            dir: "packages/bar",
            packageJson: {
              name: "bar",
              version: "1.0.0",
            },
          },
        ],
      },
      rootPackage,
    );
    expect(graph.get("foo-example")!.dependencies).toStrictEqual([]);
    expect(valid).toBeTruthy();
    expect((console.error as any).mock.calls).toMatchInlineSnapshot(`[]`);
  });

  it(
    "should set valid to false if the link protocol is used in a non-dev dep",
    temporarilySilenceLogs(() => {
      const rootPackage: Package = {
        dir: path.resolve(),
        packageJson: { name: "root", version: "1.0.0" },
      };
      const { valid } = getDependencyGraph(
        {
          tool: { type: "yarn" },
          rootDir: rootPackage.dir,
          rootPackage,
          packages: [
            {
              dir: "foo",
              packageJson: {
                name: "foo",
                version: "1.0.0",
                dependencies: {
                  bar: "link:../bar",
                },
              },
            },
            {
              dir: "bar",
              packageJson: {
                name: "bar",
                version: "1.0.0",
              },
            },
          ],
        },
        rootPackage,
      );
      expect(valid).toBeFalsy();
      expect((console.error as any).mock.calls).toHaveLength(1);
      expect(
        stripVTControlCharacters((console.error as any).mock.calls[0][0]),
      ).toBe(
        `Package foo must depend on the current version of bar: 1.0.0 vs link:../bar`,
      );
    }),
  );

  it(
    "should error on dependencies not specified using workspace protocol when bumpVersionsWithWorkspaceProtocolOnly is false",
    temporarilySilenceLogs(() => {
      const rootPackage: Package = {
        dir: path.resolve(),
        packageJson: { name: "root", version: "1.0.0" },
      };
      const { valid } = getDependencyGraph(
        {
          tool: { type: "yarn" },
          rootDir: rootPackage.dir,
          rootPackage,
          packages: [
            {
              dir: "foo",
              packageJson: {
                name: "foo",
                version: "1.0.0",
                dependencies: {
                  bar: "0.9.0",
                },
              },
            },
            {
              dir: "bar",
              packageJson: {
                name: "bar",
                version: "1.0.0",
              },
            },
          ],
        },
        rootPackage,
      );
      expect(valid).toBe(false);
      expect(
        stripVTControlCharacters((console.error as any).mock.calls[0][0]),
      ).toMatchInlineSnapshot(
        `"Package foo must depend on the current version of bar: 1.0.0 vs 0.9.0"`,
      );
    }),
  );

  it(
    "should skip dependencies not specified using workspace protocol when bumpVersionsWithWorkspaceProtocolOnly is true",
    temporarilySilenceLogs(() => {
      const rootPackage: Package = {
        dir: path.resolve(),
        packageJson: { name: "root", version: "1.0.0" },
      };
      const { valid } = getDependencyGraph(
        {
          tool: { type: "yarn" },
          rootDir: rootPackage.dir,
          rootPackage,
          packages: [
            {
              dir: "foo",
              packageJson: {
                name: "foo",
                version: "1.0.0",
                dependencies: {
                  bar: "0.9.0",
                },
              },
            },
            {
              dir: "bar",
              packageJson: {
                name: "bar",
                version: "1.0.0",
              },
            },
          ],
        },
        rootPackage,
        {
          bumpVersionsWithWorkspaceProtocolOnly: true,
        },
      );
      expect(valid).toBe(true);
      expect((console.error as any).mock.calls).toMatchInlineSnapshot(`[]`);
    }),
  );

  it("should treat workspace path dependencies as valid local dependencies", () => {
    const rootPackage: Package = {
      dir: path.resolve(),
      packageJson: { name: "root", version: "1.0.0" },
    };
    const { graph, valid } = getDependencyGraph(
      {
        tool: { type: "pnpm" },
        rootDir: rootPackage.dir,
        rootPackage,
        packages: [
          {
            dir: "packages/foo",
            packageJson: {
              name: "foo",
              version: "1.0.0",
              dependencies: {
                bar: "workspace:packages/bar",
              },
            },
          },
          {
            dir: "packages/bar",
            packageJson: {
              name: "bar",
              version: "1.0.0",
            },
          },
        ],
      },
      rootPackage,
    );

    expect(graph.get("foo")!.dependencies).toStrictEqual(["bar"]);
    expect(valid).toBeTruthy();
    expect((console.error as any).mock.calls).toMatchInlineSnapshot(`[]`);
  });

  it(
    "should error on mismatched workspace path dependencies",
    temporarilySilenceLogs(() => {
      const rootPackage: Package = {
        dir: path.resolve(),
        packageJson: { name: "root", version: "1.0.0" },
      };
      const { graph, valid } = getDependencyGraph(
        {
          tool: { type: "pnpm" },
          rootDir: rootPackage.dir,
          rootPackage,
          packages: [
            {
              dir: "packages/foo",
              packageJson: {
                name: "foo",
                version: "1.0.0",
                dependencies: {
                  bar: "workspace:packages/not-bar",
                },
              },
            },
            {
              dir: "packages/bar",
              packageJson: {
                name: "bar",
                version: "1.0.0",
              },
            },
          ],
        },
        rootPackage,
      );

      expect(graph.get("foo")!.dependencies).toStrictEqual([]);
      expect(valid).toBe(false);
      expect(
        stripVTControlCharacters((console.error as any).mock.calls[0][0]),
      ).toMatchInlineSnapshot(
        `"Package foo must depend on the current version of bar: 1.0.0 vs workspace:packages/not-bar"`,
      );
    }),
  );

  it("should follow pnpm workspace aliases", function () {
    const rootPackage: Package = {
      dir: path.resolve(),
      packageJson: { name: "root", version: "1.0.0" },
    };
    const { graph, valid } = getDependencyGraph(
      {
        tool: { type: "pnpm" },
        rootDir: rootPackage.dir,
        rootPackage,
        packages: [
          {
            dir: "packages/foo",
            packageJson: {
              name: "foo",
              version: "1.0.0",
              dependencies: {
                "bar-alias": "workspace:bar@*",
                "scoped-alias": "workspace:@scope/baz@^1.0.0",
              },
            },
          },
          {
            dir: "packages/bar",
            packageJson: {
              name: "bar",
              version: "1.0.0",
            },
          },
          {
            dir: "packages/baz",
            packageJson: {
              name: "@scope/baz",
              version: "1.0.0",
            },
          },
        ],
      },
      rootPackage,
    );

    expect(graph.get("foo")!.dependencies).toStrictEqual(["bar", "@scope/baz"]);
    expect(valid).toBeTruthy();
  });

  it("should not treat an alias key as a dependency on a workspace package with the same name", function () {
    const { graph } = graphFor({ bar: "workspace:baz@*" });
    expect(graph.get("foo")!.dependencies).toStrictEqual(["baz"]);
  });

  it("should ignore pnpm workspace aliases to packages outside the workspace", function () {
    const { graph } = graphFor({ bar: "workspace:external@*" });
    expect(graph.get("foo")!.dependencies).toStrictEqual([]);
  });

  it("should not parse workspace paths as pnpm workspace aliases", function () {
    const { graph } = graphFor({ bar: "workspace:../packages/@scope/foo" });
    expect(graph.get("foo")!.dependencies).toStrictEqual([]);
  });

  it("should list a package once when it is depended on through several aliases", function () {
    const { graph } = graphFor({
      bar: "workspace:*",
      "bar-alias": "workspace:bar@*",
      "bar-other-alias": "workspace:bar@^",
    });
    expect(graph.get("foo")!.dependencies).toStrictEqual(["bar"]);
  });

  it("should keep the alias in errors about pnpm workspace aliases", function () {
    graphFor({ "bar-alias": "workspace:bar@^0.1.0" });
    expect(
      stripVTControlCharacters((console.error as any).mock.calls[0][0]),
    ).toMatchInlineSnapshot(
      `"Package foo must depend on the current version of bar: 1.0.0 vs workspace:bar@^0.1.0"`,
    );
  });
});

function graphFor(dependencies: Record<string, string>) {
  const rootPackage: Package = {
    dir: path.resolve(),
    packageJson: { name: "root", version: "1.0.0" },
  };
  return getDependencyGraph(
    {
      tool: { type: "pnpm" },
      rootDir: rootPackage.dir,
      rootPackage,
      packages: [
        {
          dir: "packages/foo",
          packageJson: { name: "foo", version: "1.0.0", dependencies },
        },
        pkg("bar"),
        pkg("baz"),
      ],
    },
    rootPackage,
  );
}
