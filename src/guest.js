// restricted-wasm-v1 guest. The host mounts this document in an opaque-origin
// sandbox (iframe sandbox="allow-scripts", connect-src 'none'), so it can reach
// nothing: no network, no parent DOM, and no localStorage. The selected tab
// lives only in memory (descriptor local-state adapter "memory") and resets on
// every launch. build.ts inlines view.js and this file into one inline script
// (the import line below and view.js's `export` keywords are removed there);
// the data arrives as a JSON block in the same document.
import { mountSeriesViewer } from "./view.js";

const data = JSON.parse(document.getElementById("data").textContent);
const { dryRunSeriesOperation, dispatchSeriesOperation, readSeriesAudit } = mountSeriesViewer(document, data);
