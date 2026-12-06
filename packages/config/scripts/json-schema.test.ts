import fs from "node:fs/promises";
import { expect, it } from "vitest";
import { generateJsonSchema } from "./generate-json-schema.ts";

it("can generate a json schema", async () => {
  await expect(generateJsonSchema(false)).resolves.not.toThrow();
});

it("generates a correct json schema", async () => {
  const schema = await generateJsonSchema(false);

  await expect(schema).toMatchFileSnapshot("../schema.json");
});

it("publishes the generated schema from the CLI package", async () => {
  const generatedSchema = await generateJsonSchema(false);
  const cliSchemaUrl = new URL("../../cli/schema.json", import.meta.url);
  const cliPackageUrl = new URL("../../cli/package.json", import.meta.url);

  await expect(fs.readFile(cliSchemaUrl, "utf8")).resolves.toBe(
    generatedSchema,
  );

  const cliPackage = JSON.parse(await fs.readFile(cliPackageUrl, "utf8"));
  expect(cliPackage.files).toContain("schema.json");
  expect(cliPackage.exports["./schema.json"]).toBe("./schema.json");
});
