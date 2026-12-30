// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
import { defineObject, defineCreateObjectAction } from "@osdk/maker";
import { graphContract as g } from "./user-graph-crt.mts";

export const record = defineObject({
  apiName: g.record,
  displayName: "User Record",
  pluralDisplayName: "User Records",
  primaryKeyPropertyApiName: "recordId",
  titlePropertyApiName: "topic",
  properties: {
    recordId: { type: "string" },
    collection: { type: "string" },
    producer: { type: "string" },
    localId: { type: "string" },
    scope: { type: "string" },
    kind: { type: "string" },
    topic: { type: "string" },
    value: { type: "string" },
    payload: { type: "string" },
  },
});
export const putRecord = defineCreateObjectAction({
  objectType: record,
  apiName: g.actions[0],
  displayName: "Put User Record",
  description:
    "Record a fact in an authorized collection of the unlocked user graph.",
});
// Omission from a new revision withdraws the old record. No tombstone carries a private payload.
export const revision = defineObject({
  apiName: "UserGraphRevision",
  displayName: "User Graph Revision",
  pluralDisplayName: "User Graph Revisions",
  primaryKeyPropertyApiName: "revisionId",
  titlePropertyApiName: "revisionId",
  properties: {
    revisionId: { type: "string" },
    parentPack: { type: "string" },
    recordCount: { type: "integer" },
  },
});
export const commit = defineCreateObjectAction({
  objectType: revision,
  apiName: g.actions[1],
  displayName: "Commit User Graph",
  description: "Bind a replacement set of active records to its parent.",
});
