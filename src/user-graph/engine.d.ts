// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
import type { Json } from "../osdk-host/in-process-foundry.ts";
export function evaluate(
  rows: Json[],
  query: string,
  arrow: false,
): { basisCid: string; columns: string[]; rows: Json[] };
export function evaluate(rows: Json[], query: string, arrow: true): Uint8Array;
