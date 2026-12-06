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
  createPackClient,
  createSnapshotPinner,
  encodeDagCbor,
  loadOntologyModel,
  parseCarV1Single,
  sealSnapshotPack,
  ontologyRidOf,
  packOperations,
  type Broker,
  type BrokerSelector,
} from "../src/osdk-host/index.ts";

const root = join(import.meta.dirname, "..");
const vendorDir = join(root, "vendor", "yataverse");
const { parseCar, encodeCarV1 } = await import(pathToFileURL(join(vendorDir, "car.mts")).href);
const { verifyBlock, cidFor } = await import(pathToFileURL(join(vendorDir, "cid.mts")).href);
const yDagCbor = await import(pathToFileURL(join(vendorDir, "dag-cbor.mts")).href);
const { createDrivePackClient } = await import(pathToFileURL(join(vendorDir, "drive-packs.mts")).href);
const sha256Hex = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

// Fixture: app-itonami-kumade's compiled ontology (closed oneOf lists, long properties, a link).
const model = await loadOntologyModel(join(import.meta.dirname, "fixtures", "osdk-host", "kumade.ontology.json"), { id: "itonami-kumade" });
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

test("isomorphic codecs agree byte for byte with yataverse's reference implementation", async () => {
  const { sha256Hex: ours } = await import("../src/osdk-host/bytes.ts");
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 100_000]) {
    const input = randomBytes(n);
    assert.equal(ours(input), sha256Hex(input), `sha256 of ${n} bytes`);
  }
  const host = new InProcessFoundryHost({ model, keyBytes: randomBytes(32), storeId: "s" });
  const sealed = await sealSnapshotPack(host.exportEncryptedSnapshot(), randomBytes(32));
  // Our CAR parses with yataverse's parser, and its root/block re-encode to the same bytes there.
  const theirs = parseCar(sealed.car);
  assert.deepEqual(theirs.roots, [sealed.rootCid]);
  assert.equal(cidFor(theirs.blocks[0].bytes, 0x71), sealed.rootCid);
  const decoded = yDagCbor.decodeDagCbor(theirs.blocks[0].bytes).value as Map<string, unknown>;
  const reencoded = yDagCbor.encodeDagCbor({ v: 1, profile: decoded.get("profile"), nonce: decoded.get("nonce"), ciphertext: decoded.get("ciphertext") });
  assert.deepEqual(reencoded, theirs.blocks[0].bytes, "same canonical DAG-CBOR");
  assert.deepEqual(new Uint8Array(encodeCarV1([sealed.rootCid], [{ cid: sealed.rootCid, bytes: theirs.blocks[0].bytes }])), sealed.car, "same CARv1 bytes");
  // And a CAR written by yataverse parses with ours.
  const block = new Uint8Array(encodeDagCbor({ a: 1, b: "x" }));
  const cid = cidFor(block, 0x71);
  assert.equal(parseCarV1Single(new Uint8Array(encodeCarV1([cid], [{ cid, bytes: block }]))).cid.toString(), cid);
});

test("the pack client makes the same broker calls as yataverse's createDrivePackClient", async () => {
  const calls = (log: string[]) => {
    const y = fakeYataverse();
    return { broker: { invoke: async (sel: BrokerSelector, req: { input: string; init: RequestInit }) => {
      log.push(`${sel.service}/${sel.operation} ${req.init.method} ${req.input} ${new Headers(req.init.headers).get("content-type") ?? ""}`);
      return y.broker.invoke({ ...sel, capability: PACK_CAPABILITY }, req);
    } } };
  };
  const host = new InProcessFoundryHost({ model, keyBytes: randomBytes(32), storeId: "s" });
  const { car } = await sealSnapshotPack(host.exportEncryptedSnapshot(), randomBytes(32));
  const ourLog: string[] = [], theirLog: string[] = [];
  const ourId = await createPackClient({ broker: calls(ourLog).broker }).publish(car);
  const theirId = await createDrivePackClient({ origin: YATAVERSE_ORIGIN, capability: PACK_CAPABILITY, broker: calls(theirLog).broker, sha256: async (b: Uint8Array) => sha256Hex(b) }).publish(car);
  assert.equal(ourId, theirId);
  assert.deepEqual(ourLog, theirLog);
});

test("rows sealed by the earlier Node-crypto hosts (kaikei, kokyaku) restore unchanged", async () => {
  const { createCipheriv } = await import("node:crypto");
  const keyBytes = randomBytes(32);
  const host = new InProcessFoundryHost({ model, keyBytes, storeId: "legacy" });
  const { client } = { client: createClient(VIRTUAL_ORIGIN, ontologyRidOf("itonami-kumade"), async () => "t", { logger: undefined } as never, host.fetchFn) };
  await (client as any)(action("record-crawl-run")).applyAction(run, { $returnEdits: true });
  const snap = host.exportEncryptedSnapshot();
  // Re-seal the row exactly as the Node hosts did (createCipheriv, tag stored apart) and restore it.
  const [slot, entry] = Object.entries(snap.entries)[0]!;
  const row = host.readRow("CrawlRun", "run-secret-7")!;
  const canonical = (v: any): string => v === null || typeof v !== "object" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  const aad = Buffer.from(canonical({ appScope: snap.appScope, storeId: snap.storeId, ontologyRid: snap.ontologyRid, definitionDigest: snap.definitionDigest, recordKind: "CrawlRun", logicalId: "run-secret-7" }), "utf8");
  const nonce = Buffer.from(entry.envelope.nonceHex, "hex");
  const cipher = createCipheriv("aes-256-gcm", keyBytes, nonce);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(Buffer.from(canonical(row), "utf8")), cipher.final()]);
  assert.equal(ct.toString("hex"), entry.envelope.ciphertextHex, "same ciphertext layout");
  assert.equal(cipher.getAuthTag().toString("hex"), entry.envelope.tagHex, "same tag layout");
  const fresh = new InProcessFoundryHost({ model, keyBytes, storeId: "legacy" });
  await fresh.restoreEncryptedSnapshot({ ...snap, entries: { [slot]: entry } }, keyBytes);
  assert.equal(fresh.readRow("CrawlRun", "run-secret-7")?.status, "page-cap");
});

test("the host and pin layer use no Node built-ins, so they run in a WebView", async () => {
  for (const file of ["bytes.ts", "ipld.ts", "in-process-foundry.ts", "encrypted-pin.ts", "index.ts"]) {
    const text = await readFile(join(root, "src", "osdk-host", file), "utf8");
    const code = text.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    assert.ok(!/\bBuffer\b/.test(code), `${file} uses Buffer`);
    const nodeImports = [...code.matchAll(/from "node:[^"]+"|import\("node:[^"]+"\)/g)].map((m) => m[0]);
    assert.deepEqual(nodeImports, file === "in-process-foundry.ts" ? ['import("node:fs/promises")'] : [], `${file} imports Node built-ins`);
  }
});

test("addOrModify actions create then modify, and list parameters are typed (cloud-itonami-app)", async () => {
  // Fixture: app-itonami-cloud-itonami-app's compiled ontology (addOrModifyObjectRuleV2, stringList).
  const appModel = await loadOntologyModel(
    join(import.meta.dirname, "fixtures", "osdk-host", "cloud-itonami-app.ontology.json"),
    { id: "itonami-cloud-itonami-app" },
  );
  const host = new InProcessFoundryHost({ model: appModel, keyBytes: randomBytes(32), storeId: "app-test" });
  const client = createClient(VIRTUAL_ORIGIN, ontologyRidOf("itonami-cloud-itonami-app"), async () => "t", { logger: undefined } as never, host.fetchFn);
  const putPolicy = (client as any)(action("put-approval-policy"));
  const policy = {
    objectToCreateOrModifyParameter: "policy-1", approvalPolicyId: "policy-1",
    organization: "org-a", capability: "deploy", eligibleRoles: ["owner", "reviewer"], minimum: 2,
  };

  await putPolicy.applyAction(policy, { $returnEdits: true });
  const created = await (client as any)(object("ApprovalPolicy")).fetchOne("policy-1");
  assert.deepEqual([...created.eligibleRoles], ["owner", "reviewer"]);
  assert.equal(created.minimum, 2);

  await putPolicy.applyAction({ ...policy, eligibleRoles: ["owner"], minimum: 1 }, { $returnEdits: true });
  const modified = await (client as any)(object("ApprovalPolicy")).fetchOne("policy-1");
  assert.deepEqual([...modified.eligibleRoles], ["owner"]);
  assert.equal(modified.capability, "deploy");

  const notAList = await putPolicy.applyAction({ ...policy, eligibleRoles: "owner" }, { $validateOnly: true });
  assert.equal(notAList.result, "INVALID");
  assert.equal(notAList.parameters.eligibleRoles.result, "INVALID");
  const mismatch = await putPolicy.applyAction({ ...policy, objectToCreateOrModifyParameter: "policy-2" }, { $validateOnly: true });
  assert.equal(mismatch.result, "INVALID");

  const withOwner = await (client as any)(object("ApprovalPolicy")).where({ eligibleRoles: { $contains: "owner" } }).fetchPage();
  assert.equal(withOwner.data.length, 1);

  // modifyObject still needs an existing object.
  const missing = await (client as any)(action("complete-work-item")).applyAction(
    { objectToModifyParameter: "no-such-item", status: "done" }, { $validateOnly: true });
  assert.equal(missing.result, "INVALID");
  const meta = await host.fetchFn(`${VIRTUAL_ORIGIN}/api/v2/ontologies/${ontologyRidOf("itonami-cloud-itonami-app")}/actionTypes/put-approval-policy`);
  assert.deepEqual((await meta.json()).operations.map((o: any) => o.type), ["createObject", "modifyObject"]);
});
