import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ALIGNED_CONTRACT_ID,
  PERF_CONTRACT_BUDGETS,
  PERF_CONTRACT_ID,
  UNMEASURED,
  evaluatePerfContract,
  type PerfContractReport,
} from "./perf-contract-itonami-lib.mts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "perf-contract-itonami-lib.mts");

test("N=5 and 10N=50 O(1) active-item contract passes with zero N+1 fan-out", async () => {
  const report = await evaluatePerfContract();
  assert.equal(report.ok, true, JSON.stringify(report.checks.filter((c) => !c.passed), null, 2));
  assert.equal(report.contractId, PERF_CONTRACT_ID);
  assert.equal(report.alignedWith, ALIGNED_CONTRACT_ID);

  // N=5 and 10N=50 stay strictly O(1) on IPC, storage writes, rendered items, and CID mutations.
  assert.equal(report.n5.switchIpcPerOp, 1);
  assert.equal(report.n50.switchIpcPerOp, 1);
  assert.equal(report.n50.switchIpcPerOp, report.n5.switchIpcPerOp);
  assert.equal(report.n5.storeWritesPerOp, 1);
  assert.equal(report.n50.storeWritesPerOp, 1);
  assert.equal(report.n5.osdkCommitWritesDuringSwitch, 0);
  assert.equal(report.n50.osdkCommitWritesDuringSwitch, 0);
  assert.equal(report.n5.renderedItemsPerSwitch, 1);
  assert.equal(report.n50.renderedItemsPerSwitch, 1);
  assert.equal(report.n5.singleWriteIpc, 2);
  assert.equal(report.n50.singleWriteIpc, 2);
  assert.equal(report.n5.singleWriteEntriesMutated, 1);
  assert.equal(report.n50.singleWriteEntriesMutated, 1);
  assert.equal(report.n5.llmCalls, 0);
  assert.equal(report.n50.llmCalls, 0);
  assert.equal(report.n5.networkAttempts, 0);
  assert.equal(report.n50.networkAttempts, 0);
  assert.equal(report.n5.wakeupsPerSec, 0);
  assert.equal(report.n50.wakeupsPerSec, 0);
  assert.equal(report.n5.auditEntries, 5);
  assert.equal(report.n50.auditEntries, 5);
  assert.ok(report.n5.renderedHtmlBytesLast > 0);
  assert.ok(report.n50.renderedHtmlBytesLast > 0);
});

test("synthetic N+1 fan-out fails the contract deterministically", async () => {
  const report = await evaluatePerfContract({ mode: "synthetic-n-plus-one" });
  assert.equal(report.ok, false);
  assert.equal(report.n50.switchIpcPerOp, 50);
  assert.equal(report.n50.renderedItemsPerSwitch, 50);
  const failedIds = new Set(report.checks.filter((c) => !c.passed).map((c) => c.id));
  assert.ok(failedIds.has("n50-switch-ipc-o1-no-fanout"));
  assert.ok(failedIds.has("n50-rendered-items-o1"));
  assert.ok(failedIds.has("n5-rendered-items-o1"));
});

test("preserves governance invariants and explicit unmeasured fields (AWAI-18)", async () => {
  const report = await evaluatePerfContract();
  assert.equal(report.dataEqualsAuthority, false);
  assert.equal(report.proposalOnly, true);
  assert.equal(report.grantsAuthority, false);
  assert.equal(report.macosGuiTccUsed, false);
  assert.equal(report.wallClockMs, UNMEASURED);
  assert.equal(report.liveCuttlefishExecution, UNMEASURED);
  assert.equal(report.reconnectLatencyP95Ms, UNMEASURED);
  assert.equal(report.changeFailureRate, UNMEASURED);
  assert.equal(report.crashRate, UNMEASURED);
  assert.equal(report.n5.wallClockMs, UNMEASURED);
  assert.equal(report.n50.wallClockMs, UNMEASURED);
  assert.equal(PERF_CONTRACT_BUDGETS.nScale.spaces, 5);
  assert.equal(PERF_CONTRACT_BUDGETS.tenNScale.spaces, 50);
});

test("CLI --check --json exits 0 and emits a valid contract report", () => {
  const raw = execFileSync(process.execPath, [SCRIPT_PATH, "--check", "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const parsed = JSON.parse(raw) as PerfContractReport;
  assert.equal(parsed.ok, true);
  assert.equal(parsed.contractId, PERF_CONTRACT_ID);
  assert.equal(parsed.wallClockMs, UNMEASURED);
  assert.equal(parsed.liveCuttlefishExecution, UNMEASURED);
  assert.equal(parsed.n50.switchIpcPerOp, 1);
  assert.equal(parsed.n50.singleWriteEntriesMutated, 1);
});
