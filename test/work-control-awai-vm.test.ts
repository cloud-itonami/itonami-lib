import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  AwaiVmExecutionPlaneRecord,
  AwaiVmExecutionPolicy,
  CANONICAL_ITONAMI_REPO,
  DEFAULT_AWAI_VM_EXECUTION_POLICY,
  EXECUTION_PLANE_KINDS,
  createWorkControlClient,
  evaluateExecutionPlaneCompliance,
  isOwnedRepository,
  registerAwaiVmExecutionPlane,
  registerAwaiVmExecutionPlaneRecord,
  upsertAwaiVmExecutionPolicy,
  upsertAwaiVmExecutionPolicyRecord,
  validateAwaiVmExecutionPolicy,
  type ExecutionPlaneComplianceResult,
  type ExecutionPlaneKind,
  type WorkControlActionContext,
} from "@itonami/series-app/work-control";

const NOW = "2026-12-11T07:00:00.000Z";

function makeCtx(
  clientBundle: Awaited<ReturnType<typeof createWorkControlClient>>,
  actor: WorkControlActionContext["actor"] = { kind: "agent", id: "itonami-policy-agent" },
): WorkControlActionContext {
  return {
    ...clientBundle,
    actor,
    approve: () => ({ approved: true, approver: "autonomous-policy" }),
    nowIso: () => NOW,
  };
}

test("DEFAULT_AWAI_VM_EXECUTION_POLICY and ExecutionPlaneKind match canonical standing directive", async () => {
  const planes: readonly ExecutionPlaneKind[] = EXECUTION_PLANE_KINDS;
  assert.deepEqual(planes, ["awai-vm-linux", "desktop-macos", "mobile-android", "web-cloud"]);

  assert.equal(DEFAULT_AWAI_VM_EXECUTION_POLICY.defaultExecutionPlane, "awai-vm-linux");
  assert.equal(DEFAULT_AWAI_VM_EXECUTION_POLICY.macosVerificationRequired, false);
  assert.equal(DEFAULT_AWAI_VM_EXECUTION_POLICY.canonicalItonamiRepo, "cloud-itonami/itonami");
  assert.equal(CANONICAL_ITONAMI_REPO, "cloud-itonami/itonami");
  assert.equal(DEFAULT_AWAI_VM_EXECUTION_POLICY.awai60Decoupled, true);
  assert.equal(DEFAULT_AWAI_VM_EXECUTION_POLICY.zeroShellEnforced, true);
  assert.ok(DEFAULT_AWAI_VM_EXECUTION_POLICY.limaHomeHint.length > 0);
  assert.equal(Object.isFrozen(DEFAULT_AWAI_VM_EXECUTION_POLICY), true);

  assert.equal(AwaiVmExecutionPolicy.apiName, "AwaiVmExecutionPolicy");
  assert.equal(AwaiVmExecutionPlaneRecord.apiName, "AwaiVmExecutionPlaneRecord");
  assert.equal(upsertAwaiVmExecutionPolicy.apiName, "upsertAwaiVmExecutionPolicy");
  assert.equal(registerAwaiVmExecutionPlane.apiName, "registerAwaiVmExecutionPlane");
  assert.equal(evaluateExecutionPlaneCompliance.apiName, "evaluateExecutionPlaneCompliance");

  // Shared policy engine must remain browser-safe (zero Node built-ins)
  const source = await readFile(new URL("../src/work-control/awai-vm-policy.ts", import.meta.url), "utf8");
  assert.equal(/\bnode:[a-z]+/.test(source), false, "awai-vm-policy.ts must not import Node built-ins");
});

test("isOwnedRepository and validateAwaiVmExecutionPolicy enforce fail-closed boundaries", () => {
  assert.equal(isOwnedRepository("cloud-itonami/itonami"), true);
  assert.equal(isOwnedRepository("cloud-itonami/itonami-lib"), true);
  assert.equal(isOwnedRepository("network-awai/awai-os"), true);
  assert.equal(isOwnedRepository("kotoba-lang/kotoba"), true);
  assert.equal(isOwnedRepository("com-junkawasaki/site"), true);
  assert.equal(isOwnedRepository("mithril-lang/mithril"), false);
  assert.equal(isOwnedRepository("kotoba-lang/hikari-baito-ludo"), false);
  assert.equal(isOwnedRepository("external-org/repo"), false);
  assert.equal(isOwnedRepository("not-a-repo"), false);

  const valid = validateAwaiVmExecutionPolicy(DEFAULT_AWAI_VM_EXECUTION_POLICY);
  assert.equal(valid.ok, true);

  const rejectMacos = validateAwaiVmExecutionPolicy({
    ...DEFAULT_AWAI_VM_EXECUTION_POLICY,
    macosVerificationRequired: true,
    appleCodesignOnly: false,
  });
  assert.equal(rejectMacos.ok, false);
  assert.equal(rejectMacos.code, "MACOS_VERIFICATION_FORBIDDEN_ON_AWAI_VM");

  const allowCodesignOnly = validateAwaiVmExecutionPolicy({
    ...DEFAULT_AWAI_VM_EXECUTION_POLICY,
    macosVerificationRequired: true,
    appleCodesignOnly: true,
  });
  assert.equal(allowCodesignOnly.ok, true);

  const rejectExternalRepo = validateAwaiVmExecutionPolicy({
    ...DEFAULT_AWAI_VM_EXECUTION_POLICY,
    canonicalItonamiRepo: "mithril-lang/itonami",
  });
  assert.equal(rejectExternalRepo.ok, false);
  assert.equal(rejectExternalRepo.code, "SCOPE_EXCLUSION_NON_OWNED_REPO");
});

function criteriaText(validation: {
  submissionCriteria?: Array<{ configuredFailureMessage?: string }>;
}): string {
  return (validation.submissionCriteria ?? [])
    .map((c) => String(c.configuredFailureMessage ?? ""))
    .join(" | ");
}

test("upsert-awai-vm-execution-policy enforces VALIDATE_ONLY fail-closed rules and persists valid policy", async () => {
  const bundle = await createWorkControlClient();
  const { host, client, actionPath } = bundle;
  const ctx = makeCtx(bundle);

  // 1. Reject macosVerificationRequired=true on awai-vm-linux unless appleCodesignOnly=true
  const badMacosArgs = {
    objectToCreateOrModifyParameter: "policy-bad-macos",
    defaultExecutionPlane: "awai-vm-linux",
    macosVerificationRequired: true,
    canonicalItonamiRepo: "cloud-itonami/itonami",
    awai60Decoupled: true,
    limaHomeHint: "$LIMA_HOME",
    zeroShellEnforced: true,
    updatedAt: NOW,
  };
  const macosVal = await client(upsertAwaiVmExecutionPolicy).applyAction(badMacosArgs as never, {
    $validateOnly: true,
  });
  assert.equal(macosVal.result, "INVALID");
  assert.match(criteriaText(macosVal), /MACOS_VERIFICATION_FORBIDDEN_ON_AWAI_VM/);
  const macosDryRun = await actionPath.dryRun({
    actor: ctx.actor,
    op: "upsert-awai-vm-execution-policy",
    args: badMacosArgs,
  });
  assert.equal(macosDryRun.ok, false);
  assert.equal(host.readRow("AwaiVmExecutionPolicy", "policy-bad-macos"), undefined);

  // 2. Reject non-owned repository fail-closed
  const badRepoArgs = {
    objectToCreateOrModifyParameter: "policy-bad-repo",
    defaultExecutionPlane: "awai-vm-linux",
    macosVerificationRequired: false,
    canonicalItonamiRepo: "external-org/itonami",
    awai60Decoupled: true,
    limaHomeHint: "$LIMA_HOME",
    zeroShellEnforced: true,
    updatedAt: NOW,
  };
  const externalRepoVal = await client(upsertAwaiVmExecutionPolicy).applyAction(badRepoArgs as never, {
    $validateOnly: true,
  });
  assert.equal(externalRepoVal.result, "INVALID");
  assert.match(criteriaText(externalRepoVal), /SCOPE_EXCLUSION_NON_OWNED_REPO/);
  const externalRepoDryRun = await actionPath.dryRun({
    actor: ctx.actor,
    op: "upsert-awai-vm-execution-policy",
    args: badRepoArgs,
  });
  assert.equal(externalRepoDryRun.ok, false);

  // 3. Reject explicitly excluded owned-org repository (kotoba-lang/hikari-baito-ludo)
  const excludedRepoArgs = {
    objectToCreateOrModifyParameter: "policy-excluded-repo",
    defaultExecutionPlane: "awai-vm-linux",
    macosVerificationRequired: false,
    canonicalItonamiRepo: "kotoba-lang/hikari-baito-ludo",
    awai60Decoupled: true,
    limaHomeHint: "$LIMA_HOME",
    zeroShellEnforced: true,
    updatedAt: NOW,
  };
  const excludedRepoVal = await client(upsertAwaiVmExecutionPolicy).applyAction(excludedRepoArgs as never, {
    $validateOnly: true,
  });
  assert.equal(excludedRepoVal.result, "INVALID");
  assert.match(criteriaText(excludedRepoVal), /SCOPE_EXCLUSION_NON_OWNED_REPO/);
  const excludedRepoDryRun = await actionPath.dryRun({
    actor: ctx.actor,
    op: "upsert-awai-vm-execution-policy",
    args: excludedRepoArgs,
  });
  assert.equal(excludedRepoDryRun.ok, false);

  // 4. Allow macosVerificationRequired=true ONLY when appleCodesignOnly=true
  const codesignOutcome = await upsertAwaiVmExecutionPolicyRecord(ctx, {
    policyId: "policy-codesign",
    macosVerificationRequired: true,
    appleCodesignOnly: true,
    nowIso: NOW,
  });
  assert.equal(codesignOutcome.ok, true);

  // 5. Upsert canonical Awai VM policy via VALIDATE_ONLY -> VALIDATE_AND_EXECUTE and read back via OSDK client
  const dryRunCanonical = await upsertAwaiVmExecutionPolicyRecord(
    ctx,
    { policyId: DEFAULT_AWAI_VM_EXECUTION_POLICY.policyId, nowIso: NOW },
    { dryRun: true },
  );
  assert.equal(dryRunCanonical.ok, true);
  assert.equal(host.readRow("AwaiVmExecutionPolicy", DEFAULT_AWAI_VM_EXECUTION_POLICY.policyId), undefined);

  const applied = await upsertAwaiVmExecutionPolicyRecord(ctx, {
    policyId: DEFAULT_AWAI_VM_EXECUTION_POLICY.policyId,
    nowIso: NOW,
  });
  assert.equal(applied.ok, true);

  const fetched = await client(AwaiVmExecutionPolicy).fetchOne(DEFAULT_AWAI_VM_EXECUTION_POLICY.policyId);
  assert.equal(fetched.defaultExecutionPlane, "awai-vm-linux");
  assert.equal(fetched.macosVerificationRequired, false);
  assert.equal(fetched.canonicalItonamiRepo, "cloud-itonami/itonami");
  assert.equal(fetched.awai60Decoupled, true);
  assert.equal(fetched.zeroShellEnforced, true);
});

test("evaluateExecutionPlaneCompliance $Queries evaluates VM capabilities, macOS prohibition, and policy drift", async () => {
  const bundle = await createWorkControlClient();
  const { client } = bundle;
  const ctx = makeCtx(bundle);

  // 1. Default fallback before any policy or VM rows are registered
  const defaultEval = (await client(evaluateExecutionPlaneCompliance).executeFunction({
    repoId: "cloud-itonami/itonami",
  })) as ExecutionPlaneComplianceResult;
  assert.equal(defaultEval.compliant, true);
  assert.equal(defaultEval.policySource, "default");
  assert.equal(defaultEval.defaultExecutionPlane, "awai-vm-linux");
  assert.equal(defaultEval.macosVerificationRequired, false);
  assert.equal(defaultEval.canonicalItonamiRepo, "cloud-itonami/itonami");
  assert.equal(defaultEval.awai60Decoupled, true);
  assert.equal(defaultEval.zeroShellEnforced, true);

  // Requiring virtual display before registering an active VM fails closed
  const missingDisplay = (await client(evaluateExecutionPlaneCompliance).executeFunction({
    repoId: "cloud-itonami/itonami",
    requireVirtualDisplay: true,
    requirePersistentBrowserSessions: true,
  })) as ExecutionPlaneComplianceResult;
  assert.equal(missingDisplay.compliant, false);
  assert.ok(missingDisplay.violationCodes.includes("AWAI_VM_VIRTUAL_DISPLAY_UNAVAILABLE"));
  assert.ok(missingDisplay.violationCodes.includes("AWAI_VM_PERSISTENT_BROWSER_UNAVAILABLE"));

  // 2. Register canonical policy and active Awai VM plane record
  await upsertAwaiVmExecutionPolicyRecord(ctx, {
    policyId: DEFAULT_AWAI_VM_EXECUTION_POLICY.policyId,
    nowIso: NOW,
  });
  await registerAwaiVmExecutionPlaneRecord(ctx, {
    vmId: "awai-vm-1",
    name: "awai-vm",
    guestArch: "aarch64",
    coreEndpoint: "https://awai-vm.example.invalid/itonami-core",
    virtualDisplayEnabled: true,
    persistentBrowserSessionsEnabled: true,
    status: "active",
  });

  const vmRow = await client(AwaiVmExecutionPlaneRecord).fetchOne("awai-vm-1");
  assert.equal(vmRow.name, "awai-vm");
  assert.equal(vmRow.virtualDisplayEnabled, true);
  assert.equal(vmRow.persistentBrowserSessionsEnabled, true);
  assert.equal(vmRow.status, "active");

  const compliantWithVm = (await client(evaluateExecutionPlaneCompliance).executeFunction({
    repoId: "network-awai/awai-os",
    requireVirtualDisplay: true,
    requirePersistentBrowserSessions: true,
  })) as ExecutionPlaneComplianceResult;
  assert.equal(compliantWithVm.compliant, true);
  assert.equal(compliantWithVm.policySource, "registered");
  assert.equal(compliantWithVm.activeVmCount, 1);
  assert.equal(compliantWithVm.virtualDisplayReady, true);
  assert.equal(compliantWithVm.persistentBrowserSessionsReady, true);
  assert.equal(compliantWithVm.selectedVmId, "awai-vm-1");

  // 3. Requesting desktop-macos for Awai/Itonami fails closed unless appleCodesignOnly=true
  const macosRejected = (await client(evaluateExecutionPlaneCompliance).executeFunction({
    repoId: "cloud-itonami/itonami",
    requestedExecutionPlane: "desktop-macos",
  })) as ExecutionPlaneComplianceResult;
  assert.equal(macosRejected.compliant, false);
  assert.ok(macosRejected.violationCodes.includes("MACOS_VERIFICATION_FORBIDDEN_ON_AWAI_VM"));

  const macosCodesignAllowed = (await client(evaluateExecutionPlaneCompliance).executeFunction({
    repoId: "cloud-itonami/itonami",
    requestedExecutionPlane: "desktop-macos",
    appleCodesignOnly: true,
  })) as ExecutionPlaneComplianceResult;
  assert.equal(macosCodesignAllowed.compliant, true);

  // 4. External repo fails closed
  const externalEval = (await client(evaluateExecutionPlaneCompliance).executeFunction({
    repoId: "mithril-lang/runtime",
  })) as ExecutionPlaneComplianceResult;
  assert.equal(externalEval.compliant, false);
  assert.equal(externalEval.ownedRepo, false);
  assert.ok(externalEval.violationCodes.includes("SCOPE_EXCLUSION_NON_OWNED_REPO"));

  // 5. Drifted policy (coupled AWAI-60, zeroShellEnforced=false, legacy repo) flags exact drift codes
  await upsertAwaiVmExecutionPolicyRecord(ctx, {
    policyId: "policy-drifted",
    canonicalItonamiRepo: "cloud-itonami/app-itonami-syachi",
    awai60Decoupled: false,
    zeroShellEnforced: false,
    nowIso: NOW,
  });
  const driftEval = (await client(evaluateExecutionPlaneCompliance).executeFunction({
    repoId: "cloud-itonami/itonami",
    policyId: "policy-drifted",
  })) as ExecutionPlaneComplianceResult;
  assert.equal(driftEval.compliant, false);
  assert.ok(driftEval.violationCodes.includes("AWAI_60_COUPLING_FORBIDDEN"));
  assert.ok(driftEval.violationCodes.includes("ZERO_SHELL_NOT_ENFORCED"));
  assert.ok(driftEval.violationCodes.includes("NON_CANONICAL_ITONAMI_REPO"));
});
