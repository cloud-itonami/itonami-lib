// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
import { Buffer } from "buffer";
import { sha256, equalBytes } from "../src/osdk-host/bytes.ts";
// Only CIDv1 SHA-256 and integrity comparison are needed in the local snapshot builder.
export function createHash(algorithm: string) {
  if (algorithm !== "sha256") throw Error("unsupported digest");
  return {
    update: (data: Uint8Array | string) => ({
      digest: () => Buffer.from(sha256(data)),
    }),
  };
}
export const timingSafeEqual = equalBytes;
export const randomUUID = () => crypto.randomUUID();
export default { createHash, timingSafeEqual, randomUUID };
