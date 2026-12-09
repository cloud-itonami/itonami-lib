import {
  createActionAuditLog,
  createActionPipeline,
  type ActionActorInput,
  type ActionApprovalHandler,
  type ActionAuditLog,
  type ActionPipeline,
} from "@itonami/series-app/action";
import { VIRTUAL_ORIGIN, type InProcessFoundryHost, type Json } from "./in-process-foundry.ts";

export interface FoundryActionRequest {
  actor: ActionActorInput;
  op: string;
  args: Json;
  returnEdits?: boolean;
}

export interface FoundryActionPathConfig {
  host: InProcessFoundryHost;
  approve?: ActionApprovalHandler | null;
  auditLog?: ActionAuditLog;
  now?: () => string;
}

/**
 * Shared dry-run / approval / append-only audit action path backed by an
 * on-device InProcessFoundryHost. Dry run executes Foundry's VALIDATE_ONLY mode
 * (zero state change); approval is fail-closed; denied approvals never execute
 * VALIDATE_AND_EXECUTE and leave commitSeq and sealed entries untouched.
 */
export function createFoundryActionPath({
  host,
  approve = null,
  auditLog = createActionAuditLog(),
  now = () => new Date().toISOString(),
}: FoundryActionPathConfig): ActionPipeline<FoundryActionRequest, Json, Json> {
  const actionUrl = (op: string) =>
    `${VIRTUAL_ORIGIN}/api/v2/ontologies/${encodeURIComponent(host.model.rid)}/actions/${encodeURIComponent(op)}/apply`;

  return createActionPipeline<FoundryActionRequest, Json, Json>({
    auditLog,
    now,
    approve,
    getOp: (request) => (typeof request?.op === "string" ? request.op : null),
    getActor: (request) => request?.actor ?? null,
    getArgs: (request) => request?.args ?? null,
    async validate(request) {
      const actorKind = typeof request?.actor === "object" && request.actor !== null ? request.actor.kind : null;
      if (actorKind !== "human" && actorKind !== "agent") {
        return { valid: false, reason: "INVALID_ACTOR_KIND", field: "actor.kind" };
      }
      if (typeof request?.op !== "string" || request.op.length === 0) {
        return { valid: false, reason: "INVALID_OPERATION", field: "op" };
      }
      if (!request.args || typeof request.args !== "object" || Array.isArray(request.args)) {
        return { valid: false, reason: "INVALID_ARGS", field: "args" };
      }
      const res = await host.fetchFn(actionUrl(request.op), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ parameters: request.args, options: { mode: "VALIDATE_ONLY" } }),
      });
      const body = (await res.json()) as Json;
      if (!res.ok) {
        return {
          valid: false,
          reason: String(body?.errorName ?? body?.errorCode ?? `HTTP_${res.status}`),
          field: "op",
          meta: { status: res.status },
        };
      }
      if (body?.validation?.result !== "VALID") {
        return {
          valid: false,
          reason: "INVALID_PARAMETERS",
          field: "args",
          meta: { validation: body?.validation ?? null },
        };
      }
      return {
        valid: true,
        preview: body.validation,
        meta: { route: "foundry-in-process", ontologyRid: host.model.rid },
      };
    },
    async apply(request) {
      const res = await host.fetchFn(actionUrl(request.op), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          parameters: request.args,
          options: {
            mode: "VALIDATE_AND_EXECUTE",
            ...(request.returnEdits !== false ? { returnEdits: "ALL" } : {}),
          },
        }),
      });
      const body = (await res.json()) as Json;
      if (!res.ok) {
        throw new Error(String(body?.message ?? body?.errorName ?? `HTTP_${res.status}`));
      }
      return body;
    },
    summarizeResult(body) {
      const edits = body?.edits;
      if (edits && typeof edits === "object") {
        return {
          addedObjectCount: edits.addedObjectCount ?? 0,
          modifiedObjectsCount: edits.modifiedObjectsCount ?? 0,
        };
      }
      return {};
    },
  });
}
