// restricted-wasm-v1 host (KOTOBA-159). This page is the trusted shell: it
// holds the canonical runtime, checks the descriptor, verifies the guest
// document against the digest pinned at build time, and mounts it with
// mountRestrictedClientApp into an opaque-origin sandbox. The series shell
// has no host-approved operations. Its descriptor never grants eligibility.
import { createClientConsentHost, createClientOperationBroker, mountRestrictedClientApp, verifyClientArtifact } from "./vendor/kotoba-client-runtime.js";
import { createBrokerActionPath } from "./action.js";
import host from "./host-data.js";
import { errorTree, toElement } from "./view.js";

let hostActions = null;
let mounted = null;
const container = document.getElementById("app");
try {
  const consentHost = createClientConsentHost({ locale: "ja" });
  const broker = createClientOperationBroker({
    runtime: host.descriptor, requestedCapabilities: host.requestedCapabilities, consentHost, app: host.app,
  });
  // App-level dry-run, approval (fail-closed), and append-only audit path for
  // host actions. Kotoba operation consent remains inside the canonical broker.
  hostActions = createBrokerActionPath({ descriptor: host.descriptor, broker });
  const artifact = await verifyClientArtifact(new TextEncoder().encode(host.guest), host.artifact);
  mounted = await mountRestrictedClientApp({ artifact, container, broker });
} catch (error) {
  container.replaceChildren(toElement(document, errorTree([{ field: "host", error: String(error?.message ?? error) }])));
}

export const dryRunHostAction = (request, options) => {
  if (!hostActions) throw new Error("host action path is not ready");
  return hostActions.dryRun(request, options);
};

export const executeHostAction = (request, options) => {
  if (!hostActions) throw new Error("host action path is not ready");
  return hostActions.execute(request, options);
};

export const readHostAudit = () => (hostActions ? hostActions.readAudit() : []);

export const closeHost = () => {
  mounted?.close();
  mounted = null;
};
