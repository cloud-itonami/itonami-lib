import { createClient, type Client } from "@osdk/client";
import {
  registerUiuxRule,
  registerViewportProfile,
} from "../../.generated/uiux-eval-sdk/index.js";
import { UIUX_EVAL_ONTOLOGY_IR_JSON } from "../../.generated/uiux-eval-sdk/ontology-ir.js";
import {
  InProcessFoundryHost,
  VIRTUAL_ORIGIN,
  assertNoPlaintextPiiEgress,
  loadOntologyModel,
  ontologyRidOf,
  parseOntologyIr,
  type ActionValidator,
  type ParsedModel,
} from "../osdk-host/in-process-foundry.ts";
import { CANONICAL_UIUX_RULES, STANDARD_VIEWPORT_PROFILES } from "./catalog.ts";
import { computeAppUiuxReadiness, createUiuxEvalQueryHandlers } from "./queries.ts";

export const UIUX_EVAL_ONTOLOGY_ID = "itonami-uiux-eval";
export const UIUX_EVAL_ONTOLOGY_RID = ontologyRidOf(UIUX_EVAL_ONTOLOGY_ID);

export interface CreateUiuxEvalHostOptions {
  /** Pre-parsed model or raw ontology IR JSON text (for WebView/browser usage). */
  model?: ParsedModel;
  ontologyIrJson?: string;
  /** Override path to the compiled uiux-eval-ontology.json file. */
  ontologyPath?: string | URL;
  /** Sealed-only PII guard. Defaults to assertNoPlaintextPiiEgress; pass null to disable. */
  guard?: ((payload: unknown, path: string) => void) | null;
  storeId?: string;
  appScope?: string;
  keyBytes?: Uint8Array;
}

export function createUiuxEvalActionValidators(): Record<string, ActionValidator> {
  return {
    "waive-uiux-finding": ({ values }) => {
      const reason = typeof values.waiverReason === "string" ? values.waiverReason.trim() : "";
      const actorKind = typeof values.actorKind === "string" ? values.actorKind : "";
      const parameterErrors: Record<string, Array<{ type: string; reason?: string }>> = {};
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      if (reason.length === 0) {
        parameterErrors.waiverReason = [{ type: "nonEmptyString", reason: "waiverReason must be non-empty" }];
        submissionCriteria.push({
          configuredFailureMessage: "Waiving a UIUX finding requires a non-empty waiverReason.",
          result: "INVALID",
        });
      }
      if (actorKind !== "human" && actorKind !== "agent") {
        parameterErrors.actorKind = [{ type: "oneOf", reason: "actorKind must be 'human' or 'agent'" }];
        submissionCriteria.push({
          configuredFailureMessage: "Waiving a UIUX finding requires actorKind to be 'human' or 'agent'.",
          result: "INVALID",
        });
      }
      if (submissionCriteria.length > 0) {
        return { valid: false, parameterErrors, submissionCriteria };
      }
      return { valid: true };
    },
    "certify-app-uiux": ({ values, host }) => {
      const appId = typeof values.objectToModifyParameter === "string" ? values.objectToModifyParameter : "";
      if (!appId) {
        return {
          valid: false,
          submissionCriteria: [
            { configuredFailureMessage: "A registered ItonamiUiApp is required for certification.", result: "INVALID" },
          ],
        };
      }
      const readiness = computeAppUiuxReadiness(host, appId);
      const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
      if (!readiness.latestRunId) {
        submissionCriteria.push({
          configuredFailureMessage: `App ${appId} has no recorded evaluation run.`,
          result: "INVALID",
        });
      }
      if (readiness.openBlockingFindingsCount > 0) {
        submissionCriteria.push({
          configuredFailureMessage: `App ${appId} has ${readiness.openBlockingFindingsCount} open blocking error finding(s).`,
          result: "INVALID",
        });
      }
      if (!readiness.compactPassed || !readiness.expandedPassed || !readiness.compactAndExpandedCovered) {
        submissionCriteria.push({
          configuredFailureMessage: `App ${appId} has not passed both compact and expanded responsive viewport checks.`,
          result: "INVALID",
        });
      }
      if (submissionCriteria.length > 0) {
        return { valid: false, submissionCriteria };
      }
      return { valid: true };
    },
  };
}

let cachedModel: ParsedModel | undefined;

export async function loadUiuxEvalOntologyModel(ontologyPath?: string | URL): Promise<ParsedModel> {
  if (ontologyPath) {
    return loadOntologyModel(ontologyPath, {
      id: UIUX_EVAL_ONTOLOGY_ID,
      displayName: "Itonami Responsive & UIUX Evaluation",
      description: "Canonical cross-app Responsive and UIUX Evaluation ontology.",
    });
  }
  if (!cachedModel) {
    cachedModel = parseOntologyIr(UIUX_EVAL_ONTOLOGY_IR_JSON, {
      id: UIUX_EVAL_ONTOLOGY_ID,
      displayName: "Itonami Responsive & UIUX Evaluation",
      description: "Canonical cross-app Responsive and UIUX Evaluation ontology.",
    });
  }
  return cachedModel;
}

export async function createUiuxEvalHost(options: CreateUiuxEvalHostOptions = {}): Promise<InProcessFoundryHost> {
  const model = options.model
    ?? (options.ontologyIrJson
      ? parseOntologyIr(options.ontologyIrJson, {
        id: UIUX_EVAL_ONTOLOGY_ID,
        displayName: "Itonami Responsive & UIUX Evaluation",
        description: "Canonical cross-app Responsive and UIUX Evaluation ontology.",
      })
      : await loadUiuxEvalOntologyModel(options.ontologyPath));

  return new InProcessFoundryHost({
    model,
    guard: options.guard === null ? undefined : (options.guard ?? assertNoPlaintextPiiEgress),
    queries: createUiuxEvalQueryHandlers(),
    actionValidators: createUiuxEvalActionValidators(),
    appScope: options.appScope ?? "app-itonami-uiux-eval",
    storeId: options.storeId ?? "itonami-uiux-eval-store",
    keyBytes: options.keyBytes,
  });
}

export async function createUiuxEvalClient(options: CreateUiuxEvalHostOptions = {}): Promise<{
  host: InProcessFoundryHost;
  client: Client;
}> {
  const host = await createUiuxEvalHost(options);
  const client = createClient(
    VIRTUAL_ORIGIN,
    host.model.rid,
    async () => "in-process",
    { logger: undefined } as never,
    host.fetchFn,
  );
  return { host, client };
}

/**
 * Populate standard ViewportProfile and UiuxRule catalog objects using official OSDK Actions
 * (VALIDATE_ONLY -> VALIDATE_AND_EXECUTE).
 */
export async function seedCanonicalCatalog(client: Client): Promise<{
  profilesSeeded: number;
  rulesSeeded: number;
}> {
  for (const profile of STANDARD_VIEWPORT_PROFILES) {
    const { profileId, ...rest } = profile;
    const params = {
      objectToCreateOrModifyParameter: profileId,
      ...rest,
    };
    const validation = await client(registerViewportProfile).applyAction(params, { $validateOnly: true });
    if (validation.result !== "VALID") {
      throw new Error(`ViewportProfile ${profile.profileId} failed VALIDATE_ONLY: ${JSON.stringify(validation)}`);
    }
    await client(registerViewportProfile).applyAction(params, { $returnEdits: true });
  }

  for (const rule of CANONICAL_UIUX_RULES) {
    const { ruleId, ...rest } = rule;
    const params = {
      objectToCreateOrModifyParameter: ruleId,
      ...rest,
    };
    const validation = await client(registerUiuxRule).applyAction(params, { $validateOnly: true });
    if (validation.result !== "VALID") {
      throw new Error(`UiuxRule ${rule.ruleId} failed VALIDATE_ONLY: ${JSON.stringify(validation)}`);
    }
    await client(registerUiuxRule).applyAction(params, { $returnEdits: true });
  }

  return {
    profilesSeeded: STANDARD_VIEWPORT_PROFILES.length,
    rulesSeeded: CANONICAL_UIUX_RULES.length,
  };
}
