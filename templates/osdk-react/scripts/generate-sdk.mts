import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { generateClientSdkVersionTwoPointZero } from "@osdk/generator";
import { OntologyIrToFullMetadataConverter } from "@osdk/generator-converters.ontologyir";

type OntologyIr = Parameters<typeof OntologyIrToFullMetadataConverter.getFullMetadataFromIr>[0];

const root = fileURLToPath(new URL("..", import.meta.url));
const ontologyJsonPath = join(root, "ontology", "ontology.json");
const { ontology } = JSON.parse(await readFile(ontologyJsonPath, "utf8")) as { ontology: OntologyIr };
const metadata = OntologyIrToFullMetadataConverter.getFullMetadataFromIr(ontology);

const sdkDir = join(root, "ontology", "sdk");
const staged = await mkdtemp(join(root, ".sdk-new-"));
try {
  await generateClientSdkVersionTwoPointZero(
    metadata,
    "@itonami/osdk-react-template-sdk/1",
    {
      async mkdir(path, options) {
        await mkdir(path, options);
      },
      writeFile,
      readdir,
    },
    staged,
    "module",
  );
  await promisify(execFile)(process.execPath, [
    join(root, "node_modules/typescript/bin/tsc"),
    "--module",
    "NodeNext",
    "--target",
    "ES2022",
    "--strict",
    "--skipLibCheck",
    "--declaration",
    "--outDir",
    join(staged, "dist"),
    join(staged, "index.ts"),
  ]);

  let previous: string | undefined;
  const current = await lstat(sdkDir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (current) {
    previous = join(await mkdtemp(join(root, ".sdk-previous-")), "sdk");
    await rename(sdkDir, previous);
  }
  try {
    await rename(staged, sdkDir);
    if (previous) {
      await rm(dirname(previous), { recursive: true, force: true });
    }
  } catch (error) {
    if (previous) await rename(previous, sdkDir);
    throw error;
  }
} finally {
  await rm(staged, { recursive: true, force: true });
}
