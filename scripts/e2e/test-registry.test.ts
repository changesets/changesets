import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { createTestRegistry, fetchPackument } from "./test-registry.ts";

it("isolates packages and tarball requests between concurrent registries", async ({
  signal,
}) => {
  await using stack = new AsyncDisposableStack();
  const [seeded, empty] = await Promise.allSettled([
    createTestRegistry({
      packages: { "pkg-a": { tags: { latest: "1.0.0" }, versions: ["1.0.0"] } },
      signal,
    }).then((registry) => stack.use(registry)),
    createTestRegistry({ signal }).then((registry) => stack.use(registry)),
  ]);
  if (seeded.status === "rejected") throw seeded.reason;
  if (empty.status === "rejected") throw empty.reason;

  expect(seeded.value.url).not.toBe(empty.value.url);
  const missing = await fetch(new URL("pkg-a", empty.value.url), { signal });
  expect(missing.status).toBe(404);
  await missing.body?.cancel();

  const packument = (await fetchPackument(seeded.value, "pkg-a")) as {
    versions: Record<string, { dist: { integrity: string; tarball: string } }>;
  };
  const { integrity, tarball } = packument.versions["1.0.0"].dist;
  const tarballUrl = new URL(tarball);
  expect(tarballUrl.host).toBe(seeded.value.host);
  const response = await fetch(tarballUrl, { signal });
  expect(response.ok, `Could not fetch ${tarballUrl.href}`).toBe(true);
  const digest = createHash("sha512")
    .update(Buffer.from(await response.arrayBuffer()))
    .digest("base64");
  expect(`sha512-${digest}`).toBe(integrity);
});
