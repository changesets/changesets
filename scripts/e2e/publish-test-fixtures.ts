import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createGzip } from "node:zlib";
import { packTar, type TarSource } from "modern-tar/fs";
import { createPkgAFixture } from "./e2e-utils.ts";

type TarballContentEntry = {
  path: string;
  content: string | Uint8Array;
};

type PackedPackage = {
  name: string;
  version: string;
};

const TAR_ENTRY_MODE = 0o644;
const TAR_ENTRY_MTIME = new Date("1985-10-26T08:15:00.000Z");

export function getPackageTarballFilename(
  packageName: string,
  version: string,
) {
  return `${packageName.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;
}

export async function packTarball(entries: TarballContentEntry[]) {
  const sources: TarSource[] = entries.map((entry) => ({
    type: "content",
    target: entry.path,
    content: entry.content,
    mode: TAR_ENTRY_MODE,
    mtime: TAR_ENTRY_MTIME,
  }));
  const chunks: Buffer[] = [];
  const stream = packTar(sources).pipe(createGzip());

  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
}

export async function createPackedDir(cwd: string, packages: PackedPackage[]) {
  const packedDir = path.join(cwd, ".packed");
  const packagesDir = path.join(packedDir, "packages");
  await fs.mkdir(packagesDir, { recursive: true });
  const plan = [];

  for (const pkg of packages) {
    const manifest = {
      name: pkg.name,
      version: pkg.version,
      description: "",
      files: ["index.js"],
      license: "MIT",
      type: "module",
      changesetsPackedManifest: true,
    };
    const tarball = await packTarball([
      {
        path: "package/package.json",
        content: `${JSON.stringify(manifest, undefined, 2)}\n`,
      },
      { path: "package/index.js", content: `export default '${pkg.name}';\n` },
    ]);
    const filename = getPackageTarballFilename(pkg.name, pkg.version);
    await fs.writeFile(path.join(packagesDir, filename), tarball);
    plan.push({
      kind: "publish",
      name: pkg.name,
      version: pkg.version,
      access: "public",
      tag: "latest",
      tarball: {
        path: `packages/${filename}`,
        integrity: `sha256-${createHash("sha256").update(tarball).digest("base64")}`,
      },
    });
  }

  await fs.writeFile(
    path.join(packedDir, "publish-plan.json"),
    JSON.stringify({
      version: 1,
      plan: [plan],
    }),
  );
  return packedDir;
}

export function createFourPackageFixture() {
  const fixture = createPkgAFixture();
  for (const name of ["pkg-b", "pkg-c", "pkg-d"]) {
    fixture[`packages/${name}/package.json`] = JSON.stringify({
      name,
      version: "1.0.0",
      dependencies: { "pkg-a": "1.0.0" },
    });
  }
  return fixture;
}
