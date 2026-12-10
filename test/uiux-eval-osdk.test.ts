import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { VIRTUAL_ORIGIN } from "@itonami/series-app/osdk-host";
import {
  $Actions,
  $Interfaces,
  $Objects,
  $Queries,
  EvaluableUiApp,
  ItonamiUiApp,
  ResponsiveMeasurement,
  ResponsiveUiSurface,
  STANDARD_VIEWPORT_PROFILES,
  CANONICAL_UIUX_RULES,
  UiuxEvaluationRun,
  UiuxFinding,
  UiuxRule,
  UiuxSurface,
  ViewportProfile,
  certifyAppUiux,
  compareUiuxRegression,
  createUiuxEvalClient,
  evaluateAppUiuxReadiness,
  listFailingResponsiveApps,
  recordResponsiveMeasurement,
  recordUiuxEvaluationRun,
  recordUiuxFinding,
  registerUiApp,
  registerUiSurface,
  resolveUiuxFinding,
  seedCanonicalCatalog,
  summarizeResponsiveMatrix,
  waiveUiuxFinding,
} from "@itonami/series-app/uiux-eval";

const j = (...parts: string[]) => parts.join("");

test("uiux-eval ontology compiles all 5 OSDK primitives and exports typed SDK barrels", async () => {
  const { ontology } = JSON.parse(
    await readFile(new URL("../.generated/uiux-eval-ontology.json", import.meta.url), "utf8"),
  );

  // 1. Shared Property Types & Interfaces
  assert.deepEqual(
    Object.keys(ontology.sharedPropertyTypes).sort(),
    [
      "appId",
      "commitSha",
      "evaluatedAt",
      "osdkReactVersion",
      "repoSlug",
      "responsivePassed",
      "score",
      "surfaceId",
      "surfaceKind",
      "uiStack",
      "verdict",
    ],
  );
  assert.deepEqual(Object.keys(ontology.interfaceTypes).sort(), ["EvaluableUiApp", "ResponsiveUiSurface"]);
  assert.deepEqual(Object.keys($Interfaces).sort(), ["EvaluableUiApp", "ResponsiveUiSurface"]);

  // 2. Object Types
  assert.deepEqual(Object.keys(ontology.objectTypes).sort(), [
    "ItonamiUiApp",
    "ResponsiveMeasurement",
    "UiuxEvaluationRun",
    "UiuxFinding",
    "UiuxRule",
    "UiuxSurface",
    "ViewportProfile",
  ]);
  assert.deepEqual(Object.keys($Objects).sort(), [
    "ItonamiUiApp",
    "ResponsiveMeasurement",
    "UiuxEvaluationRun",
    "UiuxFinding",
    "UiuxRule",
    "UiuxSurface",
    "ViewportProfile",
  ]);

  // 3. Link Types
  assert.equal(Object.keys(ontology.linkTypes).length, 7);

  // 4. Queries ($Queries)
  assert.deepEqual(Object.keys($Queries).sort(), [
    "compareUiuxRegression",
    "evaluateAppUiuxReadiness",
    "listFailingResponsiveApps",
    "summarizeResponsiveMatrix",
  ]);

  // 5. Action Types ($Actions)
  for (const requiredAction of [
    "registerUiApp",
    "registerUiSurface",
    "recordUiuxEvaluationRun",
    "recordResponsiveMeasurement",
    "recordUiuxFinding",
    "waiveUiuxFinding",
    "resolveUiuxFinding",
    "certifyAppUiux",
  ]) {
    assert.ok(requiredAction in $Actions, `missing action ${requiredAction}`);
  }
});

test("in-process Foundry v2 serves fullMetadata, interfaces + $as, links, actions with edits, and queries", async () => {
  const { host, client } = await createUiuxEvalClient();
  const seeded = await seedCanonicalCatalog(client);
  assert.equal(seeded.profilesSeeded, STANDARD_VIEWPORT_PROFILES.length);
  assert.equal(seeded.rulesSeeded, CANONICAL_UIUX_RULES.length);

  // Verify Foundry v2 fullMetadata endpoint carries real properties, status ACTIVE, links, and interfaces
  const fullMetaRes = await host.fetchFn(
    `${VIRTUAL_ORIGIN}/api/v2/ontologies/${host.model.rid}/objectTypes/ItonamiUiApp/fullMetadata`,
  );
  assert.equal(fullMetaRes.status, 200);
  const fullMeta = await fullMetaRes.json();
  assert.equal(fullMeta.objectType.status, "ACTIVE");
  assert.ok("appId" in fullMeta.objectType.properties);
  assert.deepEqual(fullMeta.implementsInterfaces, ["EvaluableUiApp"]);
  assert.equal(fullMeta.implementsInterfaces2.EvaluableUiApp.properties.repoSlug, "repoSlug");
  assert.ok(fullMeta.linkTypes.some((l: any) => l.apiName === "surfaces" && l.objectTypeApiName === "UiuxSurface"));

  // Register app + surface via official OSDK Actions with $returnEdits: true
  const appEdits = await client(registerUiApp).applyAction(
    {
      appId: "app-kaikei",
      repoSlug: "cloud-itonami/app-itonami-kaikei",
      displayName: "Kaikei Workspace",
      uiStack: "osdk-react",
      osdkReactVersion: "2.95.0",
      score: 96,
      verdict: "pass",
      responsivePassed: true,
      evaluatedAt: "2026-12-10T00:00:00.000Z",
      commitSha: "abc1234",
    },
    { $returnEdits: true },
  );
  assert.equal(appEdits.type, "edits");
  assert.equal(appEdits.addedObjects.length, 1);
  assert.equal(appEdits.addedObjects[0].objectType, "ItonamiUiApp");

  await client(registerUiSurface).applyAction(
    {
      surfaceId: "app-kaikei:ledger",
      appId: "app-kaikei",
      surfaceKind: "tauri-desktop",
      routePath: "/ledger",
      score: 96,
      responsivePassed: true,
      evaluatedAt: "2026-12-10T00:00:00.000Z",
    },
    { $returnEdits: true },
  );

  // Interface metadata endpoint + REST /interfaces/{apiName}/search projection including $objectType
  const ifaceMetaRes = await host.fetchFn(
    `${VIRTUAL_ORIGIN}/api/v2/ontologies/${host.model.rid}/interfaceTypes/EvaluableUiApp`,
  );
  assert.equal(ifaceMetaRes.status, 200);
  const ifaceMeta = await ifaceMetaRes.json();
  assert.deepEqual(ifaceMeta.implementedByObjectTypes, ["ItonamiUiApp"]);

  const ifaceSearchRes = await host.fetchFn(
    `${VIRTUAL_ORIGIN}/api/v2/ontologies/${host.model.rid}/interfaces/EvaluableUiApp/search`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ where: { type: "eq", field: "uiStack", value: "osdk-react" } }),
    },
  );
  assert.equal(ifaceSearchRes.status, 200);
  const ifaceSearchBody = await ifaceSearchRes.json();
  assert.equal(ifaceSearchBody.data.length, 1);
  assert.equal(ifaceSearchBody.data[0].$objectType, "ItonamiUiApp");
  assert.equal(ifaceSearchBody.data[0].appId, "app-kaikei");

  // Official @osdk/client polymorphic interface query + $as() narrowing in both directions
  const ifacePage = await client(EvaluableUiApp).fetchPage({ $includeAllBaseObjectProperties: true });
  assert.equal(ifacePage.data.length, 1);
  const ifaceApp = ifacePage.data[0];
  assert.equal(ifaceApp.$apiName, "EvaluableUiApp");
  assert.equal(ifaceApp.$objectType, "ItonamiUiApp");
  assert.equal(ifaceApp.repoSlug, "cloud-itonami/app-itonami-kaikei");

  const narrowed = ifaceApp.$as(ItonamiUiApp);
  assert.equal(narrowed.$apiName, "ItonamiUiApp");
  assert.equal(narrowed.displayName, "Kaikei Workspace");
  assert.equal(narrowed.certified, false);

  const surfaceIfacePage = await client(ResponsiveUiSurface).fetchPage({ $includeAllBaseObjectProperties: true });
  assert.equal(surfaceIfacePage.data.length, 1);
  assert.equal(surfaceIfacePage.data[0].$objectType, "UiuxSurface");
  assert.equal(surfaceIfacePage.data[0].$as(UiuxSurface).routePath, "/ledger");

  // Record evaluation run, compact + expanded measurements, and a finding
  await client(recordUiuxEvaluationRun).applyAction(
    {
      runId: "run-1",
      appId: "app-kaikei",
      surfaceId: "app-kaikei:ledger",
      mode: "full",
      score: 75,
      osdkReactScore: 100,
      responsiveScore: 100,
      a11yScore: 100,
      securityScore: 75,
      verdict: "fail",
      responsivePassed: true,
      errorCount: 1,
      warnCount: 0,
      reactHookCount: 4,
      componentCount: 3,
      commitSha: "abc1234",
      evaluatedAt: "2026-12-10T00:05:00.000Z",
    },
    { $returnEdits: true },
  );

  for (const vp of [
    { profileId: "mobile-360", width: 360, minTap: 48, mode: "compact" },
    { profileId: "desktop-1280", width: 1280, minTap: 44, mode: "expanded" },
  ]) {
    await client(recordResponsiveMeasurement).applyAction(
      {
        measurementId: `run-1:${vp.profileId}`,
        runId: "run-1",
        profileId: vp.profileId,
        scrollWidthPx: vp.width,
        viewportWidthPx: vp.width,
        hasHorizontalOverflow: false,
        minTapTargetPx: vp.minTap,
        textContrastRatio: 7.2,
        actionContrastRatio: 4.8,
        focusOutlinePx: 3,
        layoutModeObserved: vp.mode,
        externalRequestCount: 0,
        consoleErrorCount: 0,
        passed: true,
      },
      { $returnEdits: true },
    );
  }

  await client(recordUiuxFinding).applyAction(
    {
      findingId: "finding-1",
      runId: "run-1",
      ruleId: "no-native-dialog",
      category: "security",
      severity: "error",
      viewportProfileId: "",
      filePath: "src/Ledger.tsx",
      lineNumber: 42,
      message: "Native alert() called in Ledger.tsx",
      evidence: "alert('saved')",
      remediation: "Use accessible HTML <dialog>.",
      status: "open",
    },
    { $returnEdits: true },
  );

  // Links traversal via @osdk/client ($link) AND Foundry v2 REST /objects/{type}/{pk}/links/{linkType}
  const appObj = await client(ItonamiUiApp).fetchOne("app-kaikei");
  const linkedSurfaces = await appObj.$link.surfaces.fetchPage();
  assert.equal(linkedSurfaces.data.length, 1);
  assert.equal(linkedSurfaces.data[0].surfaceId, "app-kaikei:ledger");

  const linkedRuns = await appObj.$link.evaluationRuns.fetchPage();
  assert.equal(linkedRuns.data.length, 1);
  const runObj = linkedRuns.data[0];
  const linkedMeasurements = await runObj.$link.measurements.fetchPage();
  assert.equal(linkedMeasurements.data.length, 2);
  const linkedFindings = await runObj.$link.findings.fetchPage();
  assert.equal(linkedFindings.data.length, 1);

  const findingRule = await linkedFindings.data[0].$link.rule.fetchOne();
  assert.equal(findingRule.ruleId, "no-native-dialog");
  const measurementProfile = await linkedMeasurements.data[0].$link.profile.fetchOne();
  assert.ok(["mobile-360", "desktop-1280"].includes(measurementProfile.profileId));

  const restLinksRes = await host.fetchFn(
    `${VIRTUAL_ORIGIN}/api/v2/ontologies/${host.model.rid}/objects/ItonamiUiApp/app-kaikei/links/surfaces`,
  );
  assert.equal(restLinksRes.status, 200);
  const restLinks = await restLinksRes.json();
  assert.equal(restLinks.data.length, 1);
  assert.equal(restLinks.data[0].surfaceId, "app-kaikei:ledger");

  // Queries via official @osdk/client executeFunction
  const readinessBefore = await client(evaluateAppUiuxReadiness).executeFunction({ appId: "app-kaikei" });
  assert.equal(readinessBefore.verdict, "fail");
  assert.equal(readinessBefore.openBlockingFindingsCount, 1);
  assert.equal(readinessBefore.compactPassed, true);
  assert.equal(readinessBefore.expandedPassed, true);
  assert.equal(readinessBefore.readyForCertification, false);

  const matrix = await client(summarizeResponsiveMatrix).executeFunction({ runId: "run-1" });
  assert.equal(matrix.totalViewports, 2);
  assert.equal(matrix.passedViewports, 2);
  assert.equal(matrix.allPassed, true);

  const failingBefore = await client(listFailingResponsiveApps).executeFunction();
  assert.equal(failingBefore.failingCount, 1);
  assert.equal(failingBefore.failingApps[0].appId, "app-kaikei");

  // certifyAppUiux MUST FAIL VALIDATE_ONLY while open error finding exists
  const certDenied = await client(certifyAppUiux).applyAction(
    {
      objectToModifyParameter: "app-kaikei",
      certifiedAt: "2026-12-10T00:10:00.000Z",
      certifiedBy: "qa-bot",
    },
    { $validateOnly: true },
  );
  assert.equal(certDenied.result, "INVALID");
  assert.ok(certDenied.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("open blocking error")));

  // waiveUiuxFinding MUST FAIL VALIDATE_ONLY on whitespace waiverReason or invalid actorKind
  const badWaiveReason = await client(waiveUiuxFinding).applyAction(
    {
      objectToModifyParameter: "finding-1",
      waiverReason: "   ",
      actorKind: "human",
    },
    { $validateOnly: true },
  );
  assert.equal(badWaiveReason.result, "INVALID");

  const badWaiveActor = await client(waiveUiuxFinding).applyAction(
    {
      objectToModifyParameter: "finding-1",
      waiverReason: "Legacy test harness only",
      actorKind: "robot",
    },
    { $validateOnly: true },
  );
  assert.equal(badWaiveActor.result, "INVALID");

  // Valid waiver passes VALIDATE_ONLY -> VALIDATE_AND_EXECUTE and unblocks certification
  const validWaive = await client(waiveUiuxFinding).applyAction(
    {
      objectToModifyParameter: "finding-1",
      waiverReason: "Replaced by modal dialog in next build; tracked as temporary waiver",
      waivedBy: "release-reviewer",
      actorKind: "human",
    },
    { $returnEdits: true },
  );
  assert.equal(validWaive.type, "edits");
  assert.equal(validWaive.modifiedObjects.length, 1);
  const waivedFinding = await client(UiuxFinding).fetchOne("finding-1");
  assert.equal(waivedFinding.status, "waived");

  // Now certifyAppUiux passes VALIDATE_ONLY and certifies the app
  const certOk = await client(certifyAppUiux).applyAction(
    {
      objectToModifyParameter: "app-kaikei",
      certifiedAt: "2026-12-10T00:15:00.000Z",
      certifiedBy: "release-reviewer",
    },
    { $validateOnly: true },
  );
  assert.equal(certOk.result, "VALID");
  await client(certifyAppUiux).applyAction(
    {
      objectToModifyParameter: "app-kaikei",
      certifiedAt: "2026-12-10T00:15:00.000Z",
      certifiedBy: "release-reviewer",
    },
    { $returnEdits: true },
  );
  const certifiedApp = await client(ItonamiUiApp).fetchOne("app-kaikei");
  assert.equal(certifiedApp.certified, true);

  // Also test resolveUiuxFinding on a second finding
  await client(recordUiuxFinding).applyAction(
    {
      findingId: "finding-2",
      runId: "run-1",
      ruleId: "osdk-theme-provider",
      category: "a11y",
      severity: "warn",
      viewportProfileId: "",
      filePath: "src/main.tsx",
      lineNumber: 1,
      message: "Missing OsdkThemeProvider",
      evidence: "missing",
      remediation: "Add OsdkThemeProvider",
      status: "open",
    },
    { $returnEdits: true },
  );
  await client(resolveUiuxFinding).applyAction(
    { objectToModifyParameter: "finding-2", actorKind: "agent" },
    { $returnEdits: true },
  );
  assert.equal((await client(UiuxFinding).fetchOne("finding-2")).status, "resolved");

  // Sealed-only PII guard refuses plaintext email in both actions and queries
  const seqBefore = host.getCommitState().commitSeq;
  const fakeEmail = j("leak", "@", "example.com");
  await assert.rejects(
    client(registerUiApp).applyAction(
      {
        appId: "app-pii",
        repoSlug: fakeEmail,
        displayName: "Bad",
        uiStack: "osdk-react",
      },
      { $returnEdits: true },
    ),
  );
  await assert.rejects(client(evaluateAppUiuxReadiness).executeFunction({ appId: fakeEmail }));
  assert.equal(host.getCommitState().commitSeq, seqBefore);
  assert.equal(host.getNetworkAttemptCount(), 0);
});

test("certifyAppUiux fails VALIDATE_ONLY if compact or expanded responsive coverage is missing", async () => {
  const { client } = await createUiuxEvalClient();
  await seedCanonicalCatalog(client);

  await client(registerUiApp).applyAction(
    {
      appId: "app-compact-only",
      repoSlug: "cloud-itonami/compact-only",
      displayName: "Compact Only App",
      uiStack: "osdk-react",
      score: 100,
      verdict: "warn",
      responsivePassed: false,
      evaluatedAt: "2026-12-10T01:00:00.000Z",
      commitSha: "def5678",
    },
    { $returnEdits: true },
  );
  await client(registerUiSurface).applyAction(
    {
      surfaceId: "app-compact-only:root",
      appId: "app-compact-only",
      surfaceKind: "web",
      routePath: "/",
    },
    { $returnEdits: true },
  );
  await client(recordUiuxEvaluationRun).applyAction(
    {
      runId: "run-compact-only",
      appId: "app-compact-only",
      surfaceId: "app-compact-only:root",
      mode: "runtime",
      score: 100,
      osdkReactScore: 100,
      responsiveScore: 100,
      a11yScore: 100,
      securityScore: 100,
      verdict: "warn",
      responsivePassed: false,
      errorCount: 0,
      warnCount: 0,
      reactHookCount: 2,
      componentCount: 1,
      commitSha: "def5678",
      evaluatedAt: "2026-12-10T01:00:00.000Z",
    },
    { $returnEdits: true },
  );
  await client(recordResponsiveMeasurement).applyAction(
    {
      measurementId: "run-compact-only:mobile-360",
      runId: "run-compact-only",
      profileId: "mobile-360",
      scrollWidthPx: 360,
      viewportWidthPx: 360,
      hasHorizontalOverflow: false,
      minTapTargetPx: 48,
      textContrastRatio: 7.0,
      actionContrastRatio: 4.5,
      focusOutlinePx: 3,
      layoutModeObserved: "compact",
      externalRequestCount: 0,
      consoleErrorCount: 0,
      passed: true,
    },
    { $returnEdits: true },
  );

  const validation = await client(certifyAppUiux).applyAction(
    {
      objectToModifyParameter: "app-compact-only",
      certifiedAt: "2026-12-10T01:05:00.000Z",
      certifiedBy: "qa-bot",
    },
    { $validateOnly: true },
  );
  assert.equal(validation.result, "INVALID");
  assert.ok(validation.submissionCriteria.some((c: any) => c.configuredFailureMessage.includes("compact and expanded")));
});

test("compareUiuxRegression detects score delta, new findings, resolved findings, and regressed/improved viewports", async () => {
  const { client } = await createUiuxEvalClient();
  await seedCanonicalCatalog(client);

  await client(registerUiApp).applyAction(
    { appId: "app-reg", repoSlug: "cloud-itonami/reg", displayName: "Regression App", uiStack: "osdk-react" },
    { $returnEdits: true },
  );
  await client(registerUiSurface).applyAction(
    { surfaceId: "app-reg:root", appId: "app-reg", surfaceKind: "web", routePath: "/" },
    { $returnEdits: true },
  );

  // Baseline run: score 90, 1 old finding, mobile-360 passes, desktop-1280 fails
  await client(recordUiuxEvaluationRun).applyAction(
    {
      runId: "base-run",
      appId: "app-reg",
      surfaceId: "app-reg:root",
      mode: "full",
      score: 90,
      osdkReactScore: 100,
      responsiveScore: 75,
      a11yScore: 100,
      securityScore: 85,
      verdict: "fail",
      responsivePassed: false,
      errorCount: 1,
      warnCount: 0,
      reactHookCount: 3,
      componentCount: 2,
      commitSha: "1111111",
      evaluatedAt: "2026-12-10T01:00:00.000Z",
    },
    { $returnEdits: true },
  );
  await client(recordResponsiveMeasurement).applyAction(
    {
      measurementId: "base:mobile-360",
      runId: "base-run",
      profileId: "mobile-360",
      scrollWidthPx: 360,
      viewportWidthPx: 360,
      hasHorizontalOverflow: false,
      minTapTargetPx: 48,
      textContrastRatio: 7.0,
      actionContrastRatio: 4.5,
      focusOutlinePx: 3,
      layoutModeObserved: "compact",
      externalRequestCount: 0,
      consoleErrorCount: 0,
      passed: true,
    },
    { $returnEdits: true },
  );
  await client(recordResponsiveMeasurement).applyAction(
    {
      measurementId: "base:desktop-1280",
      runId: "base-run",
      profileId: "desktop-1280",
      scrollWidthPx: 1400,
      viewportWidthPx: 1280,
      hasHorizontalOverflow: true,
      minTapTargetPx: 44,
      textContrastRatio: 7.0,
      actionContrastRatio: 4.5,
      focusOutlinePx: 3,
      layoutModeObserved: "expanded",
      externalRequestCount: 0,
      consoleErrorCount: 0,
      passed: false,
    },
    { $returnEdits: true },
  );
  await client(recordUiuxFinding).applyAction(
    {
      findingId: "base-f1",
      runId: "base-run",
      ruleId: "osdk-theme-provider",
      category: "a11y",
      severity: "warn",
      viewportProfileId: "",
      filePath: "src/main.tsx",
      lineNumber: 1,
      message: "Missing OsdkThemeProvider",
      evidence: "",
      remediation: "Wrap in OsdkThemeProvider",
      status: "open",
    },
    { $returnEdits: true },
  );

  // Candidate run: score 70, old finding resolved, new finding introduced, mobile-360 regressed, desktop-1280 fixed
  await client(recordUiuxEvaluationRun).applyAction(
    {
      runId: "cand-run",
      appId: "app-reg",
      surfaceId: "app-reg:root",
      mode: "full",
      score: 70,
      osdkReactScore: 75,
      responsiveScore: 75,
      a11yScore: 100,
      securityScore: 30,
      verdict: "fail",
      responsivePassed: false,
      errorCount: 1,
      warnCount: 0,
      reactHookCount: 3,
      componentCount: 2,
      commitSha: "2222222",
      evaluatedAt: "2026-12-10T02:00:00.000Z",
    },
    { $returnEdits: true },
  );
  await client(recordResponsiveMeasurement).applyAction(
    {
      measurementId: "cand:mobile-360",
      runId: "cand-run",
      profileId: "mobile-360",
      scrollWidthPx: 420,
      viewportWidthPx: 360,
      hasHorizontalOverflow: true,
      minTapTargetPx: 48,
      textContrastRatio: 7.0,
      actionContrastRatio: 4.5,
      focusOutlinePx: 3,
      layoutModeObserved: "compact",
      externalRequestCount: 0,
      consoleErrorCount: 0,
      passed: false,
    },
    { $returnEdits: true },
  );
  await client(recordResponsiveMeasurement).applyAction(
    {
      measurementId: "cand:desktop-1280",
      runId: "cand-run",
      profileId: "desktop-1280",
      scrollWidthPx: 1280,
      viewportWidthPx: 1280,
      hasHorizontalOverflow: false,
      minTapTargetPx: 44,
      textContrastRatio: 7.0,
      actionContrastRatio: 4.5,
      focusOutlinePx: 3,
      layoutModeObserved: "expanded",
      externalRequestCount: 0,
      consoleErrorCount: 0,
      passed: true,
    },
    { $returnEdits: true },
  );
  await client(recordUiuxFinding).applyAction(
    {
      findingId: "cand-f1",
      runId: "cand-run",
      ruleId: "no-dangerously-set-inner-html",
      category: "security",
      severity: "error",
      viewportProfileId: "",
      filePath: "src/Panel.tsx",
      lineNumber: 12,
      message: "dangerouslySetInnerHTML found",
      evidence: "",
      remediation: "Render React nodes",
      status: "open",
    },
    { $returnEdits: true },
  );

  const diff = await client(compareUiuxRegression).executeFunction({
    baselineRunId: "base-run",
    candidateRunId: "cand-run",
  });
  assert.equal(diff.scoreDelta, -20);
  assert.equal(diff.regressed, true);
  assert.deepEqual(diff.newlyIntroducedFindings, ["no-dangerously-set-inner-html@src/Panel.tsx"]);
  assert.deepEqual(diff.resolvedFindings, ["osdk-theme-provider@src/main.tsx"]);
  assert.deepEqual(diff.regressedViewports, ["mobile-360"]);
  assert.deepEqual(diff.improvedViewports, ["desktop-1280"]);
});
