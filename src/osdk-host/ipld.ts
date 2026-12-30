// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
// The IPLD subset an encrypted pack needs, isomorphic (Node and WebView): canonical DAG-CBOR for
// unsigned integers, text, bytes, arrays, text-keyed maps and CID links (tag 42); CIDv1 with
// sha2-256; and CARv1 with one root. test/osdk-host.test.ts checks every output byte for byte
// against yataverse's reference implementation in vendor/yataverse/.

import { concat, equalBytes, sha256, utf8, fromUtf8 } from "./bytes.ts";

export const CODEC_DAG_CBOR = 0x71;
const SHA2_256 = 0x12;

export class Cid {
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) { this.bytes = bytes; }
  toString(): string { return "b" + base32(this.bytes); }
}

export type Ipld = number | string | Uint8Array | Cid | Ipld[] | { [key: string]: Ipld };

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
function base32(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = "";
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text: string): Uint8Array {
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const ch of text) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error("invalid base32");
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Uint8Array.from(out);
}

/** CIDv1 / sha2-256 of a block under a codec (dag-cbor by default). */
export function cidOf(block: Uint8Array, codec = CODEC_DAG_CBOR): Cid {
  return new Cid(concat([Uint8Array.of(0x01, codec, SHA2_256, 0x20), sha256(block)]));
}

export function parseCidString(text: string): Cid {
  if (!/^b[a-z2-7]+$/.test(text)) throw new Error("not a base32 CIDv1");
  return new Cid(base32Decode(text.slice(1)));
}

/** True when the block's sha2-256 matches the CIDv1's multihash. */
export function verifyBlock(cid: Cid, block: Uint8Array): boolean {
  const b = cid.bytes;
  return b.length === 36 && b[0] === 0x01 && b[2] === SHA2_256 && b[3] === 0x20 && equalBytes(b.subarray(4), sha256(block));
}

// --- DAG-CBOR ---

function head(major: number, n: number): Uint8Array {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("dag-cbor: integer out of range");
  if (n < 24) return Uint8Array.of((major << 5) | n);
  if (n < 0x100) return Uint8Array.of((major << 5) | 24, n);
  if (n < 0x10000) return Uint8Array.of((major << 5) | 25, n >> 8, n & 0xff);
  if (n < 0x100000000) { const b = new Uint8Array(5); b[0] = (major << 5) | 26; new DataView(b.buffer).setUint32(1, n); return b; }
  const b = new Uint8Array(9); b[0] = (major << 5) | 27; new DataView(b.buffer).setBigUint64(1, BigInt(n)); return b;
}

const compareKeys = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return a.length - b.length;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
};

export function encodeDagCbor(value: Ipld): Uint8Array {
  const parts: Uint8Array[] = [];
  const item = (v: Ipld): void => {
    if (typeof v === "number") { parts.push(head(0, v)); return; }
    if (typeof v === "string") { const b = utf8(v); parts.push(head(3, b.length), b); return; }
    if (v instanceof Uint8Array) { parts.push(head(2, v.length), v); return; }
    if (v instanceof Cid) { const p = concat([Uint8Array.of(0), v.bytes]); parts.push(Uint8Array.of(0xd8, 0x2a), head(2, p.length), p); return; }
    if (Array.isArray(v)) { parts.push(head(4, v.length)); v.forEach(item); return; }
    const entries = Object.entries(v).map(([k, x]) => [utf8(k), k, x] as const).sort((a, b) => compareKeys(a[0], b[0]));
    parts.push(head(5, entries.length));
    for (const [kb, , x] of entries) { parts.push(head(3, kb.length), kb); item(x); }
  };
  item(value);
  return concat(parts);
}

/** Decode canonical DAG-CBOR in the subset above; anything else is refused. */
export function decodeDagCbor(bytes: Uint8Array): Ipld {
  let at = 0;
  const need = (n: number) => { if (at + n > bytes.length) throw new Error("dag-cbor: truncated"); };
  const arg = (info: number): number => {
    if (info < 24) return info;
    const size = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : 0;
    if (!size) throw new Error("dag-cbor: indefinite or reserved length");
    need(size);
    const view = new DataView(bytes.buffer, bytes.byteOffset + at, size);
    const n = size === 1 ? view.getUint8(0) : size === 2 ? view.getUint16(0) : size === 4 ? view.getUint32(0) : Number(view.getBigUint64(0));
    at += size;
    const min = size === 1 ? 24 : size === 2 ? 0x100 : size === 4 ? 0x10000 : 0x100000000;
    if (n < min || !Number.isSafeInteger(n)) throw new Error("dag-cbor: non-canonical integer");
    return n;
  };
  const item = (depth: number): Ipld => {
    if (depth > 64) throw new Error("dag-cbor: too deep");
    need(1);
    const first = bytes[at++]!;
    const major = first >> 5, info = first & 31;
    if (major === 0) return arg(info);
    if (major === 2 || major === 3) {
      const n = arg(info); need(n);
      const slice = bytes.slice(at, at + n); at += n;
      return major === 2 ? slice : fromUtf8(slice);
    }
    if (major === 4) { const n = arg(info); return Array.from({ length: n }, () => item(depth + 1)); }
    if (major === 5) {
      const n = arg(info);
      const out: { [key: string]: Ipld } = {};
      let prev: Uint8Array | null = null;
      for (let i = 0; i < n; i++) {
        need(1);
        if (bytes[at]! >> 5 !== 3) throw new Error("dag-cbor: map key is not text");
        const key = item(depth + 1) as string;
        const kb = utf8(key);
        if (prev && compareKeys(prev, kb) >= 0) throw new Error("dag-cbor: map keys not sorted or duplicated");
        prev = kb;
        out[key] = item(depth + 1);
      }
      return out;
    }
    if (major === 6 && info === 24) {
      need(1);
      if (bytes[at++] !== 42) throw new Error("dag-cbor: only tag 42");
      const p = item(depth + 1);
      if (!(p instanceof Uint8Array) || p[0] !== 0) throw new Error("dag-cbor: bad CID link");
      return new Cid(p.subarray(1));
    }
    throw new Error("dag-cbor: unsupported item");
  };
  const value = item(0);
  if (at !== bytes.length) throw new Error("dag-cbor: trailing bytes");
  return value;
}

// --- CARv1 ---

function varint(n: number): Uint8Array {
  const out: number[] = [];
  while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  out.push(n);
  return Uint8Array.from(out);
}

function readVarint(bytes: Uint8Array, at: number): [number, number] {
  let n = 0, shift = 1;
  for (let i = at; i < bytes.length && i < at + 8; i++) {
    n += (bytes[i]! & 0x7f) * shift;
    if (!(bytes[i]! & 0x80)) return [n, i + 1];
    shift *= 128;
  }
  throw new Error("car: bad varint");
}

/** A CARv1 holding exactly one block, which is also its only root. */
export function encodeCarV1Single(cid: Cid, block: Uint8Array): Uint8Array {
  const header = encodeDagCbor({ roots: [cid], version: 1 });
  return concat([varint(header.length), header, varint(cid.bytes.length + block.length), cid.bytes, block]);
}

/** Parse a single-block, single-root CARv1 and verify the block against its CID. */
export function parseCarV1Single(car: Uint8Array): { cid: Cid; block: Uint8Array } {
  let [hlen, at] = readVarint(car, 0);
  if (at + hlen > car.length) throw new Error("car: truncated header");
  const header = decodeDagCbor(car.subarray(at, at + hlen)) as { roots?: Ipld; version?: Ipld };
  at += hlen;
  if (header.version !== 1 || !Array.isArray(header.roots) || header.roots.length !== 1 || !(header.roots[0] instanceof Cid)) {
    throw new Error("car: expected a CARv1 with one root");
  }
  const root = header.roots[0];
  const [slen, start] = readVarint(car, at);
  if (start + slen !== car.length) throw new Error("car: expected exactly one block");
  const section = car.subarray(start, start + slen);
  if (!equalBytes(section.subarray(0, root.bytes.length), root.bytes)) throw new Error("car: block is not the root");
  const block = section.slice(root.bytes.length);
  if (!verifyBlock(root, block)) throw new Error("car: block does not hash to its CID");
  return { cid: root, block };
}
