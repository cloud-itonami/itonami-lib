// Shared action path (AWAI-4380): dry-run validation (no state change),
// app-level approval gate (fail-closed, distinct from Kotoba operation
// consent), and an append-only audit record of every decision (actor, op,
// argsSha256, result).
//
// Zero imports and no Node or Web API globals required: runs identically in
// Node, browsers, Tauri WebViews, and the restricted-wasm-v1 guest sandbox
// (build.ts inlines this file before view.js).

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function encodeUtf8Bytes(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xd800 && code <= 0xdfff) {
      code = 0xfffd;
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/** Synchronous FIPS 180-4 SHA-256 hex digest (64 lowercase hex characters). */
export function sha256Hex(input) {
  const msg = typeof input === "string" ? encodeUtf8Bytes(input) : input instanceof Uint8Array ? input : encodeUtf8Bytes(String(input));
  const bitLen = msg.length * 8;
  const padded = new Uint8Array(((msg.length + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 2 ** 32));
  view.setUint32(padded.length - 4, bitLen >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + 4 * i);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(4 * i, h[i]);
  return bytesToHex(out);
}

/** Deterministic JSON encoding with sorted object keys for stable args hashing. */
export function canonicalJson(value) {
  if (value === undefined || value === null) return "null";
  if (typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null";
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (value instanceof Uint8Array) return JSON.stringify({ $bytes: bytesToHex(value) });
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  if (typeof value === "object") {
    if (typeof value.toJSON === "function") return canonicalJson(value.toJSON());
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      if (value[key] === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    }
    return `{${parts.join(",")}}`;
  }
  return "null";
}

/** SHA-256 hex digest of canonicalized action arguments. */
export function hashActionArgs(args) {
  return sha256Hex(canonicalJson(args));
}

function freezeActor(actor) {
  if (typeof actor === "string") return Object.freeze({ kind: actor });
  if (actor && typeof actor === "object" && !Array.isArray(actor)) {
    const out = { kind: typeof actor.kind === "string" ? actor.kind : null };
    if (typeof actor.id === "string" && actor.id.length > 0) out.id = actor.id;
    return Object.freeze(out);
  }
  return Object.freeze({ kind: null });
}

function normalizeApprovalDecision(raw, decidedAt) {
  if (raw === true) {
    return Object.freeze({ approved: true, decision: "approved", approver: null, reason: null, decidedAt });
  }
  if (raw && typeof raw === "object" && raw.approved === true) {
    return Object.freeze({
      approved: true,
      decision: "approved",
      approver: typeof raw.approver === "string" ? raw.approver : null,
      reason: typeof raw.reason === "string" ? raw.reason : null,
      decidedAt,
    });
  }
  const reason = raw && typeof raw === "object" && typeof raw.reason === "string" && raw.reason
    ? raw.reason
    : "ACTION_DENIED";
  const approver = raw && typeof raw === "object" && typeof raw.approver === "string" ? raw.approver : null;
  return Object.freeze({ approved: false, decision: "denied", approver, reason, decidedAt });
}

function normalizeValidation(raw) {
  if (raw && typeof raw === "object" && raw.valid === true) {
    return {
      valid: true,
      preview: Object.hasOwn(raw, "preview") ? raw.preview : null,
      meta: raw.meta && typeof raw.meta === "object" ? raw.meta : null,
      reason: null,
      field: null,
    };
  }
  return {
    valid: false,
    preview: null,
    meta: raw && typeof raw === "object" && raw.meta && typeof raw.meta === "object" ? raw.meta : null,
    reason: raw && typeof raw === "object" && typeof raw.reason === "string" && raw.reason ? raw.reason : "VALIDATION_FAILED",
    field: raw && typeof raw === "object" && typeof raw.field === "string" ? raw.field : null,
  };
}

/** Error thrown when a strict action pipeline rejects or denies an operation. */
export class ActionPathError extends Error {
  constructor(audit, message) {
    super(message ?? audit?.reason ?? audit?.outcome ?? "ACTION_REJECTED");
    this.name = "ActionPathError";
    this.code = audit?.reason ?? audit?.outcome ?? "ACTION_REJECTED";
    this.audit = audit;
  }
}

/**
 * Append-only in-memory audit log. Recorded entries are frozen and cannot be
 * removed or altered; read() returns a fresh copy of the array.
 */
export function createActionAuditLog({ now = () => new Date().toISOString(), onAppend = null } = {}) {
  const entries = [];
  return Object.freeze({
    append(record) {
      const entry = Object.freeze({
        seq: entries.length + 1,
        timestamp: typeof record.timestamp === "string" ? record.timestamp : now(),
        ...record,
      });
      entries.push(entry);
      if (typeof onAppend === "function") onAppend(entry);
      return entry;
    },
    read() {
      return entries.slice();
    },
    size() {
      return entries.length;
    },
  });
}

function isPromiseLike(value) {
  return value !== null && (typeof value === "object" || typeof value === "function") && typeof value.then === "function";
}

/**
 * One shared action path combining:
 *   1. Dry run (validate only, no state change, no side effect),
 *   2. App-level approval step (fail-closed when omitted or denied),
 *   3. Append-only audit record of the decision (actor, op, argsSha256, result).
 */
export function createActionPipeline(config = {}) {
  const {
    validate,
    approve = null,
    apply,
    auditLog = createActionAuditLog(),
    now = () => new Date().toISOString(),
    getOp = (request) => (typeof request?.op === "string" ? request.op : null),
    getActor = (request) => request?.actor ?? null,
    getArgs = (request) => (Object.hasOwn(request ?? {}, "args") ? request.args : Object.hasOwn(request ?? {}, "params") ? request.params : Object.hasOwn(request ?? {}, "payload") ? request.payload : null),
    formatAudit = null,
    summarizeResult = null,
    throwOnError = false,
  } = config;

  if (typeof validate !== "function") throw new TypeError("createActionPipeline requires a validate function");
  if (typeof apply !== "function") throw new TypeError("createActionPipeline requires an apply function");

  function prepare(request) {
    const op = getOp(request);
    const actor = freezeActor(getActor(request));
    const args = getArgs(request);
    const argsSha256 = hashActionArgs(args);
    return { op, actor, args, argsSha256 };
  }

  function recordAudit(base, details) {
    const extra = typeof formatAudit === "function" ? formatAudit(base, details) : null;
    const entry = extra && typeof extra === "object" ? { ...base, ...extra } : base;
    return auditLog.append(entry);
  }

  function buildResultSummary(status, ok, sent, extra = {}) {
    return Object.freeze({ ok, status, sent, ...extra });
  }

  function finishDryRun(ctx, validation, options, request) {
    const recordIt = options?.recordAudit !== false;
    const status = validation.valid ? "dry-run" : "rejected";
    const resultSummary = buildResultSummary(status, validation.valid, false, {
      valid: validation.valid,
      ...(validation.reason ? { reason: validation.reason } : {}),
      ...(validation.field ? { field: validation.field } : {}),
    });
    const base = {
      timestamp: now(),
      actor: ctx.actor,
      op: ctx.op,
      argsSha256: ctx.argsSha256,
      mode: "dry-run",
      decision: validation.valid ? "dry-run" : "rejected",
      approved: null,
      approval: null,
      outcome: status,
      reason: validation.reason,
      field: validation.field,
      result: resultSummary,
    };
    const audit = recordIt ? recordAudit(base, { request, validation, approval: null, result: null, error: null }) : Object.freeze(base);
    return {
      ok: validation.valid,
      status,
      dryRun: true,
      valid: validation.valid,
      approved: null,
      sent: false,
      op: ctx.op,
      actor: ctx.actor,
      argsSha256: ctx.argsSha256,
      preview: validation.preview,
      reason: validation.reason,
      field: validation.field,
      result: validation.preview,
      audit,
    };
  }

  function finishRejected(ctx, validation, options, request) {
    const resultSummary = buildResultSummary("rejected", false, false, {
      valid: false,
      reason: validation.reason,
      ...(validation.field ? { field: validation.field } : {}),
    });
    const audit = recordAudit({
      timestamp: now(),
      actor: ctx.actor,
      op: ctx.op,
      argsSha256: ctx.argsSha256,
      mode: "execute",
      decision: "rejected",
      approved: null,
      approval: null,
      outcome: "rejected",
      reason: validation.reason,
      field: validation.field,
      result: resultSummary,
    }, { request, validation, approval: null, result: null, error: null });
    const shouldThrow = options?.throwOnError ?? throwOnError;
    if (shouldThrow) throw new ActionPathError(audit);
    return {
      ok: false,
      status: "rejected",
      dryRun: false,
      valid: false,
      approved: null,
      sent: false,
      op: ctx.op,
      actor: ctx.actor,
      argsSha256: ctx.argsSha256,
      preview: null,
      reason: validation.reason,
      field: validation.field,
      result: null,
      audit,
    };
  }

  function finishDenied(ctx, validation, approval, options, request) {
    const resultSummary = buildResultSummary("denied", false, false, { reason: approval.reason });
    const audit = recordAudit({
      timestamp: now(),
      actor: ctx.actor,
      op: ctx.op,
      argsSha256: ctx.argsSha256,
      mode: "execute",
      decision: "denied",
      approved: false,
      approval,
      outcome: "denied",
      reason: approval.reason,
      field: null,
      result: resultSummary,
    }, { request, validation, approval, result: null, error: null });
    const shouldThrow = options?.throwOnError ?? throwOnError;
    if (shouldThrow) throw new ActionPathError(audit);
    return {
      ok: false,
      status: "denied",
      dryRun: false,
      valid: true,
      approved: false,
      sent: false,
      op: ctx.op,
      actor: ctx.actor,
      argsSha256: ctx.argsSha256,
      preview: validation.preview,
      reason: approval.reason,
      field: null,
      result: null,
      audit,
    };
  }

  function finishApplied(ctx, validation, approval, appliedResult, request) {
    const extra = typeof summarizeResult === "function" ? summarizeResult(appliedResult) : null;
    const resultSummary = buildResultSummary("applied", true, true, extra && typeof extra === "object" ? extra : {});
    const audit = recordAudit({
      timestamp: now(),
      actor: ctx.actor,
      op: ctx.op,
      argsSha256: ctx.argsSha256,
      mode: "execute",
      decision: "approved",
      approved: true,
      approval,
      outcome: "applied",
      reason: null,
      field: null,
      result: resultSummary,
    }, { request, validation, approval, result: appliedResult, error: null });
    return {
      ok: true,
      status: "applied",
      dryRun: false,
      valid: true,
      approved: true,
      sent: true,
      op: ctx.op,
      actor: ctx.actor,
      argsSha256: ctx.argsSha256,
      preview: validation.preview,
      reason: null,
      field: null,
      result: appliedResult,
      audit,
    };
  }

  function finishFailed(ctx, validation, approval, error, request) {
    const reason = String(error?.code ?? error?.message ?? error ?? "ACTION_FAILED");
    const resultSummary = buildResultSummary("failed", false, true, { reason });
    const audit = recordAudit({
      timestamp: now(),
      actor: ctx.actor,
      op: ctx.op,
      argsSha256: ctx.argsSha256,
      mode: "execute",
      decision: "approved",
      approved: true,
      approval,
      outcome: "failed",
      reason,
      field: null,
      result: resultSummary,
    }, { request, validation, approval, result: null, error });
    if (error && typeof error === "object" && !Object.hasOwn(error, "audit")) {
      try {
        error.audit = audit;
      } catch {
        // Frozen or non-extensible error object; keep throwing it unchanged.
      }
    }
    throw error;
  }

  function dryRunSync(request, options = {}) {
    const ctx = prepare(request);
    let rawValidation;
    try {
      rawValidation = validate(request, { dryRun: true, ...ctx });
    } catch (error) {
      rawValidation = { valid: false, reason: String(error?.code ?? error?.message ?? "VALIDATION_ERROR") };
    }
    if (isPromiseLike(rawValidation)) throw new TypeError("dryRunSync does not accept an async validate handler; use dryRun()");
    return finishDryRun(ctx, normalizeValidation(rawValidation), options, request);
  }

  async function dryRun(request, options = {}) {
    const ctx = prepare(request);
    let rawValidation;
    try {
      rawValidation = await validate(request, { dryRun: true, ...ctx });
    } catch (error) {
      rawValidation = { valid: false, reason: String(error?.code ?? error?.message ?? "VALIDATION_ERROR") };
    }
    return finishDryRun(ctx, normalizeValidation(rawValidation), options, request);
  }

  function executeSync(request, options = {}) {
    if (options?.dryRun === true) return dryRunSync(request, options);
    const ctx = prepare(request);
    let rawValidation;
    try {
      rawValidation = validate(request, { dryRun: true, ...ctx });
    } catch (error) {
      rawValidation = { valid: false, reason: String(error?.code ?? error?.message ?? "VALIDATION_ERROR") };
    }
    if (isPromiseLike(rawValidation)) throw new TypeError("executeSync does not accept an async validate handler; use execute()");
    const validation = normalizeValidation(rawValidation);
    if (!validation.valid) return finishRejected(ctx, validation, options, request);

    const approverFn = options?.approve !== undefined ? options.approve : approve;
    let rawDecision;
    if (typeof approverFn !== "function") {
      rawDecision = { approved: false, reason: "APPROVAL_REQUIRED" };
    } else {
      try {
        rawDecision = approverFn({
          op: ctx.op,
          actor: ctx.actor,
          args: ctx.args,
          argsSha256: ctx.argsSha256,
          preview: validation.preview,
          meta: validation.meta,
          dryRun: validation,
        });
      } catch (error) {
        rawDecision = { approved: false, reason: String(error?.code ?? error?.message ?? "APPROVAL_ERROR") };
      }
    }
    if (isPromiseLike(rawDecision)) throw new TypeError("executeSync does not accept an async approve handler; use execute()");
    const approval = normalizeApprovalDecision(rawDecision, now());
    if (!approval.approved) return finishDenied(ctx, validation, approval, options, request);

    let appliedResult;
    try {
      appliedResult = apply(request, { ...ctx, validation, approval, options });
    } catch (error) {
      finishFailed(ctx, validation, approval, error, request);
    }
    if (isPromiseLike(appliedResult)) throw new TypeError("executeSync does not accept an async apply handler; use execute()");
    return finishApplied(ctx, validation, approval, appliedResult, request);
  }

  async function execute(request, options = {}) {
    if (options?.dryRun === true) return dryRun(request, options);
    const ctx = prepare(request);
    let rawValidation;
    try {
      rawValidation = await validate(request, { dryRun: true, ...ctx });
    } catch (error) {
      rawValidation = { valid: false, reason: String(error?.code ?? error?.message ?? "VALIDATION_ERROR") };
    }
    const validation = normalizeValidation(rawValidation);
    if (!validation.valid) return finishRejected(ctx, validation, options, request);

    const approverFn = options?.approve !== undefined ? options.approve : approve;
    let rawDecision;
    if (typeof approverFn !== "function") {
      rawDecision = { approved: false, reason: "APPROVAL_REQUIRED" };
    } else {
      try {
        rawDecision = await approverFn({
          op: ctx.op,
          actor: ctx.actor,
          args: ctx.args,
          argsSha256: ctx.argsSha256,
          preview: validation.preview,
          meta: validation.meta,
          dryRun: validation,
        });
      } catch (error) {
        rawDecision = { approved: false, reason: String(error?.code ?? error?.message ?? "APPROVAL_ERROR") };
      }
    }
    const approval = normalizeApprovalDecision(rawDecision, now());
    if (!approval.approved) return finishDenied(ctx, validation, approval, options, request);

    let appliedResult;
    try {
      appliedResult = await apply(request, { ...ctx, validation, approval, options });
    } catch (error) {
      finishFailed(ctx, validation, approval, error, request);
    }
    return finishApplied(ctx, validation, approval, appliedResult, request);
  }

  return Object.freeze({
    dryRun,
    dryRunSync,
    execute,
    executeSync,
    readAudit: () => auditLog.read(),
    auditLog,
  });
}

function validSelector(selector) {
  return selector !== null
    && typeof selector === "object"
    && !Array.isArray(selector)
    && typeof selector.capability === "string" && selector.capability.length > 0
    && typeof selector.service === "string" && selector.service.length > 0
    && typeof selector.operation === "string" && selector.operation.length > 0;
}

/**
 * Host-side shared action path wrapping a canonical Kotoba broker.
 * Approval here is the app's own fail-closed decision record; Kotoba operation
 * consent remains untouched inside the canonical broker. A denied approval
 * never calls broker.invoke() and sends nothing.
 */
export function createBrokerActionPath({
  descriptor,
  broker,
  approve = null,
  auditLog = createActionAuditLog(),
  now = () => new Date().toISOString(),
  validate: extraValidate = null,
} = {}) {
  if (!broker || typeof broker.invoke !== "function") {
    throw new TypeError("createBrokerActionPath requires a broker with invoke()");
  }
  const operations = Array.isArray(descriptor?.operations) ? descriptor.operations : [];

  return createActionPipeline({
    auditLog,
    now,
    approve,
    getOp(request) {
      if (typeof request?.op === "string" && request.op.length > 0) return request.op;
      if (validSelector(request?.selector)) {
        return `${request.selector.capability}:${request.selector.service}/${request.selector.operation}`;
      }
      return null;
    },
    getArgs(request) {
      return {
        selector: request?.selector ?? null,
        payload: request?.payload ?? null,
        ...(Object.hasOwn(request ?? {}, "args") ? { args: request.args } : {}),
      };
    },
    async validate(request) {
      const actorKind = request?.actor?.kind;
      if (actorKind !== "human" && actorKind !== "agent") {
        return { valid: false, reason: "INVALID_ACTOR_KIND", field: "actor.kind" };
      }
      if (!validSelector(request?.selector)) {
        return { valid: false, reason: "INVALID_SELECTOR", field: "selector" };
      }
      const { capability, service, operation } = request.selector;
      const declared = operations.find(
        (entry) => entry?.capability === capability && entry?.service === service && entry?.operation === operation,
      );
      if (!declared) {
        return { valid: false, reason: "UNDECLARED_OPERATION", field: "selector" };
      }
      const payload = request?.payload;
      if (payload !== undefined && (payload === null || typeof payload !== "object" || Array.isArray(payload))) {
        return { valid: false, reason: "INVALID_PAYLOAD", field: "payload" };
      }
      const declaredMethod = declared?.endpoint?.method;
      const requestedMethod = payload?.init?.method;
      if (typeof declaredMethod === "string" && typeof requestedMethod === "string"
          && requestedMethod.toUpperCase() !== declaredMethod.toUpperCase()) {
        return { valid: false, reason: "METHOD_MISMATCH", field: "payload.init.method" };
      }
      if (typeof extraValidate === "function") {
        const extra = await extraValidate(request, declared);
        if (!extra || extra.valid !== true) return extra;
      }
      return {
        valid: true,
        preview: Object.freeze({
          capability,
          service,
          operation,
          endpoint: declared.endpoint ?? null,
        }),
        meta: {
          route: "broker",
          capability,
          service,
          operation,
        },
      };
    },
    apply(request) {
      return broker.invoke(request.selector, request.payload, request.options);
    },
    summarizeResult(value) {
      if (value && typeof value === "object" && typeof value.status === "number") {
        return { httpStatus: value.status };
      }
      return {};
    },
  });
}
