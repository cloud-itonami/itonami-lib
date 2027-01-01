// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
// Host-only root. Pass scoped clients, never this object or the user's key, to application code.
import { graphContract as g } from "../../ontology/user-graph-crt.mts";
import { USER_GRAPH_IR } from "../../.generated/user-graph-sdk/ontology-ir.ts";
import {
  hkdfSha256,
  hex,
  randomBytes,
  sha256Hex,
  utf8,
} from "../osdk-host/bytes.ts";
import {
  InProcessFoundryHost,
  parseOntologyIr,
  VIRTUAL_ORIGIN,
  type Json,
  type EncryptedSnapshot,
} from "../osdk-host/in-process-foundry.ts";
import {
  sealSnapshotPack,
  openSnapshotPack,
  PACK_LIMIT,
  createPackClient,
  type PinClientOptions,
} from "../osdk-host/encrypted-pin.ts";
import { evaluate } from "./engine.js";
export {
  graphContract,
  currentReality,
} from "../../ontology/user-graph-crt.mts";
export { packOperations } from "../osdk-host/encrypted-pin.ts";
export { VIRTUAL_ORIGIN };
export type RecordInput = {
  localId: string;
  scope: string;
  kind: string;
  topic: string;
  value: string;
  payload: string;
};
export type UserRow = RecordInput & {
  collection: string;
  recordId: string;
  producer: string;
};
export type Permission = "read" | "write";
export type UserGraphStore = {
  read: (slot: string) => Promise<Uint8Array | null>;
  // Compare and persist atomically in the trusted store. Throw if expected differs.
  commit: (
    slot: string,
    expected: string | null,
    car: Uint8Array,
  ) => Promise<void>;
};
export type UserGraphOptions = {
  userKey: Uint8Array;
  store: UserGraphStore;
  // Domain schema validation after authentication, before adopting a local or incoming revision.
  validateRow?: (row: Readonly<UserRow>) => void;
  // Caller is the trusted host, not the guest. Deny unknown app identities and collections.
  allowed: (app: string, collection: string, operation: Permission) => boolean;
};
const parsed = parseOntologyIr(USER_GRAPH_IR, { id: g.ontology });
export const userGraphRid = parsed.rid;
const root = VIRTUAL_ORIGIN + "/api/v2/ontologies/" + userGraphRid;
const isId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z0-9][a-z0-9.:-]{0,95}$/.test(v);
const digest = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const pk = (collection: string, localId: string) =>
  sha256Hex(JSON.stringify([collection, localId]));
function requireOk(ok: unknown, code = "GRAPH_INVALID"): asserts ok {
  if (!ok) throw Error(code);
}
const fields = [
  "localId",
  "scope",
  "kind",
  "topic",
  "value",
  "payload",
] as const;
const check = (row: RecordInput) => {
  for (const k of fields)
    requireOk(
      typeof row[k] === "string" &&
        row[k].length <= (k === "payload" ? 65536 : 1024),
    );
  requireOk(row.localId && row.kind && row.scope);
};
async function apply(
  host: InProcessFoundryHost,
  action: string,
  parameters: Json,
) {
  for (const mode of g.modes) {
    const r = await host.fetchFn(root + "/actions/" + action + "/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        parameters,
        options: { mode, returnEdits: "ALL" },
      }),
    });
    requireOk(
      r.ok && (await r.json()).validation?.result === "VALID",
      "GRAPH_ACTION_REFUSED",
    );
  }
}
type Version = EncryptedSnapshot & {
  schema: typeof g.schema;
  epoch: string;
  parents: string[];
};
export async function openUserGraph({
  userKey,
  store,
  allowed,
  validateRow,
}: UserGraphOptions) {
  requireOk(
    userKey instanceof Uint8Array && userKey.length === 32,
    "GRAPH_KEY",
  );
  const key = await hkdfSha256(userKey, g.schema + "/pack");
  const slot = g.schema + "." + hex(await hkdfSha256(key, g.schema + "/slot"));
  const binding = {
    appScope: g.scope,
    storeId: slot,
    ontologyRid: userGraphRid,
  };
  let alive = true,
    car: Uint8Array | null = null,
    head: string | null = null,
    parents: string[] = [],
    rows: UserRow[] = [];
  let queue = Promise.resolve();
  function live() {
    requireOk(alive, "GRAPH_LOCKED");
  }
  function authorize(app: string, collection: string, op: Permission) {
    live();
    requireOk(
      isId(app) && isId(collection) && allowed(app, collection, op) === true,
      "GRAPH_DENIED",
    );
  }
  function exclusive<T>(fn: () => Promise<T>) {
    const run = queue.then(fn);
    queue = run.then(
      () => {},
      () => {},
    );
    return run;
  }
  const hostFor = (keyBytes: Uint8Array) =>
    new InProcessFoundryHost({ model: parsed, ...binding, keyBytes });
  async function load(bytes: Uint8Array, expectedId: string, initial: boolean) {
    live();
    requireOk(
      bytes.length <= PACK_LIMIT &&
        digest(expectedId) &&
        sha256Hex(bytes) === expectedId,
      "GRAPH_DIGEST",
    );
    if (head === expectedId) return;
    const snap = (await openSnapshotPack(bytes, key, binding)) as Version;
    requireOk(
      snap.schema === g.schema &&
        digest(snap.epoch) &&
        Array.isArray(snap.parents) &&
        snap.parents.length <= 512 &&
        snap.parents.every(digest),
    );
    requireOk(!head || snap.parents.includes(head), "GRAPH_BRANCH_CONFLICT");
    const rowKey = await hkdfSha256(key, "revision/" + snap.epoch);
    const h = hostFor(rowKey);
    await h.restoreEncryptedSnapshot(snap, rowKey);
    const next = h.readAllRows(g.record) as UserRow[];
    const commits = h.readAllRows("UserGraphRevision");
    requireOk(
      commits.length === 1 &&
        commits[0].revisionId === snap.epoch &&
        commits[0].parentPack === (snap.parents[0] ?? "genesis") &&
        commits[0].recordCount === next.length &&
        next.length <= 4096,
    );
    for (const f of next) {
      check(f);
      validateRow?.(Object.freeze({ ...f }));
      requireOk(
        isId(f.collection) &&
          isId(f.producer) &&
          pk(f.collection, f.localId) === f.recordId,
      );
    }
    live();
    if (!initial) await store.commit(slot, head, bytes.slice());
    live();
    car = bytes.slice();
    head = expectedId;
    parents = snap.parents;
    rows = next;
  }
  const saved = await store.read(slot);
  if (saved !== null) await load(saved, sha256Hex(saved), true);

  async function replace(
    app: string,
    collection: string,
    items: RecordInput[],
    allowedNow: () => void,
  ) {
    allowedNow();
    const next = rows.filter((r) => r.collection !== collection);
    const before = new Map(
      rows
        .filter((r) => r.collection === collection)
        .map((r) => [r.localId, r]),
    );
    const ids = new Set<string>();
    requireOk(next.length + items.length <= 4096, "GRAPH_LIMIT");
    for (const item of items) {
      check(item);
      requireOk(!ids.has(item.localId));
      ids.add(item.localId);
      const prior = before.get(item.localId);
      const row = Object.fromEntries(
        fields.map((f) => [f, item[f]]),
      ) as RecordInput;
      next.push({
        ...row,
        recordId: pk(collection, item.localId),
        collection,
        producer:
          prior && fields.every((k) => prior[k] === row[k])
            ? prior.producer
            : app,
      });
    }
    if (validateRow)
      for (const row of next) validateRow(Object.freeze({ ...row }));
    // Every revision gets a distinct row key, including concurrent writers with the same parent.
    const epoch = hex(randomBytes(32)),
      h = hostFor(await hkdfSha256(key, "revision/" + epoch));
    for (const row of next) await apply(h, g.actions[0], row);
    await apply(h, g.actions[1], {
      revisionId: epoch,
      parentPack: head ?? "genesis",
      recordCount: next.length,
    });
    requireOk(h.getCommitState().entryCount === next.length + 1);
    const lineage = head ? [head, ...parents].slice(0, 512) : [];
    const snapshot: Version = {
      ...h.exportEncryptedSnapshot(),
      schema: g.schema,
      epoch,
      parents: lineage,
    };
    const sealed = await sealSnapshotPack(snapshot, key);
    requireOk(sealed.car.length <= PACK_LIMIT, "GRAPH_LIMIT");
    allowedNow();
    await store.commit(slot, head, sealed.car.slice());
    live();
    rows = next;
    parents = lineage;
    car = sealed.car;
    head = sealed.packId;
    return head;
  }
  function client(app: string, collections: readonly string[]) {
    const selected = new Set(collections);
    requireOk(selected.size > 0 && selected.size <= 128);
    let revoked = false;
    function read() {
      requireOk(!revoked, "GRAPH_REVOKED");
      for (const c of selected) authorize(app, c, "read");
    }
    read();
    function visible() {
      read();
      return rows
        .filter((r) => selected.has(r.collection))
        .map((r) => ({ ...r }));
    }
    function write(c: string) {
      read();
      requireOk(selected.has(c), "GRAPH_DENIED");
      authorize(app, c, "write");
    }
    const fetchFn: typeof fetch = async (input, init) => {
      const r = new Request(input, init),
        url = new URL(r.url);
      requireOk(url.origin === VIRTUAL_ORIGIN && !url.hash, "GRAPH_ORIGIN");
      const subset = visible();
      if (r.method === "POST" && url.pathname + url.search === g.sql) {
        const text = await r.text();
        read();
        requireOk(utf8(text).length <= 65536);
        const body = JSON.parse(text);
        requireOk(
          body &&
            typeof body.query === "string" &&
            Object.keys(body).every((k) =>
              ["query", "ontologyIdentifier"].includes(k),
            ) &&
            (body.ontologyIdentifier === undefined ||
              body.ontologyIdentifier === userGraphRid ||
              body.ontologyIdentifier === g.ontology),
          "GRAPH_SQL_OPTIONS",
        );
        const data = evaluate(subset, body.query, true);
        return new Response(data as BodyInit, {
          headers: {
            "content-type": "application/vnd.apache.arrow.stream",
            "cache-control": "no-store",
          },
        });
      }
      // Forward only to an ephemeral, pre-filtered Foundry projection. Never expose the backing host.
      requireOk(
        url.pathname.startsWith("/api/v2/ontologies/") &&
          (r.method === "GET" ||
            (r.method === "POST" &&
              /\/(?:search|loadObjects|loadObjectsMultipleObjectTypes|loadObjectsOrInterfaces|aggregate)$/.test(
                url.pathname,
              ))),
        "GRAPH_READ_ONLY",
      );
      const h = hostFor(randomBytes(32));
      for (const row of subset) await apply(h, g.actions[0], row);
      const result = await h.fetchFn(url.href, {
        method: r.method,
        headers: r.headers,
        body: r.method === "POST" ? await r.text() : undefined,
      });
      read();
      return result;
    };
    return Object.freeze({
      fetchFn,
      rows: visible,
      sql(query: string) {
        return evaluate(visible(), query, false);
      },
      replace(
        collection: string,
        input: RecordInput[],
        expectedHead: string | null,
      ) {
        write(collection);
        const copy = structuredClone(input);
        return exclusive(async () => {
          requireOk(expectedHead === head, "GRAPH_BRANCH_CONFLICT");
          return replace(app, collection, copy, () => write(collection));
        });
      },
      version() {
        read();
        return head;
      },
      revoke() {
        revoked = true;
      },
    });
  }
  // Only the host can transfer a whole encrypted graph. The broker approves each PUT/GET separately.
  return Object.freeze({
    client,
    version() {
      live();
      return head;
    },
    // Explicit host file operations use the same envelope, identity, CAS and ancestry as the broker.
    exportPack() {
      live();
      requireOk(car && head, "GRAPH_EMPTY");
      return { id: head, bytes: car.slice() };
    },
    async importPack(id: string, bytes: Uint8Array) {
      live();
      requireOk(
        digest(id) && bytes instanceof Uint8Array && bytes.length <= PACK_LIMIT,
      );
      const input = bytes.slice();
      return exclusive(() => load(input, id, false));
    },
    async publish(options: PinClientOptions) {
      live();
      requireOk(car && head, "GRAPH_EMPTY");
      const id = head;
      const published = await createPackClient(options).publish(car.slice());
      live();
      requireOk(published === id && head === id, "GRAPH_BRANCH_CONFLICT");
      return published;
    },
    async receive(id: string, options: PinClientOptions) {
      live();
      requireOk(digest(id));
      const bytes = await createPackClient(options).download(id);
      return exclusive(() => load(bytes, id, false));
    },
    lock() {
      alive = false;
      key.fill(0);
      rows = [];
      car = null;
      parents = [];
      head = null;
    },
  });
}
export type UserGraph = Awaited<ReturnType<typeof openUserGraph>>;
