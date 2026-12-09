export type ActionActor = {
  readonly kind: string | null;
  readonly id?: string;
};

export type ActionActorInput =
  | string
  | {
      kind?: string | null;
      id?: string;
    }
  | null
  | undefined;

export type ActionValidationResult<TPreview = unknown, TMeta extends Record<string, unknown> = Record<string, unknown>> =
  | {
      valid: true;
      preview?: TPreview;
      meta?: TMeta;
    }
  | {
      valid: false;
      reason: string;
      field?: string | null;
      meta?: TMeta;
    };

export type ActionApprovalInput =
  | boolean
  | {
      approved: boolean;
      approver?: string | null;
      reason?: string | null;
    };

export type ActionApprovalRecord = Readonly<{
  approved: boolean;
  decision: "approved" | "denied";
  approver: string | null;
  reason: string | null;
  decidedAt: string;
}>;

export type ActionResultSummary = Readonly<{
  ok: boolean;
  status: "dry-run" | "applied" | "denied" | "rejected" | "failed";
  sent: boolean;
  valid?: boolean;
  reason?: string;
  field?: string;
  httpStatus?: number;
  [key: string]: unknown;
}>;

export type ActionAuditEntry = Readonly<{
  seq: number;
  timestamp: string;
  actor: ActionActor;
  op: string | null;
  argsSha256: string;
  mode: "dry-run" | "execute";
  decision: "dry-run" | "approved" | "denied" | "rejected";
  approved: boolean | null;
  approval: ActionApprovalRecord | null;
  outcome: "dry-run" | "applied" | "denied" | "rejected" | "failed";
  reason: string | null;
  field: string | null;
  result: ActionResultSummary;
  [key: string]: unknown;
}>;

export interface ActionAuditLog {
  readonly append: (record: Omit<ActionAuditEntry, "seq" | "timestamp"> & { timestamp?: string }) => ActionAuditEntry;
  readonly read: () => ActionAuditEntry[];
  readonly size: () => number;
}

export interface ActionApprovalContext<TPreview = unknown, TMeta extends Record<string, unknown> = Record<string, unknown>> {
  op: string | null;
  actor: ActionActor;
  args: unknown;
  argsSha256: string;
  preview: TPreview | null;
  meta: TMeta | null;
  dryRun: {
    valid: true;
    preview: TPreview | null;
    meta: TMeta | null;
    reason: null;
    field: null;
  };
}

export type ActionApprovalHandler<TPreview = unknown, TMeta extends Record<string, unknown> = Record<string, unknown>> = (
  context: ActionApprovalContext<TPreview, TMeta>,
) => ActionApprovalInput | Promise<ActionApprovalInput>;

export interface ActionExecutionOptions<TPreview = unknown, TMeta extends Record<string, unknown> = Record<string, unknown>> {
  dryRun?: boolean;
  recordAudit?: boolean;
  approve?: ActionApprovalHandler<TPreview, TMeta> | null;
  throwOnError?: boolean;
}

export interface ActionOutcome<TResult = unknown, TPreview = unknown> {
  ok: boolean;
  status: "dry-run" | "applied" | "denied" | "rejected" | "failed";
  dryRun: boolean;
  valid: boolean;
  approved: boolean | null;
  sent: boolean;
  op: string | null;
  actor: ActionActor;
  argsSha256: string;
  preview: TPreview | null;
  reason: string | null;
  field: string | null;
  result: TResult | TPreview | null;
  audit: ActionAuditEntry;
}

export interface ActionPipelineConfig<
  TRequest = Record<string, unknown>,
  TResult = unknown,
  TPreview = unknown,
  TMeta extends Record<string, unknown> = Record<string, unknown>,
> {
  validate: (
    request: TRequest,
    context: { dryRun: true; op: string | null; actor: ActionActor; args: unknown; argsSha256: string },
  ) => ActionValidationResult<TPreview, TMeta> | Promise<ActionValidationResult<TPreview, TMeta>>;
  approve?: ActionApprovalHandler<TPreview, TMeta> | null;
  apply: (
    request: TRequest,
    context: {
      op: string | null;
      actor: ActionActor;
      args: unknown;
      argsSha256: string;
      validation: { valid: true; preview: TPreview | null; meta: TMeta | null; reason: null; field: null };
      approval: ActionApprovalRecord;
      options: ActionExecutionOptions<TPreview, TMeta>;
    },
  ) => TResult | Promise<TResult>;
  auditLog?: ActionAuditLog;
  now?: () => string;
  getOp?: (request: TRequest) => string | null;
  getActor?: (request: TRequest) => ActionActorInput;
  getArgs?: (request: TRequest) => unknown;
  formatAudit?: (
    base: Record<string, unknown>,
    details: {
      request: TRequest;
      validation: { valid: boolean; preview: TPreview | null; meta: TMeta | null; reason: string | null; field: string | null };
      approval: ActionApprovalRecord | null;
      result: TResult | null;
      error: unknown;
    },
  ) => Record<string, unknown> | null;
  summarizeResult?: (result: TResult) => Record<string, unknown> | null;
  throwOnError?: boolean;
}

export interface ActionPipeline<
  TRequest = Record<string, unknown>,
  TResult = unknown,
  TPreview = unknown,
  TMeta extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly dryRun: (
    request: TRequest,
    options?: Pick<ActionExecutionOptions<TPreview, TMeta>, "recordAudit">,
  ) => Promise<ActionOutcome<TResult, TPreview>>;
  readonly dryRunSync: (
    request: TRequest,
    options?: Pick<ActionExecutionOptions<TPreview, TMeta>, "recordAudit">,
  ) => ActionOutcome<TResult, TPreview>;
  readonly execute: (
    request: TRequest,
    options?: ActionExecutionOptions<TPreview, TMeta>,
  ) => Promise<ActionOutcome<TResult, TPreview>>;
  readonly executeSync: (
    request: TRequest,
    options?: ActionExecutionOptions<TPreview, TMeta>,
  ) => ActionOutcome<TResult, TPreview>;
  readonly readAudit: () => ActionAuditEntry[];
  readonly auditLog: ActionAuditLog;
}

export interface BrokerOperationSelector {
  capability: string;
  service: string;
  operation: string;
}

export interface BrokerActionRequest {
  actor: ActionActorInput;
  op?: string;
  selector: BrokerOperationSelector;
  payload?: Record<string, unknown>;
  args?: unknown;
  options?: Record<string, unknown>;
}

export interface BrokerLike {
  invoke: (selector: BrokerOperationSelector, payload?: unknown, options?: unknown) => Promise<unknown>;
}

export interface BrokerActionPathConfig {
  descriptor?: { operations?: ReadonlyArray<Record<string, unknown>> } | null;
  broker: BrokerLike;
  approve?: ActionApprovalHandler | null;
  auditLog?: ActionAuditLog;
  now?: () => string;
  validate?: (
    request: BrokerActionRequest,
    declared: Record<string, unknown>,
  ) => ActionValidationResult | Promise<ActionValidationResult>;
}

export declare class ActionPathError extends Error {
  readonly code: string;
  readonly audit: ActionAuditEntry;
  constructor(audit: ActionAuditEntry, message?: string);
}

export declare function sha256Hex(input: Uint8Array | string): string;
export declare function canonicalJson(value: unknown): string;
export declare function hashActionArgs(args: unknown): string;
export declare function createActionAuditLog(options?: {
  now?: () => string;
  onAppend?: ((entry: ActionAuditEntry) => void) | null;
}): ActionAuditLog;
export declare function createActionPipeline<
  TRequest = Record<string, unknown>,
  TResult = unknown,
  TPreview = unknown,
  TMeta extends Record<string, unknown> = Record<string, unknown>,
>(config: ActionPipelineConfig<TRequest, TResult, TPreview, TMeta>): ActionPipeline<TRequest, TResult, TPreview, TMeta>;
export declare function createBrokerActionPath(
  config: BrokerActionPathConfig,
): ActionPipeline<BrokerActionRequest, unknown, Readonly<{ capability: string; service: string; operation: string; endpoint: unknown }>>;
