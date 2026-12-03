import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { generateClientSdkVersionTwoPointZero } from "@osdk/generator";
import { OntologyIrToFullMetadataConverter } from "@osdk/generator-converters.ontologyir";

const run = promisify(execFile);
const root = new URL("../", import.meta.url);
const output = resolve(process.argv[2] ?? ".generated");
const ontologyPath = resolve(output, "ontology.json");
const sdkPath = resolve(output, "sdk");
await mkdir(output, { recursive: true });
try {
  await run("maker", ["-i", fileURLToPath(new URL("ontology/series.ts", root)), "-o", ontologyPath]);
} catch (error) {
  if (error && typeof error === "object" && "stderr" in error) console.error(error.stderr);
  throw error;
}

type OntologyIr = Parameters<typeof OntologyIrToFullMetadataConverter.getFullMetadataFromIr>[0];
const { ontology } = JSON.parse(await readFile(ontologyPath, "utf8")) as { ontology: OntologyIr };
const metadata = OntologyIrToFullMetadataConverter.getFullMetadataFromIr(ontology);
await rm(sdkPath, { recursive: true, force: true });
await generateClientSdkVersionTwoPointZero(metadata, "itonami-series-app/1", {
  async mkdir(path, options) { await mkdir(path, options); },
  readdir,
  writeFile,
}, sdkPath, "module");
