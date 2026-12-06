// Encrypted pins for the in-process Foundry host (Jun, 2026-12-06: the Foundry v2 API runs on the
// device; yataverse.com only stores ciphertext). AWAI-4003 holds: no plaintext leaves the device.
//
// The host's EncryptedSnapshot seals each row, but keeps object types, primary keys, the store id
// and nonces in clear. A Drive pack can be read by anyone who has its id, so the whole snapshot
// is sealed again here before upload:
//
//   snapshot --canonical JSON--> AES-256-GCM (pack key = HKDF of the store key, fresh nonce)
//     --> one DAG-CBOR block {v, profile, nonce, ciphertext}  (CIDv1 dag-cbor, the pack root)
//     --> CARv1 with that single root --> PUT https://yataverse.com/awai-drive/v1/packs/<sha256>
//
// Upload and download go through the canonical broker (service awai.fs, each-operation consent)
// with yataverse's own Drive pack client, vendored byte for byte in the package's vendor/yataverse/.
// Restoring verifies the pack digest, the block CID, the AEAD tag, the store binding and the
// rollback anchor before the host accepts anything.

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { InProcessFoundryError, type EncryptedSnapshot, type InProcessFoundryHost } from "./in-process-foundry.ts";

export const PACK_PROFILE = "itonami.osdk-pack.v1";
export const YATAVERSE_ORIGIN = "https://yataverse.com";
export const PACK_CAPABILITY = "yataverse.store";
export const PACK_SERVICE = "awai.fs";
const CODEC_DAG_CBOR = 0x71;

// The vendored files are plain JS in .mts; load them by computed path so the strict type check
// covers this module and not upstream code.
// vendor/yataverse/ sits at the package root; this file runs from src/osdk-host/ or dist/src/osdk-host/.
function vendorDir(): string {
  for (let dir = import.meta.dirname; ; dir = dirname(dir)) {
    const candidate = join(dir, "vendor", "yataverse");
    if (existsSync(join(candidate, "PROVENANCE.json"))) return candidate;
    if (dirname(dir) === dir) throw new Error("vendor/yataverse not found");
  }
}
const vendor = (name: string): Promise<any> => import(pathToFileURL(join(vendorDir(), `${name}.mts`)).href);
const [{ encodeDagCbor, decodeDagCbor }, { cidFor, verifyBlock }, { encodeCarV1, parseCar }, { createDrivePackClient }] =
  await Promise.all([vendor("dag-cbor"), vendor("cid"), vendor("car"), vendor("drive-packs")]);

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
    endpoint: { origin, routes: [{ method: operation === "upload" ? "PUT" : "GET", "path-prefix": "/awai-drive/v1/packs/", "query-params": [] }] },
    "data-categories": ["encrypted-ontology-snapshot", "opaque-pack-id"],
    consent: "each-operation",
  }));
}

export interface PinBinding { appScope: string; storeId: string; ontologyRid: string }

function packKey(storeKey: Uint8Array, binding: PinBinding): Buffer {
  if (storeKey.length !== 32) throw new InProcessFoundryError("KEY_INVALID", "Store key must be 32 bytes", 500);
  const info = `${PACK_PROFILE}|${binding.appScope}|${binding.storeId}|${binding.ontologyRid}`;
  return Buffer.from(hkdfSync("sha256", storeKey, new Uint8Array(0), info, 32));
}

const aadOf = (binding: PinBinding) => Buffer.from(`${PACK_PROFILE}|${binding.appScope}|${binding.storeId}|${binding.ontologyRid}`, "utf8");

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(",")}}`;
}

export interface SealedPack { car: Uint8Array; rootCid: string; packId: string }

/** Seal a host snapshot into a single-root CARv1. Nothing in the bytes is readable without the key. */
export function sealSnapshotPack(snapshot: EncryptedSnapshot, storeKey: Uint8Array): SealedPack {
  const binding = { appScope: snapshot.appScope, storeId: snapshot.storeId, ontologyRid: snapshot.ontologyRid };
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", packKey(storeKey, binding), nonce);
  cipher.setAAD(aadOf(binding));
  const body = Buffer.concat([cipher.update(canonicalJson(snapshot), "utf8"), cipher.final(), cipher.getAuthTag()]);
  const block: Uint8Array = encodeDagCbor({ v: 1, profile: PACK_PROFILE, nonce: new Uint8Array(nonce), ciphertext: new Uint8Array(body) });
  const rootCid: string = cidFor(block, CODEC_DAG_CBOR);
  const car: Uint8Array = encodeCarV1([rootCid], [{ cid: rootCid, bytes: block }]);
  return { car, rootCid, packId: createHash("sha256").update(car).digest("hex") };
}

/** Open a pack: verify the CAR, the root block's CID and the AEAD, then check the store binding. */
export function openSnapshotPack(car: Uint8Array, storeKey: Uint8Array, binding: PinBinding): EncryptedSnapshot {
  const fail = (code: string, message: string, status = 422): never => { throw new InProcessFoundryError(code, message, status); };
  let parsed: { roots: string[]; blocks: Array<{ cid: string; bytes: Uint8Array }> };
  try { parsed = parseCar(car, { maxBlocks: 1 }); } catch (e) { return fail("PACK_MALFORMED", String((e as Error).message)); }
  if (parsed.roots.length !== 1 || parsed.blocks.length !== 1 || parsed.blocks[0]!.cid !== parsed.roots[0]) {
    fail("PACK_MALFORMED", "A pack holds exactly one root block");
  }
  const { cid, bytes } = parsed.blocks[0]!;
  if (!verifyBlock(cid, bytes)) fail("CID_MISMATCH", `Pack root ${cid} does not hash to its CID`);
  const value = decodeDagCbor(bytes).value as Map<string, unknown>;
  const nonce = value.get("nonce"), ciphertext = value.get("ciphertext");
  if (value.get("v") !== 1n || value.get("profile") !== PACK_PROFILE || !(nonce instanceof Uint8Array) || nonce.length !== 12
      || !(ciphertext instanceof Uint8Array) || ciphertext.length < 17) {
    fail("PACK_MALFORMED", `Not an ${PACK_PROFILE} block`);
  }
  const sealed = Buffer.from(ciphertext as Uint8Array);
  let plaintext: string;
  try {
    const decipher = createDecipheriv("aes-256-gcm", packKey(storeKey, binding), nonce as Uint8Array);
    decipher.setAAD(aadOf(binding));
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    plaintext = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]).toString("utf8");
  } catch {
    return fail("AEAD_AUTH_FAILED", "Pack does not open with this key and store binding", 403);
  }
  const snapshot = JSON.parse(plaintext) as EncryptedSnapshot;
  if (snapshot.appScope !== binding.appScope || snapshot.storeId !== binding.storeId || snapshot.ontologyRid !== binding.ontologyRid) {
    fail("SCOPE_MISMATCH", "Pack belongs to another store", 403);
  }
  return snapshot;
}

export interface PinClientOptions {
  broker: Broker;
  origin?: string;
  /** Checks yataverse's signed storage receipt where its signing key is pinned. */
  verifyReceipt?: (receipt: unknown, expected: { id: string; size: number }) => Promise<void>;
}

const sha256Hex = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Pin and restore the host's state on yataverse.com as encrypted Drive packs. */
export function createSnapshotPinner(host: InProcessFoundryHost, storeKey: Uint8Array, options: PinClientOptions) {
  const client = createDrivePackClient({
    origin: options.origin ?? YATAVERSE_ORIGIN,
    capability: PACK_CAPABILITY,
    broker: options.broker,
    sha256: sha256Hex,
  });
  const binding = (): PinBinding => ({ appScope: host.appScope, storeId: host.storeId, ontologyRid: host.model.rid });
  return Object.freeze({
    /** Seal the current state, upload it, read it back, and return the pack id and root CID. */
    async pin(): Promise<{ packId: string; rootCid: string; commitSeq: number }> {
      const snapshot = host.exportEncryptedSnapshot();
      const sealed = sealSnapshotPack(snapshot, storeKey);
      const id: string = await client.publish(sealed.car, options.verifyReceipt);
      if (id !== sealed.packId) throw new InProcessFoundryError("RECEIPT_MISMATCH", "Pinned pack id differs from the sealed bytes", 502);
      return { packId: id, rootCid: sealed.rootCid, commitSeq: snapshot.commitSeq };
    },
    /** Download a pack, open it and load it into the host; an older commit than the anchor is refused. */
    async restore(packId: string, trustedAnchorSeq?: number): Promise<{ commitSeq: number }> {
      const car: Uint8Array = await client.download(packId);
      const snapshot = openSnapshotPack(car, storeKey, binding());
      host.restoreEncryptedSnapshot(snapshot, storeKey, trustedAnchorSeq);
      return { commitSeq: snapshot.commitSeq };
    },
  });
}
