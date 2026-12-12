import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { format } from "node:url";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { createClient } from "@osdk/client";
import { UserRecord } from "@itonami/series-app/user-graph/sdk";
import {
  openUserGraph,
  graphContract as g,
  VIRTUAL_ORIGIN,
  userGraphRid,
  type UserGraphStore,
} from "@itonami/series-app/user-graph";
const key = randomBytes(32);
const fact = {
  localId: "a",
  scope: "test",
  kind: "priority",
  topic: "休息",
  value: "仕事",
  payload: "private-record",
};
const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
function device() {
  let car: Uint8Array | null = null;
  const store: UserGraphStore = {
    read: async () => car?.slice() ?? null,
    commit: async (_, expected, bytes) => {
      if ((car ? hash(car) : null) !== expected) throw Error("STALE");
      car = bytes.slice();
    },
  };
  return {
    userKey: key,
    store,
    allowed: (a: string, c: string, op: string) =>
      a === "manimani" ||
      (a === "genjitsu" && c === g.collection && op === "read"),
    tamper() {
      car![car!.length - 1] ^= 1;
    },
  };
}
test("official SDK, local Palantir SQL and Arrow see only the granted projection", async () => {
  const d = device(),
    h = await openUserGraph(d),
    a = h.client("manimani", [g.collection, "work.item"]);
  const b = h.client("genjitsu", [g.collection]);
  const head = await a.replace(g.collection, [fact], null);
  await a.replace("work.item", [{ ...fact, topic: "hidden" }], head);
  assert.equal(a.rows().length, 2);
  const sdk = createClient(
    VIRTUAL_ORIGIN,
    userGraphRid,
    async () => "local",
    { logger: undefined } as never,
    b.fetchFn,
  );
  const page = await sdk(UserRecord).fetchPage();
  assert.deepEqual(
    page.data.map((r) => r.topic),
    ["休息"],
  );
  assert.equal(page.data[0].producer, "manimani");
  assert.equal(b.sql("SELECT count(*) AS n FROM UserRecord").rows[0].n, 1);
  assert.equal(a.sql("SELECT count(*) AS n FROM UserRecord").rows[0].n, 2);
  assert.deepEqual(
    b.sql("SELECT topic FROM UserRecord WHERE topic = 'hidden'").rows,
    [],
  );
  assert.throws(() => b.sql("DELETE FROM UserRecord"));
  const response = await b.fetchFn(VIRTUAL_ORIGIN + g.sql, {
    method: "POST",
    body: JSON.stringify({
      query: "SELECT topic FROM UserRecord",
      ontologyIdentifier: userGraphRid,
    }),
  });
  assert.equal(
    response.headers.get("content-type"),
    "application/vnd.apache.arrow.stream",
  );
  const arrow = Buffer.from(await response.arrayBuffer());
  assert.ok(
    arrow.includes(Buffer.from("休息")) &&
      !arrow.includes(Buffer.from("hidden")),
  );
  assert.throws(() => b.replace(g.collection, [], b.version()), /DENIED/);
  assert.throws(() => h.client("unknown", [g.collection]), /DENIED/);
  await assert.rejects(
    b.fetchFn("https://invalid.example/api/v2/ontologies/"),
    /ORIGIN/,
  );
  await assert.rejects(
    b.fetchFn(
      VIRTUAL_ORIGIN + "/api/v2/ontologies/test/actions/put-user-record/apply",
      { method: "POST" },
    ),
    /READ_ONLY/,
  );
  b.revoke();
  assert.throws(() => b.rows(), /REVOKED/);
  h.lock();
  assert.throws(() => a.sql("SELECT * FROM UserRecord"), /LOCKED/);
});
test("atomic replacements, grants at commit, competing devices, restore and removal", async () => {
  const d = device();
  let grant = true;
  const a = (await openUserGraph({ ...d, allowed: () => grant })).client(
    "manimani",
    [g.collection],
  );
  const b = (await openUserGraph(d)).client("manimani", [g.collection]);
  const pending = a.replace(g.collection, [fact], null);
  grant = false;
  await assert.rejects(pending, /DENIED/);
  grant = true;
  assert.equal(a.version(), null);
  const head = await a.replace(g.collection, [{ ...fact, value: "" }], null);
  await assert.rejects(a.replace(g.collection, [], null), /CONFLICT/);
  await assert.rejects(b.replace(g.collection, [], null), /STALE/);
  await assert.rejects(a.replace(g.collection, [fact, fact], head), /INVALID/);
  assert.equal(a.version(), head);
  const reloaded = await openUserGraph(d);
  assert.equal(reloaded.client("genjitsu", [g.collection]).rows()[0].value, "");
  await a.replace(g.collection, [], head);
  assert.deepEqual(
    (await openUserGraph(d)).client("genjitsu", [g.collection]).rows(),
    [],
  );
  await assert.rejects(openUserGraph({ ...d, userKey: randomBytes(32) }));
  d.tamper();
  await assert.rejects(openUserGraph(d));
});
test("two independent stores exchange only sealed packs via loopback PUT, proof GET and approved GET", async (t) => {
  const blobs = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    const id = req.url!.split("/").at(-1)!;
    if (req.method === "PUT") {
      const parts = [];
      for await (const b of req) parts.push(b);
      const buf = Buffer.concat(parts);
      blobs.set(id, buf);
      res.end(JSON.stringify({ sha256: hash(buf), bytes: buf.length }));
    } else res.end(blobs.get(id));
  });
  server.listen(0, "localhost");
  await once(server, "listening");
  t.after(() => server.close());
  const ops: string[] = [];
  let consent = false;
  const options = {
    broker: {
      async invoke(
        s: { operation: string },
        r: { input: string; init: RequestInit },
      ) {
        if (!consent) throw Error("DECLINED");
        assert.match(
          r.input,
          /^https:\/\/yataverse\.com\/awai-drive\/v1\/packs\/[0-9a-f]{64}$/,
        );
        ops.push(s.operation);
        const { address, port } = server.address() as AddressInfo;
        return fetch(
          format({
            protocol: "http",
            hostname: address,
            port,
            pathname: new URL(r.input).pathname,
          }),
          r.init,
        );
      },
    },
  };
  const one = await openUserGraph(device()),
    two = await openUserGraph(device());
  const writer = one.client("manimani", [g.collection]),
    reader = two.client("genjitsu", [g.collection]);
  const first = await writer.replace(g.collection, [fact], null);
  await assert.rejects(one.publish(options), /DECLINED/);
  assert.equal(ops.length, 0);
  consent = true;
  assert.equal(await one.publish(options), first);
  for (const term of [
    "休息",
    fact.payload,
    g.collection,
    "manimani",
    "UserRecord",
  ])
    assert.ok(!blobs.get(first)!.includes(Buffer.from(term)));
  await two.receive(first, options);
  assert.deepEqual(ops, ["upload", "download", "download"]);
  assert.deepEqual(reader.rows(), writer.rows());
  const other = await openUserGraph({ ...device(), userKey: randomBytes(32) });
  await assert.rejects(other.receive(first, options));
  assert.equal(other.version(), null);
  const next = await writer.replace(g.collection, [], first);
  await one.publish(options);
  await two.receive(next, options);
  assert.deepEqual(reader.rows(), []);
  await assert.rejects(two.receive(first, options), /CONFLICT/);
  blobs.get(next)![0] ^= 1;
  await assert.rejects(two.receive(next, options));
  assert.equal(two.version(), next);
});

test("portable CAR requires an independently selected digest and passes domain checks before adoption", async () => {
  const source = await openUserGraph(device());
  const writer = source.client("manimani", [g.collection]);
  const id = await writer.replace(g.collection, [fact], null);
  const pack = source.exportPack();
  const dest = device(),
    reader = await openUserGraph({
      ...dest,
      validateRow(row) {
        if (row.payload !== fact.payload) throw Error("schema");
      },
    });
  await assert.rejects(reader.importPack("0".repeat(64), pack.bytes), /DIGEST/);
  await reader.importPack(id, pack.bytes);
  pack.bytes[0] ^= 1;
  assert.equal(hash(source.exportPack().bytes), id);
  const next = await writer.replace(
    g.collection,
    [{ ...fact, payload: "malformed" }],
    id,
  );
  await assert.rejects(
    reader.importPack(next, source.exportPack().bytes),
    /schema/,
  );
  assert.equal((await openUserGraph(dest)).version(), id);
  assert.equal(reader.client("genjitsu", [g.collection]).rows().length, 1);
  assert.equal("exportPack" in writer, false);
  reader.lock();
  assert.throws(() => reader.exportPack(), /LOCKED/);
});
