import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import {
  OsdkProvider,
  useLinks,
  useOsdkAction,
  useOsdkFunction,
  useOsdkObjects,
} from "@osdk/react";
import {
  EvaluableUiApp,
  ItonamiUiApp,
  UiuxFinding,
  createUiuxEvalClient,
  evaluateAppUiuxReadiness,
  recordResponsiveMeasurement,
  recordUiuxEvaluationRun,
  recordUiuxFinding,
  registerUiApp,
  registerUiSurface,
  resolveUiuxFinding,
  seedCanonicalCatalog,
} from "@itonami/series-app/uiux-eval";

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("Timed out waiting for @osdk/react state update");
}

test("@osdk/react OsdkProvider, useOsdkObjects (concrete + interface), useLinks, useOsdkFunction, and useOsdkAction reactivity", async () => {
  // Set up an isolated JSDOM environment for React 18 rendering inside node --test.
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "https://uiux-eval.itonami.example/",
  });
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    setInterval: globalThis.setInterval,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  const createdIntervals: Array<ReturnType<typeof setInterval>> = [];
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
    const handle = prevGlobals.setInterval(...args);
    if (handle && typeof handle === "object" && "unref" in handle && typeof handle.unref === "function") {
      handle.unref();
    }
    createdIntervals.push(handle);
    return handle;
  }) as typeof setInterval;

  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", { value: dom.window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true, writable: true });
  Object.defineProperty(globalThis, "HTMLElement", { value: dom.window.HTMLElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, "Node", { value: dom.window.Node, configurable: true, writable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  const { client } = await createUiuxEvalClient();
  await seedCanonicalCatalog(client);

  // Seed initial app, surface, run, compact+expanded measurements, and 1 open error finding
  await client(registerUiApp).applyAction(
    {
      appId: "app-kokyaku",
      repoSlug: "cloud-itonami/app-itonami-kokyaku",
      displayName: "Kokyaku CRM",
      uiStack: "osdk-react",
      osdkReactVersion: "2.95.0",
      score: 75,
      verdict: "fail",
      responsivePassed: true,
      evaluatedAt: "2026-12-10T04:00:00.000Z",
      commitSha: "999aaaa",
    },
    { $returnEdits: true },
  );
  await client(registerUiSurface).applyAction(
    {
      surfaceId: "app-kokyaku:contacts",
      appId: "app-kokyaku",
      surfaceKind: "web",
      routePath: "/contacts",
      score: 75,
      responsivePassed: true,
      evaluatedAt: "2026-12-10T04:00:00.000Z",
    },
    { $returnEdits: true },
  );
  await client(recordUiuxEvaluationRun).applyAction(
    {
      runId: "kokyaku-run-1",
      appId: "app-kokyaku",
      surfaceId: "app-kokyaku:contacts",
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
      reactHookCount: 5,
      componentCount: 3,
      commitSha: "999aaaa",
      evaluatedAt: "2026-12-10T04:00:00.000Z",
    },
    { $returnEdits: true },
  );
  for (const vp of [
    { profileId: "mobile-360", width: 360, minTap: 48, mode: "compact" },
    { profileId: "desktop-1280", width: 1280, minTap: 44, mode: "expanded" },
  ]) {
    await client(recordResponsiveMeasurement).applyAction(
      {
        measurementId: `kokyaku-run-1:${vp.profileId}`,
        runId: "kokyaku-run-1",
        profileId: vp.profileId,
        scrollWidthPx: vp.width,
        viewportWidthPx: vp.width,
        hasHorizontalOverflow: false,
        minTapTargetPx: vp.minTap,
        textContrastRatio: 7.4,
        actionContrastRatio: 4.9,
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
      findingId: "kokyaku-finding-1",
      runId: "kokyaku-run-1",
      ruleId: "no-native-dialog",
      category: "security",
      severity: "error",
      viewportProfileId: "",
      filePath: "src/Contacts.tsx",
      lineNumber: 18,
      message: "Native confirm() found",
      evidence: "confirm('delete?')",
      remediation: "Use HTML dialog",
      status: "open",
    },
    { $returnEdits: true },
  );

  let triggerRegisterApp: (() => Promise<void>) | undefined;
  let triggerResolveFinding: (() => Promise<void>) | undefined;

  function EvalDashboard() {
    const concreteApps = useOsdkObjects(ItonamiUiApp);
    const interfaceApps = useOsdkObjects(EvaluableUiApp, { $includeAllBaseObjectProperties: true });
    const primaryApp = concreteApps.data?.find((a) => a.appId === "app-kokyaku");
    const surfaces = useLinks(primaryApp, "surfaces");
    const readiness = useOsdkFunction(evaluateAppUiuxReadiness, {
      params: { appId: "app-kokyaku" },
      dependsOn: [ItonamiUiApp, UiuxFinding],
    });
    const createAppAction = useOsdkAction(registerUiApp);
    const resolveAction = useOsdkAction(resolveUiuxFinding);

    triggerRegisterApp = async () => {
      const valid = await createAppAction.validateAction({
        appId: "app-new-reactive",
        repoSlug: "cloud-itonami/app-new-reactive",
        displayName: "Reactive App",
        uiStack: "osdk-react",
        osdkReactVersion: "2.95.0",
        score: 100,
        verdict: "pass",
        responsivePassed: true,
        evaluatedAt: "2026-12-10T04:10:00.000Z",
        commitSha: "aaa1111",
      });
      assert.equal(valid?.result, "VALID");
      await createAppAction.applyAction({
        appId: "app-new-reactive",
        repoSlug: "cloud-itonami/app-new-reactive",
        displayName: "Reactive App",
        uiStack: "osdk-react",
        osdkReactVersion: "2.95.0",
        score: 100,
        verdict: "pass",
        responsivePassed: true,
        evaluatedAt: "2026-12-10T04:10:00.000Z",
        commitSha: "aaa1111",
      });
    };

    triggerResolveFinding = async () => {
      await resolveAction.applyAction({
        objectToModifyParameter: "kokyaku-finding-1",
        actorKind: "human",
      });
    };

    const narrowedNames = (interfaceApps.data ?? []).map((item) => {
      const concrete = item.$as(ItonamiUiApp);
      return `${item.$objectType}:${concrete.displayName}`;
    });

    return React.createElement(
      "main",
      null,
      React.createElement(
        "div",
        { id: "concrete-count" },
        String(concreteApps.data?.length ?? 0),
      ),
      React.createElement(
        "div",
        { id: "interface-apps" },
        narrowedNames.sort().join("|"),
      ),
      React.createElement(
        "div",
        { id: "linked-surfaces" },
        (surfaces.links ?? []).map((s) => s.routePath).join(","),
      ),
      React.createElement(
        "div",
        { id: "readiness-state" },
        readiness.data
          ? `${readiness.data.verdict}:${readiness.data.openBlockingFindingsCount}:${String(readiness.data.readyForCertification)}`
          : "loading",
      ),
    );
  }

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          OsdkProvider,
          { client },
          React.createElement(EvalDashboard),
        ),
      );
    });

    await waitFor(() => {
      const count = container.querySelector("#concrete-count")?.textContent;
      const iface = container.querySelector("#interface-apps")?.textContent;
      const links = container.querySelector("#linked-surfaces")?.textContent;
      const ready = container.querySelector("#readiness-state")?.textContent;
      return count === "1" && iface === "ItonamiUiApp:Kokyaku CRM" && links === "/contacts" && ready === "fail:1:false";
    });

    // Apply registerUiApp via useOsdkAction -> reactive cache updates BOTH concrete and interface hooks!
    await act(async () => {
      await triggerRegisterApp!();
    });

    await waitFor(() => {
      const count = container.querySelector("#concrete-count")?.textContent;
      const iface = container.querySelector("#interface-apps")?.textContent;
      return count === "2" && iface === "ItonamiUiApp:Kokyaku CRM|ItonamiUiApp:Reactive App";
    });

    // Apply resolveUiuxFinding via useOsdkAction -> dependsOn:[UiuxFinding] reactively re-runs useOsdkFunction!
    await act(async () => {
      await triggerResolveFinding!();
    });

    await waitFor(() => {
      const ready = container.querySelector("#readiness-state")?.textContent;
      return ready === "pass:0:true";
    });

    assert.equal(container.querySelector("#concrete-count")?.textContent, "2");
    assert.equal(container.querySelector("#linked-surfaces")?.textContent, "/contacts");
    assert.equal(container.querySelector("#readiness-state")?.textContent, "pass:0:true");
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const handle of createdIntervals) clearInterval(handle);
    globalThis.setInterval = prevGlobals.setInterval;
    dom.window.close();
    Object.defineProperty(globalThis, "window", { value: prevGlobals.window, configurable: true, writable: true });
    Object.defineProperty(globalThis, "document", { value: prevGlobals.document, configurable: true, writable: true });
    Object.defineProperty(globalThis, "navigator", { value: prevGlobals.navigator, configurable: true, writable: true });
    Object.defineProperty(globalThis, "HTMLElement", { value: prevGlobals.HTMLElement, configurable: true, writable: true });
    Object.defineProperty(globalThis, "Node", { value: prevGlobals.Node, configurable: true, writable: true });
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevGlobals.IS_REACT_ACT_ENVIRONMENT;
  }
});
