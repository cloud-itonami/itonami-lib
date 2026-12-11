// Pure, zero-dependency, isomorphic Awai VM-first & Canonical Itonami Execution Plane Policy engine.
// Uses zero Node built-ins so browser/WebView UI, CLI, and Foundry v2 host share one implementation.

import { extractOrgFromRepo, isOwnedOrg, type ValidationDecision } from "./delivery-control.ts";

export const EXECUTION_PLANE_KINDS = [
  "awai-vm-linux",
  "desktop-macos",
  "mobile-android",
  "web-cloud",
] as const;
export type ExecutionPlaneKind = (typeof EXECUTION_PLANE_KINDS)[number];

export const AWAI_VM_PLANE_STATUSES = [
  "active",
  "provisioning",
  "stopped",
  "degraded",
] as const;
export type AwaiVmPlaneStatus = (typeof AWAI_VM_PLANE_STATUSES)[number];

export const CANONICAL_ITONAMI_REPO = "cloud-itonami/itonami" as const;

export const EXCLUDED_OWNED_REPOS = ["kotoba-lang/hikari-baito-ludo"] as const;
const EXCLUDED_REPO_SET = new Set<string>(EXCLUDED_OWNED_REPOS);
const REPO_SLUG_RE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+$/i;
const EXECUTION_PLANE_SET = new Set<string>(EXECUTION_PLANE_KINDS);

export interface AwaiVmExecutionPolicyInput {
  policyId: string;
  defaultExecutionPlane: ExecutionPlaneKind;
  macosVerificationRequired: boolean;
  appleCodesignOnly?: boolean;
  canonicalItonamiRepo: string;
  awai60Decoupled: boolean;
  limaHomeHint: string;
  zeroShellEnforced: boolean;
  updatedAt: string;
}

export interface AwaiVmExecutionPlaneSnapshot {
  vmId: string;
  name: string;
  guestArch: string;
  coreEndpoint: string;
  virtualDisplayEnabled: boolean;
  persistentBrowserSessionsEnabled: boolean;
  status: AwaiVmPlaneStatus;
}

export const DEFAULT_AWAI_VM_EXECUTION_POLICY: Readonly<AwaiVmExecutionPolicyInput> = Object.freeze({
  policyId: "awai-vm-default-v1",
  defaultExecutionPlane: "awai-vm-linux",
  macosVerificationRequired: false,
  appleCodesignOnly: false,
  canonicalItonamiRepo: CANONICAL_ITONAMI_REPO,
  awai60Decoupled: true,
  limaHomeHint: "$LIMA_HOME (external-volume/awai-vm-lima)",
  zeroShellEnforced: true,
  updatedAt: "2026-12-11T00:00:00.000Z",
});

export function isOwnedRepository(repoId: string): boolean {
  const trimmed = repoId.trim();
  if (!REPO_SLUG_RE.test(trimmed)) return false;
  const normalized = trimmed.toLowerCase();
  if (EXCLUDED_REPO_SET.has(normalized)) return false;
  return isOwnedOrg(extractOrgFromRepo(normalized));
}

export function isExecutionPlaneKind(value: string): value is ExecutionPlaneKind {
  return EXECUTION_PLANE_SET.has(value);
}

/**
 * Fail-closed validator for `upsert-awai-vm-execution-policy`:
 * 1. Rejects non-owned or excluded repositories in `canonicalItonamiRepo`.
 * 2. Rejects `macosVerificationRequired: true` when `defaultExecutionPlane === "awai-vm-linux"`
 *    unless explicitly marked `appleCodesignOnly: true`.
 * 3. Rejects unknown execution plane kinds or empty `limaHomeHint`.
 */
export function validateAwaiVmExecutionPolicy(
  input: Partial<AwaiVmExecutionPolicyInput>,
): ValidationDecision {
  const reasons: string[] = [];
  let code = "OK";
  const fail = (nextCode: string, reason: string) => {
    if (code === "OK") code = nextCode;
    reasons.push(reason);
  };

  const plane = String(input.defaultExecutionPlane ?? "").trim();
  if (!isExecutionPlaneKind(plane)) {
    fail(
      "INVALID_EXECUTION_PLANE",
      `defaultExecutionPlane must be one of [${EXECUTION_PLANE_KINDS.join(", ")}], got '${plane || "<empty>"}'.`,
    );
  }

  const macosRequired = Boolean(input.macosVerificationRequired);
  const appleCodesignOnly = Boolean(input.appleCodesignOnly);
  if (plane === "awai-vm-linux" && macosRequired && !appleCodesignOnly) {
    fail(
      "MACOS_VERIFICATION_FORBIDDEN_ON_AWAI_VM",
      "Fail-closed Awai VM policy violation: macosVerificationRequired=true is forbidden when defaultExecutionPlane='awai-vm-linux' unless appleCodesignOnly=true.",
    );
  }

  const repo = String(input.canonicalItonamiRepo ?? "").trim();
  if (!isOwnedRepository(repo)) {
    fail(
      "SCOPE_EXCLUSION_NON_OWNED_REPO",
      `Fail-closed scope exclusion: canonicalItonamiRepo '${repo || "<empty>"}' is not an owned repository.`,
    );
  }

  const limaHint = String(input.limaHomeHint ?? "").trim();
  if (limaHint.length === 0) {
    fail("LIMA_HOME_HINT_REQUIRED", "limaHomeHint must be a non-empty storage location hint.");
  }

  return {
    ok: reasons.length === 0,
    code,
    reasons,
  };
}

export interface ExecutionPlaneComplianceInput {
  policy: AwaiVmExecutionPolicyInput;
  policySource: "registered" | "default";
  planes: readonly AwaiVmExecutionPlaneSnapshot[];
  repoId?: string;
  requestedExecutionPlane?: string;
  requireVirtualDisplay?: boolean;
  requirePersistentBrowserSessions?: boolean;
  appleCodesignOnly?: boolean;
}

export interface ExecutionPlaneComplianceResult {
  compliant: boolean;
  policyId: string;
  policySource: "registered" | "default";
  repoId: string;
  ownedRepo: boolean;
  defaultExecutionPlane: ExecutionPlaneKind;
  effectiveExecutionPlane: string;
  macosVerificationRequired: boolean;
  canonicalItonamiRepo: string;
  awai60Decoupled: boolean;
  zeroShellEnforced: boolean;
  activeVmCount: number;
  virtualDisplayReady: boolean;
  persistentBrowserSessionsReady: boolean;
  selectedVmId: string;
  violations: string[];
  violationCodes: string[];
  rationale: string;
}

/**
 * Deterministic compliance evaluator for the Awai VM-first & Canonical Itonami execution plane.
 * Returns fail-closed violation codes whenever a repo is external, macOS verification is demanded
 * outside appleCodesignOnly, AWAI-60 decoupling or zero-.sh enforcement drifts, or required VM
 * capabilities (virtual display / persistent browser sessions) are missing from active VMs.
 */
export function evaluateAwaiVmExecutionPlaneCompliance(
  input: ExecutionPlaneComplianceInput,
): ExecutionPlaneComplianceResult {
  const { policy, policySource, planes } = input;
  const repoId = (input.repoId?.trim() || policy.canonicalItonamiRepo).trim();
  const ownedRepo = isOwnedRepository(repoId);
  const requestedPlane = (input.requestedExecutionPlane?.trim() || policy.defaultExecutionPlane).trim();
  const appleCodesignOnly = Boolean(input.appleCodesignOnly || policy.appleCodesignOnly);

  const violations: string[] = [];
  const violationCodes: string[] = [];
  const addViolation = (code: string, message: string) => {
    if (!violationCodes.includes(code)) violationCodes.push(code);
    violations.push(message);
  };

  if (!ownedRepo) {
    addViolation(
      "SCOPE_EXCLUSION_NON_OWNED_REPO",
      `Repository '${repoId}' is outside owned org allowlist or explicitly excluded.`,
    );
  }

  const policyCheck = validateAwaiVmExecutionPolicy(policy);
  if (!policyCheck.ok) {
    addViolation(policyCheck.code, policyCheck.reasons.join(" "));
  }

  if (!isExecutionPlaneKind(requestedPlane)) {
    addViolation(
      "INVALID_EXECUTION_PLANE",
      `Requested execution plane '${requestedPlane}' is not a valid ExecutionPlaneKind.`,
    );
  }

  const repoOrg = extractOrgFromRepo(repoId);
  const isAwaiOrItonamiRepo = repoOrg === "cloud-itonami" || repoOrg === "network-awai";

  if (isAwaiOrItonamiRepo) {
    if (policy.defaultExecutionPlane !== "awai-vm-linux") {
      addViolation(
        "DEFAULT_PLANE_NOT_AWAI_VM",
        `Awai/Itonami repo '${repoId}' requires defaultExecutionPlane='awai-vm-linux' (got '${policy.defaultExecutionPlane}').`,
      );
    }
    if (requestedPlane === "desktop-macos" && !appleCodesignOnly) {
      addViolation(
        "MACOS_VERIFICATION_FORBIDDEN_ON_AWAI_VM",
        `Awai/Itonami repo '${repoId}' forbids 'desktop-macos' verification unless appleCodesignOnly=true; execute on 'awai-vm-linux'.`,
      );
    }
    if (policy.macosVerificationRequired && !appleCodesignOnly) {
      addViolation(
        "MACOS_VERIFICATION_REQUIRED_DRIFT",
        "Awai/Itonami policy must keep macosVerificationRequired=false unless appleCodesignOnly=true.",
      );
    }
    if (!policy.awai60Decoupled) {
      addViolation(
        "AWAI_60_COUPLING_FORBIDDEN",
        "AWAI-60 (Amu selfhost kexe) must remain decoupled from Itonami operational runtime (awai60Decoupled=true).",
      );
    }
    if (!policy.zeroShellEnforced) {
      addViolation(
        "ZERO_SHELL_NOT_ENFORCED",
        "Zero-.sh / zero-.mjs OSDK policy must be enforced (zeroShellEnforced=true).",
      );
    }
    if (policy.canonicalItonamiRepo.trim().toLowerCase() !== CANONICAL_ITONAMI_REPO) {
      addViolation(
        "NON_CANONICAL_ITONAMI_REPO",
        `Canonical Itonami repo must be '${CANONICAL_ITONAMI_REPO}' (got '${policy.canonicalItonamiRepo}').`,
      );
    }
  }

  const activePlanes = [...planes]
    .filter((p) => p.status === "active")
    .sort((a, b) => a.vmId.localeCompare(b.vmId));

  const virtualDisplayPlanes = activePlanes.filter((p) => p.virtualDisplayEnabled);
  const browserPlanes = activePlanes.filter((p) => p.persistentBrowserSessionsEnabled);
  const fullCapabilityPlanes = activePlanes.filter(
    (p) => p.virtualDisplayEnabled && p.persistentBrowserSessionsEnabled,
  );

  const selectedPlane =
    (input.requireVirtualDisplay && input.requirePersistentBrowserSessions
      ? fullCapabilityPlanes[0]
      : input.requireVirtualDisplay
        ? virtualDisplayPlanes[0]
        : input.requirePersistentBrowserSessions
          ? browserPlanes[0]
          : fullCapabilityPlanes[0] ?? activePlanes[0]) ?? null;

  const virtualDisplayReady = virtualDisplayPlanes.length > 0;
  const persistentBrowserSessionsReady = browserPlanes.length > 0;

  if (requestedPlane === "awai-vm-linux") {
    if (input.requireVirtualDisplay && !virtualDisplayReady) {
      addViolation(
        "AWAI_VM_VIRTUAL_DISPLAY_UNAVAILABLE",
        "No active AwaiVmExecutionPlaneRecord with virtualDisplayEnabled=true is registered.",
      );
    }
    if (input.requirePersistentBrowserSessions && !persistentBrowserSessionsReady) {
      addViolation(
        "AWAI_VM_PERSISTENT_BROWSER_UNAVAILABLE",
        "No active AwaiVmExecutionPlaneRecord with persistentBrowserSessionsEnabled=true is registered.",
      );
    }
    if (planes.length > 0 && activePlanes.length === 0) {
      addViolation(
        "NO_ACTIVE_AWAI_VM_PLANE",
        `Registered AwaiVmExecutionPlaneRecord entries (${planes.length}) contain zero active VMs.`,
      );
    }
  }

  const compliant = violations.length === 0;
  const rationale = compliant
    ? `Compliant (${policySource} policy '${policy.policyId}'): repo '${repoId}' executes on '${requestedPlane}' with macosVerificationRequired=${String(policy.macosVerificationRequired)}, canonicalItonamiRepo='${policy.canonicalItonamiRepo}', awai60Decoupled=${String(policy.awai60Decoupled)}, zeroShellEnforced=${String(policy.zeroShellEnforced)}${selectedPlane ? `, activeVm='${selectedPlane.vmId}'` : ""}.`
    : `Non-compliant [${violationCodes.join(", ")}]: ${violations.join(" ")}`;

  return {
    compliant,
    policyId: policy.policyId,
    policySource,
    repoId,
    ownedRepo,
    defaultExecutionPlane: isExecutionPlaneKind(policy.defaultExecutionPlane)
      ? policy.defaultExecutionPlane
      : "awai-vm-linux",
    effectiveExecutionPlane: requestedPlane,
    macosVerificationRequired: Boolean(policy.macosVerificationRequired),
    canonicalItonamiRepo: policy.canonicalItonamiRepo,
    awai60Decoupled: Boolean(policy.awai60Decoupled),
    zeroShellEnforced: Boolean(policy.zeroShellEnforced),
    activeVmCount: activePlanes.length,
    virtualDisplayReady,
    persistentBrowserSessionsReady,
    selectedVmId: selectedPlane?.vmId ?? "",
    violations,
    violationCodes,
    rationale,
  };
}
