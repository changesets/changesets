// Temporary diagnostics for the Windows `npx oxfmt` failure. Mirrors what
// run.test.ts + @changesets/format do, but prints the child's output.
import fs from "node:fs/promises";
import path from "node:path";
import { exec } from "tinyexec";

const repoNodeModules = path.resolve(import.meta.dirname, "..", "..", "node_modules");
const base = process.env.RUNNER_TEMP || (await import("node:os")).tmpdir();

async function makeFixture(name, { lockfile = true, symlink = true } = {}) {
  const dir = await fs.mkdtemp(path.join(base, `oxfmt-${name}-`));
  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ private: true, name: "root-pkg", workspaces: ["packages/*"] }),
  );
  if (lockfile) await fs.writeFile(path.join(dir, "package-lock.json"), "");
  await fs.mkdir(path.join(dir, "packages", "pkg-a"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "packages", "pkg-a", "package.json"),
    JSON.stringify({ name: "pkg-a", version: "1.0.0" }),
  );
  await fs.writeFile(
    path.join(dir, "packages", "pkg-a", "CHANGELOG.md"),
    "# pkg-a\n\n## 1.1.0\n\n### Minor Changes\n\n-   Awesome feature\n",
  );
  if (symlink) await fs.symlink(repoNodeModules, path.join(dir, "node_modules"));
  return dir;
}

async function run(label, cmd, args, cwd, env = {}) {
  console.log(`\n::group::${label}`);
  console.log(`$ ${cmd} ${args.join(" ")}  (cwd=${cwd})`);
  const r = await exec(cmd, args, {
    nodeOptions: { cwd, env: { ...process.env, ...env } },
    throwOnError: false,
  });
  console.log(`exitCode=${r.exitCode}`);
  console.log(`--- stdout ---\n${r.stdout}`);
  console.log(`--- stderr ---\n${r.stderr}`);
  console.log("::endgroup::");
  console.log(`RESULT ${label}: exit ${r.exitCode}`);
  return r;
}

const changelog = (dir) => path.join(dir, "packages", "pkg-a", "CHANGELOG.md");
const fmtArgs = (dir) => ["oxfmt", "--write", "--no-error-on-unmatched-pattern", changelog(dir)];

const env = ["MSYSTEM", "SHELL", "ComSpec", "npm_config_script_shell", "NPM_CONFIG_SCRIPT_SHELL", "TEMP"];
for (const k of env) console.log(`${k}=${process.env[k]}`);

await run("versions", "npm", ["--version"], process.cwd());
await run("npm config script-shell", "npm", ["config", "get", "script-shell"], process.cwd());

const main = await makeFixture("main");
await run("A: npx oxfmt (test-like fixture)", "npx", fmtArgs(main), main);
await run("A-silly: npx oxfmt loglevel=silly", "npx", ["--loglevel=silly", ...fmtArgs(main)], main);
await run("A-version: npx oxfmt --version", "npx", ["oxfmt", "--version"], main);

const noLock = await makeFixture("nolock", { lockfile: false });
await run("B: npx oxfmt without package-lock.json", "npx", fmtArgs(noLock), noLock);

await run("C: direct .bin/oxfmt.cmd", path.join(main, "node_modules", ".bin", "oxfmt.cmd"), fmtArgs(main).slice(1), main);
await run("D: npx oxfmt from repo root on fixture file", "npx", fmtArgs(main), path.resolve(import.meta.dirname, "..", ".."));
