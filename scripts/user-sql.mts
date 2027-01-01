// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
import { buildOntologySnapshot } from "@kotoba-lang/yataverse/src/ontology.mts";
import {
  executeSql,
  sqlJsonRows,
} from "@kotoba-lang/yataverse/src/ontology-sql.mts";
import { encodeArrowIpcStream } from "@kotoba-lang/yataverse/src/ontology-flight-sql.mts";

export function evaluate(rows, query: string, arrow: boolean) {
  const attributes = Object.fromEntries(
    [
      "recordId",
      "collection",
      "producer",
      "localId",
      "topic",
      "value",
      "payload",
      "scope",
      "kind",
    ].map((key) => [key, "string"]),
  );
  const snap = buildOntologySnapshot({
    id: "itonami-user-graph",
    objectTypes: [
      { id: "UserRecord", name: "UserRecord", attributes, key: ["recordId"] },
    ],
    connectors: [
      {
        id: "itonami.graph",
        name: "Itonami",
        objectType: "UserRecord",
        status: "implemented",
      },
    ],
    facts: rows.map((row) => ({
      ...row,
      id: row.recordId,
      connectorId: "itonami.graph",
    })),
  });
  const result = executeSql(snap, query, {
    basisCid: snap.basisCid,
    dialect: "palantir",
    describeResult: true,
    hardLimits: {
      maxQueryBytes: 4096,
      maxScanRows: 20000,
      maxOutputBytes: 4194304,
      timeoutMs: 2000,
      maxResultRows: 4096,
    },
  });
  if (arrow) return encodeArrowIpcStream(result);
  return {
    basisCid: result.basisCid,
    columns: result.columns,
    rows: sqlJsonRows(result.rows),
  };
}
