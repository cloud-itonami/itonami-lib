// restricted-wasm-v1 host (KOTOBA-159). This page is the trusted shell: it
// holds the canonical runtime, checks the descriptor, verifies the guest
// document against the digest pinned at build time, and mounts it with
// mountRestrictedClientApp into an opaque-origin sandbox. The series shell
// has no host-approved operations. Its descriptor never grants eligibility.
import { createClientConsentHost, createClientOperationBroker, mountRestrictedClientApp, verifyClientArtifact } from "./vendor/kotoba-client-runtime.js";
import host from "./host-data.js";
import { errorTree, toElement } from "./view.js";

const container = document.getElementById("app");
try {
  const consentHost = createClientConsentHost({ locale: "ja" });
  const broker = createClientOperationBroker({
    runtime: host.descriptor, requestedCapabilities: host.requestedCapabilities, consentHost, app: host.app,
  });
  const artifact = await verifyClientArtifact(new TextEncoder().encode(host.guest), host.artifact);
  await mountRestrictedClientApp({ artifact, container, broker });
} catch (error) {
  container.replaceChildren(toElement(document, errorTree([{ field: "host", error: String(error?.message ?? error) }])));
}
