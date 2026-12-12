import type { Json } from "../osdk-host/in-process-foundry.ts";
export function evaluate(
  rows: Json[],
  query: string,
  arrow: false,
): { basisCid: string; columns: string[]; rows: Json[] };
export function evaluate(rows: Json[], query: string, arrow: true): Uint8Array;
