import { describe, expect, test } from "vitest";
import { shouldSkipPackage } from "./index.ts";

function pkg(packageJson: {
  name: string;
  version?: string;
  private?: boolean;
}) {
  return {
    dir: `/repo/packages/${packageJson.name}`,
    // `version` is optional at runtime: packages without a version field
    // exist in real workspaces and must be skipped, not crash.
    packageJson: packageJson as { name: string; version: string },
  };
}

describe("shouldSkipPackage", () => {
  test("does not skip a public, versioned package that is not ignored", () => {
    expect(
      shouldSkipPackage(pkg({ name: "pkg-a", version: "1.0.0" }), {
        ignore: [],
        allowPrivatePackages: false,
      }),
    ).toBe(false);
  });

  test("skips a package named in the ignore list", () => {
    expect(
      shouldSkipPackage(pkg({ name: "pkg-a", version: "1.0.0" }), {
        ignore: ["pkg-b", "pkg-a"],
        allowPrivatePackages: false,
      }),
    ).toBe(true);
  });

  test("skips an ignored package even when private packages are allowed", () => {
    expect(
      shouldSkipPackage(
        pkg({ name: "pkg-a", version: "1.0.0", private: true }),
        { ignore: ["pkg-a"], allowPrivatePackages: true },
      ),
    ).toBe(true);
  });

  test("skips a private package when private packages are not allowed", () => {
    expect(
      shouldSkipPackage(
        pkg({ name: "pkg-a", version: "1.0.0", private: true }),
        { ignore: [], allowPrivatePackages: false },
      ),
    ).toBe(true);
  });

  test("does not skip a private, versioned package when private packages are allowed", () => {
    expect(
      shouldSkipPackage(
        pkg({ name: "pkg-a", version: "1.0.0", private: true }),
        { ignore: [], allowPrivatePackages: true },
      ),
    ).toBe(false);
  });

  test("skips a package without a version", () => {
    expect(
      shouldSkipPackage(pkg({ name: "pkg-a" }), {
        ignore: [],
        allowPrivatePackages: false,
      }),
    ).toBe(true);
  });

  test("skips a private package without a version even when private packages are allowed", () => {
    expect(
      shouldSkipPackage(pkg({ name: "pkg-a", private: true }), {
        ignore: [],
        allowPrivatePackages: true,
      }),
    ).toBe(true);
  });

  test("skips a package with an empty version", () => {
    expect(
      shouldSkipPackage(pkg({ name: "pkg-a", version: "" }), {
        ignore: [],
        allowPrivatePackages: false,
      }),
    ).toBe(true);
  });
});
