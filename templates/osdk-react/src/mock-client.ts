import { createClient } from "@osdk/client";
import { createReview, TemplateReview } from "../ontology/sdk/index";

const origin = "https://offline.invalid";
const ontology = "ri.ontology.mock.ontology.itonami-template";
const actionName = createReview.unsanitizedApiName ?? createReview.apiName;
const ontologyPath = "/api/v2/ontologies/" + ontology;

export function createMockClient(onApply?: (summary: string) => void) {
  const applied = new Set<string>();
  const mockFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== origin) throw new Error("Unexpected mock origin");

    if (request.method === "GET" && url.pathname === ontologyPath + "/actionTypes/" + actionName) {
      return Response.json({
        apiName: actionName,
        rid: "ri.action.create-review",
        operations: [{ type: "createObject", objectTypeApiName: TemplateReview.apiName }],
        parameters: {
          reviewId: { dataType: { type: "string" }, required: true },
          summary: { dataType: { type: "string" }, required: true },
        },
      });
    }
    if (request.method !== "POST" || url.pathname !== ontologyPath + "/actions/" + actionName + "/apply") {
      throw new Error("Unexpected mock OSDK request");
    }

    const { parameters, options } = await request.json();
    const mode = options?.mode;
    if (mode !== "VALIDATE_ONLY" && mode !== "VALIDATE_AND_EXECUTE") {
      throw new Error("Unknown mock action mode");
    }
    const { reviewId, summary } = parameters ?? {};
    const valid = typeof reviewId === "string" && reviewId.length > 0
      && typeof summary === "string" && summary.trim().length > 0 && summary.length <= 180
      && !applied.has(reviewId);
    if (valid && mode === "VALIDATE_AND_EXECUTE") {
      applied.add(reviewId);
      onApply?.(summary);
    }
    return Response.json({ validation: { result: valid ? "VALID" : "INVALID", submissionCriteria: [], parameters: {} } });
  };

  return createClient(origin, ontology, async () => "", undefined, mockFetch);
}
