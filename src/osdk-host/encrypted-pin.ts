// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
// Encrypted pins for the on-device Foundry host (decision 2026-12-06: the Foundry v2 API runs on
// the device; yataverse.com stores only ciphertext). AWAI-4003 holds: no plaintext leaves.
//
// The host's EncryptedSnapshot seals each row but keeps object types, primary keys, the store id
// and nonces in clear. A Drive pack can be read by anyone who has its id, so the whole snapshot
// is sealed again here before upload:
//
//   snapshot --canonical JSON--> AES-256-GCM (pack key = HKDF of the store key, fresh nonce)
//     --> one DAG-CBOR block {v, profile, nonce, ciphertext}  (CIDv1 dag-cbor, the pack root)
//     --> CARv1 with that single root --> PUT https://yataverse.com/awai-drive/v1/packs/<sha256>
//
// Upload and download go through the app's canonical broker (yataverse.store / awai.fs,
// each-operation consent) and follow yataverse's Drive pack client (src/drive-packs.mts):
// receipt {sha256, bytes} checked, then an independent GET whose digest must match. Isomorphic.

import { aesGcmOpen, aesGcmSeal, concat, fromUtf8, hkdfSha256, randomBytes, sha256Hex, utf8 } from "./bytes.ts";
import { InProcessFoundryError, type EncryptedSnapshot, type InProcessFoundryHost } from "./in-process-foundry.ts";
import { cidOf, decodeDagCbor, encodeCarV1Single, encodeDagCbor, parseCarV1Single } from "./ipld.ts";

export const PACK_PROFILE = "itonami.osdk-pack.v1";
export const YATAVERSE_ORIGIN = "https://yataverse.com";
export const PACK_CAPABILITY = "yataverse.store";
export const PACK_SERVICE = "awai.fs";
export const PACK_PATH = "/awai-drive/v1/packs/";
/** yataverse bounded-response.mts PACK_LIMIT and the Worker's DRIVE_MAX_PACK_BYTES default. */
export const PACK_LIMIT = 12 * 1024 * 1024;

export interface BrokerSelector { capability: string; service: string; operation: string }
export interface Broker {
  invoke(selector: BrokerSelector, request: { input: string; init: RequestInit }): Promise<Response>;
}

/** Descriptor operations an app declares for pinning (same shape as yataverse app/src/sync-contract.js). */
export function packOperations(origin = YATAVERSE_ORIGIN) {
  return (["upload", "download"] as const).map((operation) => ({
    capability: PACK_CAPABILITY,
    service: PACK_SERVICE,
    operation,
    endpoint: { origin, routes: [{ method: operation === "upload" ? "PUT" : "GET", "path-prefix": PACK_PATH, "query-params": [] }] },
    "data-categories": ["encrypted-ontology-snapshot", "opaque-pack-id"],
    consent: "each-operation",
  }));
}

export interface PinBinding { appScope: string; storeId: string; ontologyRid: string }

const bindingText = (b: PinBinding) => `${PACK_PROFILE}|${b.appScope}|${b.storeId}|${b.ontologyRid}`;

function packKey(storeKey: Uint8Array, binding: PinBinding): Promise<Uint8Array> {
  if (storeKey.length !== 32) throw new InProcessFoundryError("KEY_INVALID", "Store key must be 32 bytes", 500);
  return hkdfSha256(storeKey, bindingText(binding));
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(",")}}`;
}

export interface SealedPack { car: Uint8Array; rootCid: string; packId: string }

/** Seal a host snapshot into a single-root CARv1. Nothing in the bytes is readable without the key. */
export async function sealSnapshotPack(snapshot: EncryptedSnapshot, storeKey: Uint8Array): Promise<SealedPack> {
  const binding = { appScope: snapshot.appScope, storeId: snapshot.storeId, ontologyRid: snapshot.ontologyRid };
  const nonce = randomBytes(12);
  const ciphertext = await aesGcmSeal(await packKey(storeKey, binding), nonce, utf8(bindingText(binding)), utf8(canonicalJson(snapshot)));
  const block = encodeDagCbor({ v: 1, profile: PACK_PROFILE, nonce, ciphertext });
  const cid = cidOf(block);
  const car = encodeCarV1Single(cid, block);
  return { car, rootCid: cid.toString(), packId: sha256Hex(car) };
}

/** Open a pack: verify the CAR and its root block's CID, the AEAD, then the store binding. */
export async function openSnapshotPack(car: Uint8Array, storeKey: Uint8Array, binding: PinBinding): Promise<EncryptedSnapshot> {
  const fail = (code: string, message: string, status = 422): never => { throw new InProcessFoundryError(code, message, status); };
  let block: Uint8Array;
  try { ({ block } = parseCarV1Single(car)); } catch (e) { return fail("PACK_MALFORMED", (e as Error).message); }
  let value: Record<string, unknown>;
  try { value = decodeDagCbor(block) as Record<string, unknown>; } catch (e) { return fail("PACK_MALFORMED", (e as Error).message); }
  const { v, profile, nonce, ciphertext } = value;
  if (v !== 1 || profile !== PACK_PROFILE || !(nonce instanceof Uint8Array) || nonce.length !== 12
      || !(ciphertext instanceof Uint8Array) || ciphertext.length < 17 || Object.keys(value).length !== 4) {
    fail("PACK_MALFORMED", `Not an ${PACK_PROFILE} block`);
  }
  let plaintext: string;
  try {
    plaintext = fromUtf8(await aesGcmOpen(await packKey(storeKey, binding), nonce as Uint8Array, utf8(bindingText(binding)), ciphertext as Uint8Array));
  } catch {
    return fail("AEAD_AUTH_FAILED", "Pack does not open with this key and store binding", 403);
  }
  const snapshot = JSON.parse(plaintext) as EncryptedSnapshot;
  if (snapshot.appScope !== binding.appScope || snapshot.storeId !== binding.storeId || snapshot.ontologyRid !== binding.ontologyRid) {
    fail("SCOPE_MISMATCH", "Pack belongs to another store", 403);
  }
  return snapshot;
}

/** Stream the body, stop once it passes max, and give up after timeoutMs (as yataverse's readResponse). */
async function readBounded(response: Response, max: number, timeoutMs = 30_000): Promise<Uint8Array> {
  if (!response.body) throw new InProcessFoundryError("RESPONSE_MALFORMED", "Response has no body", 502);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    reader.cancel().catch(() => undefined);
  }, timeoutMs);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (timedOut) throw new InProcessFoundryError("RESPONSE_TIMEOUT", "Response took too long", 504);
      if (done) break;
      size += value.length;
      if (size > max) throw new InProcessFoundryError("RESPONSE_LIMIT", "Response exceeds its bound", 502);
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
  }
  return concat(chunks);
}

export interface PinClientOptions {
  broker: Broker;
  origin?: string;
  /** Checks yataverse's signed storage receipt where its signing key is pinned. */
  verifyReceipt?: (receipt: unknown, expected: { id: string; size: number }) => Promise<void>;
}

/** The Drive pack protocol as yataverse's createDrivePackClient speaks it. */
export function createPackClient({ broker, origin = YATAVERSE_ORIGIN, verifyReceipt }: PinClientOptions) {
  const parsed = new URL(origin);
  if (parsed.protocol !== "https:" || parsed.origin !== origin) throw new InProcessFoundryError("INVALID_ORIGIN", "Pack origin must be an https origin", 400);
  const request = async (operation: "upload" | "download", id: string, init: RequestInit) => {
    if (!/^[a-f0-9]{64}$/.test(id)) throw new InProcessFoundryError("INVALID_PACK_ID", "Pack id must be 64 hex", 400);
    const response = await broker.invoke({ capability: PACK_CAPABILITY, service: PACK_SERVICE, operation }, { input: origin + PACK_PATH + id, init });
    if (!response.ok) throw new InProcessFoundryError("PACK_UNAVAILABLE", `yataverse answered ${response.status}`, 502);
    return response;
  };
  const download = async (id: string): Promise<Uint8Array> => {
    const bytes = await readBounded(await request("download", id, { method: "GET" }), PACK_LIMIT);
    if (sha256Hex(bytes) !== id) throw new InProcessFoundryError("RECEIPT_MISMATCH", "Downloaded pack does not hash to its id", 502);
    return bytes;
  };
  return Object.freeze({
    download,
    async publish(bytes: Uint8Array): Promise<string> {
      if (bytes.length < 1 || bytes.length > PACK_LIMIT) throw new InProcessFoundryError("INVALID_PACK_SIZE", "Pack is empty or over 12 MiB", 413);
      const id = sha256Hex(bytes);
      const response = await request("upload", id, { method: "PUT", headers: { "Content-Type": "application/vnd.ipld.car" }, body: bytes as BodyInit });
      let receipt: { sha256?: string; bytes?: number };
      try {
        receipt = JSON.parse(fromUtf8(await readBounded(response, 2048)));
      } catch (err) {
        if (err instanceof InProcessFoundryError) throw err;
        throw new InProcessFoundryError("RECEIPT_MISMATCH", "Receipt is not JSON", 502);
      }
      if (receipt?.sha256 !== id || receipt.bytes !== bytes.length) throw new InProcessFoundryError("RECEIPT_MISMATCH", "Receipt does not match the pack", 502);
      if (verifyReceipt) await verifyReceipt(receipt, { id, size: bytes.length });
      if ((await download(id)).length !== bytes.length) throw new InProcessFoundryError("RECEIPT_MISMATCH", "Read-back differs", 502);
      return id;
    },
  });
}

/** Pin and restore the host's state on yataverse.com as encrypted Drive packs. */
export function createSnapshotPinner(host: InProcessFoundryHost, storeKey: Uint8Array, options: PinClientOptions) {
  const client = createPackClient(options);
  const binding = (): PinBinding => ({ appScope: host.appScope, storeId: host.storeId, ontologyRid: host.model.rid });
  return Object.freeze({
    /** Seal the current state, upload it, read it back, and return the pack id and root CID. */
    async pin(): Promise<{ packId: string; rootCid: string; commitSeq: number }> {
      const snapshot = host.exportEncryptedSnapshot();
      const sealed = await sealSnapshotPack(snapshot, storeKey);
      const id = await client.publish(sealed.car);
      if (id !== sealed.packId) throw new InProcessFoundryError("RECEIPT_MISMATCH", "Pinned pack id differs from the sealed bytes", 502);
      return { packId: id, rootCid: sealed.rootCid, commitSeq: snapshot.commitSeq };
    },
    /** Download a pack, open it and load it into the host; an older commit than the anchor is refused. */
    async restore(packId: string, trustedAnchorSeq?: number): Promise<{ commitSeq: number }> {
      const snapshot = await openSnapshotPack(await client.download(packId), storeKey, binding());
      await host.restoreEncryptedSnapshot(snapshot, storeKey, trustedAnchorSeq);
      return { commitSeq: snapshot.commitSeq };
    },
  });
}
