import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { createClient } from "@osdk/client";
import {
  InProcessFoundryError,
  InProcessFoundryHost,
  PACK_CAPABILITY,
  PACK_SERVICE,
  VIRTUAL_ORIGIN,
  YATAVERSE_ORIGIN,
  assertNoPlaintextPiiEgress,
  createSnapshotPinner,
  loadOntologyModel,
  ontologyRidOf,
  packOperations,
  type Broker,
  type BrokerSelector,
} from "../src/osdk-host/index.ts";

const root = join(import.meta.dirname, "..");
const vendorDir = join(root, "vendor", "yataverse");
const { parseCar } = await import(pathToFileURL(join(vendorDir, "car.mts")).href);
const { verifyBlock } = await import(pathToFileURL(join(vendorDir, "cid.mts")).href);
const sha256Hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

// Fixture: app-itonami-kumade's compiled ontology (closed oneOf lists, long properties, a link).
const model = loadOntologyModel(join(import.meta.dirname, "fixtures", "osdk-host", "kumade.ontology.json"), { id: "itonami-kumade" });
const action = (apiName: string) => ({ type: "action", apiName }) as never;
const object = (apiName: string) => ({ type: "object", apiName }) as never;

function hostAndClient(keyBytes: Uint8Array, storeId: string, guard?: (p: unknown, path: string) => void) {
  const host = new InProcessFoundryHost({ model, keyBytes, storeId, guard });
  const client = createClient(VIRTUAL_ORIGIN, ontologyRidOf("itonami-kumade"), async () => "in-process", { logger: undefined } as never, host.fetchFn);
  return { host, client };
}

const run = {
  runId: "run-secret-7", seedUrl: "https://secret.example/", origin: "https://secret.example", status: "page-cap",
  maxDepth: 1, maxPages: 10, maxBytes: 2097152, bytesUsed: 4096, pageCount: 10, skippedCount: 0,
  startedAt: "2026-12-06T00:00:00.000Z", finishedAt: "2026-12-06T00:01:00.000Z",
};

test("the generic host serves any app's ontology through the official @osdk/client, with oneOf and long enforced", async () => {
  const { host, client } = hostAndClient(randomBytes(32), "kumade-store");
  assert.equal(host.model.rid, "ri.ontology.yataverse.ontology.itonami-kumade");
  const recordRun = (client as any)(action("record-crawl-run"));
  await recordRun.applyAction(run, { $returnEdits: true });
  const stored = await (client as any)(object("CrawlRun")).fetchOne("run-secret-7");
  assert.equal(stored.status, "page-cap");
  assert.equal(stored.maxBytes, 2097152);

  const invalid = await recordRun.applyAction({ ...run, runId: "run-2", status: "finished" }, { $validateOnly: true });
  assert.equal(invalid.result, "INVALID", "a value outside the closed oneOf list is refused");
  const longAsString = await recordRun.applyAction({ ...run, runId: "run-3", maxBytes: "2097152" }, { $validateOnly: true });
  assert.equal(longAsString.result, "VALID", "a long may arrive as a decimal string");
  assert.equal(host.getNetworkAttemptCount(), 0);
});

test("a guard refuses plaintext before anything is sealed", async () => {
  const { host, client } = hostAndClient(randomBytes(32), "kumade-store", assertNoPlaintextPiiEgress);
  await assert.rejects(
    (client as any)(action("record-crawl-run")).applyAction({ ...run, seedUrl: "mailto:someone@example.com" }, { $returnEdits: true }),
  );
  assert.equal(host.getCommitState().commitSeq, 0);
});

function fakeYataverse() {
  const packs = new Map<string, Uint8Array>();
  const wire: Uint8Array[] = [];
  const consents: string[] = [];
  const broker: Broker = {
    async invoke(selector: BrokerSelector, { input, init }) {
      assert.equal(selector.capability, PACK_CAPABILITY);
      assert.equal(selector.service, PACK_SERVICE);
      consents.push(selector.operation);
      const url = new URL(input);
      assert.equal(url.origin, YATAVERSE_ORIGIN);
      const id = /^\/awai-drive\/v1\/packs\/([a-f0-9]{64})$/.exec(url.pathname)?.[1];
      if (!id) return new Response("{}", { status: 404 });
      if (init.method === "PUT") {
        const body = init.body as Uint8Array;
        wire.push(body);
        if (sha256Hex(body) !== id) return new Response("{}", { status: 400 });
        for (const block of parseCar(body).blocks) if (!verifyBlock(block.cid, block.bytes)) return new Response("{}", { status: 400 });
        packs.set(id, body);
        return new Response(JSON.stringify({ sha256: id, bytes: body.length }), { status: 200 });
      }
      const bytes = packs.get(id);
      return bytes ? new Response(new Uint8Array(bytes) as BodyInit, { status: 200 }) : new Response("{}", { status: 404 });
    },
  };
  return { broker, wire, consents };
}

test("pin seals the whole store into one encrypted pack and restore refuses tampering and rollback", async () => {
  const keyBytes = randomBytes(32);
  const { host, client } = hostAndClient(keyBytes, "kumade-pin-store");
  await (client as any)(action("record-crawl-run")).applyAction(run, { $returnEdits: true });
  const y = fakeYataverse();
  const pinned = await createSnapshotPinner(host, keyBytes, { broker: y.broker }).pin();
  assert.deepEqual(y.consents, ["upload", "download"]);
  const sent = Buffer.concat(y.wire).toString("latin1");
  for (const secret of ["run-secret-7", "secret.example", "CrawlRun", "kumade-pin-store", "itonami-kumade"]) {
    assert.ok(!sent.includes(secret), `plaintext "${secret}" in the pack`);
  }

  const fresh = new InProcessFoundryHost({ model, keyBytes, storeId: "kumade-pin-store" });
  await createSnapshotPinner(fresh, keyBytes, { broker: y.broker }).restore(pinned.packId);
  assert.equal(fresh.readRow("CrawlRun", "run-secret-7")?.seedUrl, "https://secret.example/");

  const code = (c: string) => (e: unknown) => e instanceof InProcessFoundryError && e.code === c;
  await assert.rejects(createSnapshotPinner(new InProcessFoundryHost({ model, storeId: "kumade-pin-store" }), randomBytes(32), { broker: y.broker }).restore(pinned.packId), code("AEAD_AUTH_FAILED"));
  await assert.rejects(createSnapshotPinner(new InProcessFoundryHost({ model, keyBytes, storeId: "kumade-pin-store" }), keyBytes, { broker: y.broker }).restore(pinned.packId, pinned.commitSeq + 1), code("ROLLBACK_DETECTED"));
});

test("pin descriptor entries and the vendored yataverse files match their pins", async () => {
  assert.deepEqual(packOperations().map((o) => `${o.capability} ${o.service}/${o.operation} ${o.consent}`), [
    "yataverse.store awai.fs/upload each-operation",
    "yataverse.store awai.fs/download each-operation",
  ]);
  const provenance = JSON.parse(await readFile(join(vendorDir, "PROVENANCE.json"), "utf8"));
  for (const [path, digest] of Object.entries(provenance.files as Record<string, string>)) {
    assert.equal(sha256Hex(await readFile(join(vendorDir, path.replace(/^src\//, "")))), digest, path);
  }
});
