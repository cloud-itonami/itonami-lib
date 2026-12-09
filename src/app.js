// Read-only viewer shell. The page talks to nothing: every value on screen
// comes from ./data.js, written at build time from the repository's own
// files. When the descriptor is broken the app shows only an error.
import data from "./data.js";
import { applyOfflineClientPolicy, clientRuntimeProblems } from "./vendor/kotoba-client-runtime.js";
import { mountSeriesViewer } from "./view.js";

// The static headers stay authoritative; this per-document policy can only
// narrow them further, never grant a new destination.
try {
  applyOfflineClientPolicy(document);
} catch {
  // No document to pin the policy to (or a hostile one); render anyway.
}

let storage = null;
try {
  storage = globalThis.localStorage;
} catch {
  storage = null;
}

const problems = clientRuntimeProblems(data.descriptor, [], globalThis.location?.origin);
export const { dryRunSeriesOperation, dispatchSeriesOperation, readSeriesAudit } = mountSeriesViewer(document, data, { storage, problems });
