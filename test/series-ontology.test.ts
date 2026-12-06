import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { OntologyIrToFullMetadataConverter } from "@osdk/generator-converters.ontologyir";
import { createSeriesReader } from "@itonami/series-app/osdk";

const { ontology } = JSON.parse(await readFile(new URL("../.generated/ontology.json", import.meta.url), "utf8"));

test("maker emits fresh property labels and explicit object keys with no write actions", () => {
  assert.deepEqual(Object.keys(ontology.objectTypes).sort(), ["SeriesAppRecord", "SeriesConsoleView"]);
  for (const { objectType } of Object.values(ontology.objectTypes)) {
    assert.equal(objectType.primaryKeys.join(), "appId");
    const labels = Object.values(objectType.propertyTypes).map((property) => property.displayMetadata.displayName);
    assert.ok(labels.every(Boolean));
    assert.equal(new Set(labels).size, labels.length);
  }
  assert.deepEqual(ontology.actionTypes, {});
});

test("the typed client uses generated object names and reads only sample-mode consoles", async () => {
  const metadata = OntologyIrToFullMetadataConverter.getFullMetadataFromIr(ontology);
  const appId = "network.itonami.fixture";
  const app = { __apiName: "SeriesAppRecord", __primaryKey: appId, appId, title: "Fixture" };
  const console = { __apiName: "SeriesConsoleView", __primaryKey: appId, appId, dataMode: "sample", sampleJson: "{}" };
  const fetchFixture: typeof fetch = async (input, options) => {
    const { pathname } = new URL(String(input));
    const fullMetadata = /\/objectTypes\/(SeriesAppRecord|SeriesConsoleView)\/fullMetadata$/.exec(pathname);
    if (fullMetadata) {
      assert.equal(options?.method, "GET");
      return Response.json(metadata.objectTypes[fullMetadata[1]]);
    }
    assert.ok(pathname.endsWith("/objectSets/loadObjects"), pathname);
    assert.equal(options?.method, "POST");
    const query = JSON.parse(String(options?.body));
    assert.ok(JSON.stringify(query.objectSet).includes(appId));
    return Response.json({ data: [JSON.stringify(query.objectSet).includes("SeriesConsoleView") ? console : app] });
  };
  const reader = createSeriesReader("https://example.invalid", "ri.ontology.main.ontology.fixture", async () => "", {}, fetchFixture);
  assert.equal((await reader.getAppRecord(appId)).title, "Fixture");
  assert.equal((await reader.getConsoleSample(appId)).dataMode, "sample");
  console.dataMode = "live";
  await assert.rejects(reader.getConsoleSample(appId), /does not contain a console sample/);
});
