// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
import { aesGcmOpen, aesGcmSeal, equalBytes, fromHex, fromUtf8, hex, randomBytes, sha256Hex, utf8 } from "./bytes.ts";

// Model-generic in-process Foundry v2 host (AWAI-4003 addendum v0.2), extracted from
// app-itonami-kaikei and app-itonami-kokyaku osdk/in-process-foundry.mts. The Foundry API runs on
// the device over a virtual origin; rows are sealed with AES-256-GCM and never leave in plaintext.
// Isomorphic: WebCrypto and plain Uint8Array, so it runs in Node and in a Tauri/browser WebView.
// Sealed entries are the durable form; decrypted rows are held in memory for queries.
// Pin the sealed state to yataverse.com with ./encrypted-pin.ts.

/** Yataverse registry RID of an itonami ontology apiName (docs/osdk-ontology-acceptance.md). */
export const ontologyRidOf = (id: string) => `ri.ontology.yataverse.ontology.${id}`;
export const VIRTUAL_ORIGIN = "https://local.itonami.invalid";
export const HOST_PROFILE_VERSION = "kotoba.host-local.v1/aes-256-gcm-cid-sha256-v1";

export type Json = Record<string, any>;

const FORBIDDEN_PII_KEYS =
  /^(email|emailaddress|phone|phonenumber|mobile|address|passphrase|password|privatekey|secret|bearer|firstname|lastname|fullname|companyname|contactname|plaintext)$/i;
const RAW_EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const PRIVATE_KEY_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;

export function assertNoPlaintextPiiEgress(payload: unknown, path = "payload"): void {
  if (payload === null || payload === undefined) return;
  if (typeof payload === "string") {
    if (RAW_EMAIL_PATTERN.test(payload) || PRIVATE_KEY_PATTERN.test(payload) || /^Bearer\s+/i.test(payload)) {
      throw new InProcessFoundryError(
        "PLAINTEXT_PII_FORBIDDEN",
        `Refusing plaintext PII/secret pattern at ${path} (sealed-only invariant, Kanji #529)`,
        403,
      );
    }
    return;
  }
  if (Array.isArray(payload)) {
    payload.forEach((item, idx) => assertNoPlaintextPiiEgress(item, `${path}[${idx}]`));
    return;
  }
  if (typeof payload === "object") {
    for (const [key, val] of Object.entries(payload as Record<string, unknown>)) {
      if (FORBIDDEN_PII_KEYS.test(key)) {
        throw new InProcessFoundryError(
          "PLAINTEXT_PII_FORBIDDEN",
          `Refusing forbidden plaintext PII/key field "${key}" at ${path}`,
          403,
        );
      }
      assertNoPlaintextPiiEgress(val, `${path}.${key}`);
    }
  }
}

export class InProcessFoundryError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "InProcessFoundryError";
    this.code = code;
    this.status = status;
  }
}

export interface AeadEnvelope {
  version: 1;
  profile: string;
  keyId: string;
  nonceHex: string;
  ciphertextHex: string;
  tagHex: string;
  aadDigestHex: string;
}

export interface CommittedEnvelopeEntry {
  cid: string;
  envelope: AeadEnvelope;
  recordKind: string;
  logicalId: string;
  seq: number;
}

export interface EncryptedSnapshot {
  appScope: string;
  storeId: string;
  ontologyRid: string;
  definitionDigest: string;
  commitSeq: number;
  headCid: string;
  lastNonceCounter: number;
  usedNonces: string[];
  entries: Record<string, CommittedEnvelopeEntry>;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
}


function computeEnvelopeCid(envelope: AeadEnvelope): string {
  return `cid:sha256:${sha256Hex(canonicalJson(envelope))}`;
}

function buildAadBuffer(ctx: {
  appScope: string;
  storeId: string;
  ontologyRid: string;
  definitionDigest: string;
  recordKind: string;
  logicalId: string;
}): Uint8Array {
  return utf8(
    canonicalJson({
      appScope: ctx.appScope,
      storeId: ctx.storeId,
      ontologyRid: ctx.ontologyRid,
      definitionDigest: ctx.definitionDigest,
      recordKind: ctx.recordKind,
      logicalId: ctx.logicalId,
    }),
  );
}

export interface ParsedObjectType {
  apiName: string;
  displayName: string;
  pluralDisplayName: string;
  primaryKey: string;
  titleProperty: string;
  properties: Record<string, { apiName: string; dataType: Json; displayName: string; sharedPropertyTypeApiName?: string }>;
  implementsInterfaces: string[];
  implementsInterfaces2: Record<string, { properties: Record<string, string> }>;
  sharedPropertyTypeMapping: Record<string, string>;
}

export interface ParsedInterfaceType {
  apiName: string;
  displayName: string;
  description: string;
  properties: Record<string, { apiName: string; dataType: Json; displayName: string; description: string; required: boolean }>;
  extendsInterfaces: string[];
  implementedBy: string[];
}

export interface ParsedSharedPropertyType {
  apiName: string;
  displayName: string;
  description: string;
  dataType: Json;
}

export interface ParsedLink {
  apiName: string;
  displayName: string;
  linkTypeId: string;
  sourceType: string;
  targetType: string;
  cardinality: "ONE" | "MANY";
  sourceKey: string;
  targetKey: string;
  foreignKeyProperty: string;
}

export interface ParsedAction {
  apiName: string;
  displayName: string;
  description: string;
  parameterOrdering: string[];
  parameters: Record<
    string,
    { dataType: Json; required: boolean; displayName: string; allowed?: string[]; mayCreate?: boolean }
  >;
  rules: Array<{
    type: "addObject" | "modifyObject" | "addOrModifyObject";
    objectType: string;
    objectParameter?: string;
    propertyValues: Record<string, { type: "parameterId" | "staticValue"; parameterId?: string; value?: unknown }>;
  }>;
}

export interface ParsedModel {
  id: string;
  apiName: string;
  rid: string;
  displayName: string;
  description: string;
  definitionDigest: string;
  objectTypes: Record<string, ParsedObjectType>;
  interfaceTypes: Record<string, ParsedInterfaceType>;
  sharedPropertyTypes: Record<string, ParsedSharedPropertyType>;
  links: ParsedLink[];
  actionTypes: Record<string, ParsedAction>;
}

export interface QueryHandler {
  metadata: {
    apiName: string;
    displayName?: string;
    description?: string;
    rid?: string;
    version?: string;
    parameters: Record<string, { description?: string; dataType: Json; required: boolean }>;
    output: Json;
    typeReferences?: Record<string, Json>;
  };
  execute: (parameters: Json, host: InProcessFoundryHost) => unknown | Promise<unknown>;
}

export interface ActionValidationCheckResult {
  valid: boolean;
  submissionCriteria?: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }>;
  parameterErrors?: Record<string, Array<{ type: string; reason?: string }>>;
}

export type ActionValidator = (ctx: {
  action: ParsedAction;
  rawParams: Json;
  values: Record<string, unknown>;
  host: InProcessFoundryHost;
}) => ActionValidationCheckResult | void;

function wireTypeFromIr(irType: Json): Json {
  const kind = String(irType?.type ?? "string");
  if (kind === "objectReference") {
    const t = String(irType.objectReference.objectTypeId);
    return { type: "object", objectApiName: t, objectTypeApiName: t };
  }
  if (kind === "stringList") return { type: "array", subType: { type: "string" } };
  if (kind === "array") {
    return { type: "array", subType: wireTypeFromIr(irType.array?.subtype ?? irType.array?.subType ?? { type: "string" }) };
  }
  return { type: kind };
}

function extractStatic(val: Json): unknown {
  const inner = val?.[val?.type];
  if (inner && typeof inner === "object" && val.type in inner) return inner[val.type];
  return inner;
}

export interface ModelMeta { id: string; displayName?: string; description?: string }

/** Node: read a compiled @osdk/maker ontology.json. In a WebView, pass its text to parseOntologyIr. */
export async function loadOntologyModel(path: string | URL, meta: ModelMeta): Promise<ParsedModel> {
  const { readFile } = await import("node:fs/promises");
  return parseOntologyIr(await readFile(path, "utf8"), meta);
}

/** Parse maker IR text into the host model; the digest binds sealed rows to this exact definition. */
export function parseOntologyIr(rawText: string, meta: ModelMeta): ParsedModel {
  const definitionDigest = sha256Hex(rawText);
  const { ontology } = JSON.parse(rawText) as { ontology: Json };

  const sharedPropertyTypes: Record<string, ParsedSharedPropertyType> = {};
  for (const [apiName, entry] of Object.entries<Json>(ontology.sharedPropertyTypes ?? {})) {
    const spt = entry.sharedPropertyType ?? entry;
    sharedPropertyTypes[apiName] = {
      apiName,
      displayName: spt.displayMetadata?.displayName ?? apiName,
      description: spt.displayMetadata?.description ?? "",
      dataType: wireTypeFromIr(spt.type),
    };
  }

  const interfaceTypes: Record<string, ParsedInterfaceType> = {};
  for (const [apiName, entry] of Object.entries<Json>(ontology.interfaceTypes ?? {})) {
    const iface = entry.interfaceType ?? entry;
    const properties: ParsedInterfaceType["properties"] = {};
    for (const [propName, propDef] of Object.entries<Json>(iface.propertiesV2 ?? {})) {
      const spt = propDef?.sharedPropertyType;
      if (!spt) continue;
      properties[propName] = {
        apiName: propName,
        dataType: wireTypeFromIr(spt.type),
        displayName: spt.displayMetadata?.displayName ?? propName,
        description: spt.displayMetadata?.description ?? "",
        required: propDef.required === true,
      };
    }
    for (const [propName, propDef] of Object.entries<Json>(iface.propertiesV3 ?? {})) {
      if (properties[propName]) continue;
      const spt = propDef?.sharedPropertyBasedPropertyType?.sharedPropertyType;
      const idp = propDef?.interfaceDefinedPropertyType;
      if (spt) {
        properties[propName] = {
          apiName: propName,
          dataType: wireTypeFromIr(spt.type),
          displayName: spt.displayMetadata?.displayName ?? propName,
          description: spt.displayMetadata?.description ?? "",
          required: propDef?.sharedPropertyBasedPropertyType?.requireImplementation === true,
        };
      } else if (idp) {
        properties[propName] = {
          apiName: propName,
          dataType: wireTypeFromIr(idp.type),
          displayName: idp.displayMetadata?.displayName ?? propName,
          description: idp.displayMetadata?.description ?? "",
          required: idp.required !== false,
        };
      }
    }
    interfaceTypes[apiName] = {
      apiName,
      displayName: iface.displayMetadata?.displayName ?? apiName,
      description: iface.displayMetadata?.description ?? "",
      properties,
      extendsInterfaces: Array.isArray(iface.extendsInterfaces) ? [...iface.extendsInterfaces] : [],
      implementedBy: [],
    };
  }

  const objectTypes: Record<string, ParsedObjectType> = {};
  for (const [apiName, entry] of Object.entries<Json>(ontology.objectTypes ?? {})) {
    const ot = entry.objectType;
    const properties: ParsedObjectType["properties"] = {};
    const sharedPropertyTypeMapping: Record<string, string> = {};
    for (const [propName, prop] of Object.entries<Json>(ot.propertyTypes ?? {})) {
      const sptApiName = typeof prop.sharedPropertyTypeApiName === "string" ? prop.sharedPropertyTypeApiName : undefined;
      if (sptApiName) sharedPropertyTypeMapping[sptApiName] = propName;
      properties[propName] = {
        apiName: propName,
        dataType: wireTypeFromIr(prop.type),
        displayName: prop.displayMetadata?.displayName ?? propName,
        ...(sptApiName ? { sharedPropertyTypeApiName: sptApiName } : {}),
      };
    }
    const implementsInterfaces: string[] = [];
    const implementsInterfaces2: Record<string, { properties: Record<string, string> }> = {};
    const rawImpls = Array.isArray(ot.implementsInterfaces2) ? ot.implementsInterfaces2 : [];
    for (const impl of rawImpls) {
      const ifaceName = String(impl?.interfaceTypeApiName ?? "");
      if (!ifaceName) continue;
      if (!implementsInterfaces.includes(ifaceName)) implementsInterfaces.push(ifaceName);
      const propMap: Record<string, string> = {};
      for (const [ifaceProp, target] of Object.entries<Json>(impl.propertiesV2 ?? {})) {
        const mapped = target?.propertyTypeRid ?? target?.propertyApiName;
        if (typeof mapped === "string") {
          propMap[ifaceProp] = mapped;
          sharedPropertyTypeMapping[ifaceProp] = mapped;
        }
      }
      for (const [ifaceProp, mapped] of Object.entries<Json>(impl.properties ?? {})) {
        if (typeof mapped === "string" && !propMap[ifaceProp]) {
          propMap[ifaceProp] = mapped;
          sharedPropertyTypeMapping[ifaceProp] = mapped;
        }
      }
      implementsInterfaces2[ifaceName] = { properties: propMap };
      if (interfaceTypes[ifaceName] && !interfaceTypes[ifaceName].implementedBy.includes(apiName)) {
        interfaceTypes[ifaceName].implementedBy.push(apiName);
      }
    }
    objectTypes[apiName] = {
      apiName,
      displayName: ot.displayMetadata?.displayName ?? apiName,
      pluralDisplayName: ot.displayMetadata?.pluralDisplayName ?? `${apiName}s`,
      primaryKey: ot.primaryKeys?.[0] ?? Object.keys(properties)[0],
      titleProperty: ot.titlePropertyApiName ?? ot.titlePropertyTypeRid ?? ot.primaryKeys?.[0] ?? Object.keys(properties)[0],
      properties,
      implementsInterfaces,
      implementsInterfaces2,
      sharedPropertyTypeMapping,
    };
  }

  const links: ParsedLink[] = [];
  for (const [linkId, entry] of Object.entries<Json>(ontology.linkTypes ?? {})) {
    const def = entry.linkType?.definition?.oneToMany;
    if (!def) continue;
    const oneType = String(def.objectTypeRidOneSide);
    const manyType = String(def.objectTypeRidManySide);
    const mapping = def.oneSidePrimaryKeyToManySidePropertyMapping?.[0];
    const fromKey = mapping?.from?.apiName ?? objectTypes[oneType]?.primaryKey;
    const toKey = mapping?.to?.apiName ?? fromKey;
    const manyName = def.oneToManyLinkMetadata?.apiName ?? `${manyType}s`;
    const oneName = def.manyToOneLinkMetadata?.apiName ?? oneType;
    links.push({
      apiName: manyName,
      displayName: manyName,
      linkTypeId: linkId,
      sourceType: oneType,
      targetType: manyType,
      cardinality: "MANY",
      sourceKey: fromKey,
      targetKey: toKey,
      foreignKeyProperty: toKey,
    });
    links.push({
      apiName: oneName,
      displayName: oneName,
      linkTypeId: linkId,
      sourceType: manyType,
      targetType: oneType,
      cardinality: "ONE",
      sourceKey: toKey,
      targetKey: fromKey,
      foreignKeyProperty: toKey,
    });
  }

  const actionTypes: Record<string, ParsedAction> = {};
  for (const [apiName, entry] of Object.entries<Json>(ontology.actionTypes ?? {})) {
    const at = entry.actionType;
    const meta = at.metadata;
    const paramVals = at.actionTypeLogic?.validation?.parameterValidations ?? {};
    const parameters: ParsedAction["parameters"] = {};
    for (const [pName, pDef] of Object.entries<Json>(meta.parameters ?? {})) {
      const reqType = paramVals[pName]?.defaultValidation?.validation?.required?.type;
      const labelled = paramVals[pName]?.defaultValidation?.validation?.allowedValues?.oneOf?.oneOf?.labelledValues;
      parameters[pName] = {
        ...(Array.isArray(labelled) ? { allowed: labelled.map((v: Json) => String(v?.value && typeof v.value === "object" ? v.value[v.value.type] : v?.value)) } : {}),
        ...(pDef.type?.objectReference?.maybeCreateObjectOption ? { mayCreate: true } : {}),
        dataType: wireTypeFromIr(pDef.type),
        required: reqType === "required" || reqType === "notNull" || pDef.type?.type === "objectReference",
        displayName: pDef.displayMetadata?.displayName ?? pName,
      };
    }
    const rules: ParsedAction["rules"] = (at.actionTypeLogic?.logic?.rules ?? []).map((rule: Json) => {
      if (rule.type === "addObjectRule") {
        const body = rule.addObjectRule;
        const propertyValues: Record<string, { type: "parameterId" | "staticValue"; parameterId?: string; value?: unknown }> = {};
        for (const [k, v] of Object.entries<Json>(body.propertyValues ?? {})) {
          propertyValues[k] =
            v.type === "parameterId"
              ? { type: "parameterId", parameterId: v.parameterId }
              : { type: "staticValue", value: extractStatic(v.staticValue) };
        }
        return { type: "addObject", objectType: body.objectTypeId, propertyValues };
      }
      if (rule.type === "modifyObjectRule" || rule.type === "addOrModifyObjectRuleV2") {
        const body = rule[rule.type];
        const propertyValues: Record<string, { type: "parameterId" | "staticValue"; parameterId?: string; value?: unknown }> = {};
        for (const [k, v] of Object.entries<Json>(body.propertyValues ?? {})) {
          propertyValues[k] =
            v.type === "parameterId"
              ? { type: "parameterId", parameterId: v.parameterId }
              : { type: "staticValue", value: extractStatic(v.staticValue) };
        }
        // The rule edits the object its parameter refers to, not the first affected type.
        const target = meta.parameters?.[body.objectToModify]?.type?.objectReference?.objectTypeId;
        return {
          type: rule.type === "modifyObjectRule" ? "modifyObject" : "addOrModifyObject",
          objectType: target ?? meta.entities?.affectedObjectTypes?.[0] ?? "",
          objectParameter: body.objectToModify,
          propertyValues,
        };
      }
      throw new InProcessFoundryError("UNSUPPORTED_RULE", `Unsupported maker rule: ${rule.type}`);
    });
    actionTypes[apiName] = {
      apiName,
      displayName: meta.displayMetadata?.displayName ?? apiName,
      description: meta.displayMetadata?.description ?? "",
      parameterOrdering: meta.parameterOrdering ?? Object.keys(parameters),
      parameters,
      rules,
    };
  }

  return {
    id: meta.id,
    apiName: meta.id,
    rid: ontologyRidOf(meta.id),
    displayName: meta.displayName ?? meta.id,
    description: meta.description ?? "",
    definitionDigest,
    objectTypes,
    interfaceTypes,
    sharedPropertyTypes,
    links,
    actionTypes,
  };
}

export interface InProcessHostOptions {
  /** The app's ontology (loadOntologyModel / parseOntologyIr). */
  model: ParsedModel;
  /** Runs on every row before it is sealed and on every action/query's raw parameters; throw to refuse. */
  guard?: (payload: unknown, path: string) => void;
  /** Foundry v2 Query/Function handlers served via /queryTypes and /queries/{apiName}/execute. */
  queries?: Record<string, QueryHandler>;
  /** Domain-level validators invoked during VALIDATE_ONLY and VALIDATE_AND_EXECUTE. */
  actionValidators?: Record<string, ActionValidator>;
  appScope?: string;
  storeId?: string;
  keyId?: string;
  keyBytes?: Uint8Array;
  expectedRollbackAnchorSeq?: number;
}

export class InProcessFoundryHost {
  readonly model: ParsedModel;
  readonly appScope: string;
  readonly storeId: string;
  readonly keyId: string;
  private readonly keyBytes: Uint8Array;
  private entries = new Map<string, CommittedEnvelopeEntry>();
  private rows = new Map<string, Json>();
  private usedNonces = new Set<string>();
  private nonceCounter = 0;
  private commitSeq = 0;
  private headCid = "cid:sha256:genesis";
  private trustedAnchorSeq = 0;
  private networkAttempts = 0;

  private readonly guard?: (payload: unknown, path: string) => void;
  private readonly queries = new Map<string, QueryHandler>();
  private readonly actionValidators = new Map<string, ActionValidator>();

  constructor(options: InProcessHostOptions) {
    this.model = options.model;
    this.guard = options.guard;
    if (options.queries) {
      for (const [name, handler] of Object.entries(options.queries)) {
        this.queries.set(name, handler);
      }
    }
    if (options.actionValidators) {
      for (const [name, validator] of Object.entries(options.actionValidators)) {
        this.actionValidators.set(name, validator);
      }
    }
    this.appScope = options.appScope ?? `app-${options.model.id}`;
    this.storeId = options.storeId ?? `${options.model.id}-store-default`;
    this.keyId = options.keyId ?? "local-key-1";
    const key = options.keyBytes ?? randomBytes(32);
    if (key.length !== 32) {
      throw new InProcessFoundryError("KEY_INVALID", "AEAD key must be exactly 32 bytes (AES-256-GCM)", 500);
    }
    this.keyBytes = Uint8Array.from(key);
    this.trustedAnchorSeq = options.expectedRollbackAnchorSeq ?? 0;
  }

  registerQuery(apiName: string, handler: QueryHandler): void {
    this.queries.set(apiName, handler);
  }

  registerActionValidator(actionApiName: string, validator: ActionValidator): void {
    this.actionValidators.set(actionApiName, validator);
  }

  getNetworkAttemptCount(): number {
    return this.networkAttempts;
  }

  getCommitState(): { commitSeq: number; headCid: string; trustedAnchorSeq: number; entryCount: number } {
    return { commitSeq: this.commitSeq, headCid: this.headCid, trustedAnchorSeq: this.trustedAnchorSeq, entryCount: this.entries.size };
  }

  private tail: Promise<unknown> = Promise.resolve();

  /** Actions and restores run one at a time: their checks and their commit must see the same state. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => undefined);
    return run;
  }

  private slotKey(objectType: string, pk: string): string {
    return `${objectType}::${pk}`;
  }

  private nextUniqueNonce(): Uint8Array {
    this.nonceCounter += 1;
    const nonce = new Uint8Array(12);
    new DataView(nonce.buffer).setBigUint64(0, BigInt(this.nonceCounter));
    nonce.set(randomBytes(4), 8);
    const nonceHex = hex(nonce);
    if (this.usedNonces.has(nonceHex)) {
      throw new InProcessFoundryError("NONCE_REUSE_FORBIDDEN", "Nonce reuse detected; refusing write", 500);
    }
    this.usedNonces.add(nonceHex);
    return nonce;
  }

  private aadFor(recordKind: string, logicalId: string): Uint8Array {
    return buildAadBuffer({
      appScope: this.appScope,
      storeId: this.storeId,
      ontologyRid: this.model.rid,
      definitionDigest: this.model.definitionDigest,
      recordKind,
      logicalId,
    });
  }

  /** Seal one row. Commit order (seq, head CID) is assigned by commitSealed. */
  private async sealRow(objectType: string, pk: string, row: Json): Promise<{ cid: string; envelope: AeadEnvelope }> {
    this.guard?.(row, `${objectType}:${pk}`);
    const nonce = this.nextUniqueNonce();
    const aad = this.aadFor(objectType, pk);
    const sealed = await aesGcmSeal(this.keyBytes, nonce, aad, utf8(canonicalJson(row)));
    const envelope: AeadEnvelope = {
      version: 1,
      profile: HOST_PROFILE_VERSION,
      keyId: this.keyId,
      nonceHex: hex(nonce),
      ciphertextHex: hex(sealed.subarray(0, sealed.length - 16)),
      tagHex: hex(sealed.subarray(sealed.length - 16)),
      aadDigestHex: sha256Hex(aad),
    };
    return { cid: computeEnvelopeCid(envelope), envelope };
  }

  private async unsealEntry(entry: CommittedEnvelopeEntry, expectedKind: string, expectedId: string): Promise<Json> {
    const actualCid = computeEnvelopeCid(entry.envelope);
    if (actualCid !== entry.cid) {
      throw new InProcessFoundryError("CID_MISMATCH", `CID verification failed for ${expectedKind}:${expectedId}`, 500);
    }
    const aad = this.aadFor(expectedKind, expectedId);
    if (entry.envelope.aadDigestHex !== sha256Hex(aad)) {
      throw new InProcessFoundryError("AAD_MISMATCH", `AAD context mismatch for ${expectedKind}:${expectedId}`, 403);
    }
    try {
      const sealed = new Uint8Array([...fromHex(entry.envelope.ciphertextHex), ...fromHex(entry.envelope.tagHex)]);
      return JSON.parse(fromUtf8(await aesGcmOpen(this.keyBytes, fromHex(entry.envelope.nonceHex), aad, sealed))) as Json;
    } catch {
      throw new InProcessFoundryError("AEAD_AUTH_FAILED", `AEAD verification failed for ${expectedKind}:${expectedId}`, 403);
    }
  }

  exportEncryptedSnapshot(): EncryptedSnapshot {
    this.trustedAnchorSeq = Math.max(this.trustedAnchorSeq, this.commitSeq);
    return {
      appScope: this.appScope,
      storeId: this.storeId,
      ontologyRid: this.model.rid,
      definitionDigest: this.model.definitionDigest,
      commitSeq: this.commitSeq,
      headCid: this.headCid,
      lastNonceCounter: this.nonceCounter,
      // Only live entries' nonces: the counter already makes every nonce unique, and a full history grows without bound.
      usedNonces: [...this.entries.values()].map((e) => e.envelope.nonceHex),
      entries: Object.fromEntries(this.entries.entries()),
    };
  }

  /** Verify and load a snapshot; nothing changes unless every entry opens. */
  async restoreEncryptedSnapshot(snapshot: EncryptedSnapshot, keyBytes: Uint8Array, trustedAnchorSeq?: number): Promise<void> {
    return this.exclusive(() => this.restoreUnlocked(snapshot, keyBytes, trustedAnchorSeq));
  }

  private async restoreUnlocked(snapshot: EncryptedSnapshot, keyBytes: Uint8Array, callerAnchor?: number): Promise<void> {
    // Never older than what this host has committed or trusted, whatever the caller passes.
    const trustedAnchorSeq = Math.max(this.trustedAnchorSeq, this.commitSeq, callerAnchor ?? 0);
    if (keyBytes.length !== 32 || !equalBytes(keyBytes, this.keyBytes)) {
      throw new InProcessFoundryError("KEY_MISSING_OR_MISMATCH", "Cannot restore encrypted snapshot with missing or wrong key", 403);
    }
    if (snapshot.appScope !== this.appScope || snapshot.storeId !== this.storeId || snapshot.ontologyRid !== this.model.rid) {
      throw new InProcessFoundryError("SCOPE_OR_RID_MISMATCH", "Snapshot appScope/storeId/RID mismatch", 403);
    }
    if (snapshot.definitionDigest !== this.model.definitionDigest) {
      throw new InProcessFoundryError("DEFINITION_DIGEST_MISMATCH", "Ontology definition digest mismatch; explicit migration required", 409);
    }
    if (snapshot.commitSeq < trustedAnchorSeq) {
      throw new InProcessFoundryError("ROLLBACK_DETECTED", `Commit seq ${snapshot.commitSeq} < trusted anchor ${trustedAnchorSeq}`, 409);
    }
    const nextEntries = new Map<string, CommittedEnvelopeEntry>();
    const nextRows = new Map<string, Json>();
    for (const [k, entry] of Object.entries(snapshot.entries)) {
      if (k !== this.slotKey(entry.recordKind, entry.logicalId)) {
        throw new InProcessFoundryError("SLOT_MISMATCH", `Entry ${k} is filed under the wrong slot`, 422);
      }
      nextRows.set(k, await this.unsealEntry(entry, entry.recordKind, entry.logicalId));
      nextEntries.set(k, entry);
    }
    this.entries = nextEntries;
    this.rows = nextRows;
    this.commitSeq = snapshot.commitSeq;
    this.headCid = snapshot.headCid;
    this.nonceCounter = Math.max(this.nonceCounter, snapshot.lastNonceCounter);
    this.usedNonces = new Set([...nextEntries.values()].map((e) => e.envelope.nonceHex));
    this.trustedAnchorSeq = Math.max(trustedAnchorSeq, snapshot.commitSeq);
  }

  getRawEntryCopy(objectType: string, pk: string): CommittedEnvelopeEntry | undefined {
    const found = this.entries.get(this.slotKey(objectType, pk));
    return found ? structuredClone(found) : undefined;
  }

  overwriteRawEntryForTest(objectType: string, pk: string, tampered: CommittedEnvelopeEntry): void {
    this.entries.set(this.slotKey(objectType, pk), tampered);
  }

  readRow(objectType: string, pk: string): Json | undefined {
    const row = this.rows.get(this.slotKey(objectType, pk));
    return row ? structuredClone(row) : undefined;
  }

  readAllRows(objectType: string): Json[] {
    const rows: Json[] = [];
    for (const [slot, entry] of this.entries) {
      if (entry.recordKind === objectType) rows.push(structuredClone(this.rows.get(slot)!));
    }
    return rows;
  }

  private resolvePropertyField(objectType: string, rawField: string, ifaceName?: string): string {
    const ot = this.model.objectTypes[objectType];
    if (!ot) return rawField;
    if (rawField in ot.properties) return rawField;
    if (ifaceName && ot.implementsInterfaces2[ifaceName]?.properties[rawField]) {
      return ot.implementsInterfaces2[ifaceName].properties[rawField];
    }
    if (ot.sharedPropertyTypeMapping[rawField]) {
      return ot.sharedPropertyTypeMapping[rawField];
    }
    return rawField;
  }

  private matchesWhere(where: Json | undefined, row: Json, objectType?: string, ifaceName?: string): boolean {
    if (!where) return true;
    switch (where.type) {
      case "and":
        return (where.value as Json[]).every((w) => this.matchesWhere(w, row, objectType, ifaceName));
      case "or":
        return (where.value as Json[]).some((w) => this.matchesWhere(w, row, objectType, ifaceName));
      case "not":
        return !this.matchesWhere(where.value, row, objectType, ifaceName);
      default: {
        const rawField = where.propertyIdentifier?.apiName ?? where.field;
        const field = objectType ? this.resolvePropertyField(objectType, rawField, ifaceName) : rawField;
        const actual = row[field];
        const val = where.value;
        switch (where.type) {
          case "eq":
            return actual === val;
          case "gt":
            return actual !== undefined && actual > val;
          case "gte":
            return actual !== undefined && actual >= val;
          case "lt":
            return actual !== undefined && actual < val;
          case "lte":
            return actual !== undefined && actual <= val;
          case "in":
            return Array.isArray(val) && val.includes(actual);
          case "isNull":
            return val === false ? actual !== undefined && actual !== null : actual === undefined || actual === null;
          case "contains":
            if (Array.isArray(actual)) return actual.includes(val);
            return typeof actual === "string" && typeof val === "string" && actual.includes(val);
          case "startsWith":
            return typeof actual === "string" && typeof val === "string" && actual.toLowerCase().startsWith(val.toLowerCase());
          default:
            return false;
        }
      }
    }
  }

  private hitKey(hit: { type: string; row: Json }): string {
    const ot = this.model.objectTypes[hit.type];
    return `${hit.type}::${String(hit.row[ot?.primaryKey ?? ""])}`;
  }

  private extractInterfaceScope(objectSet: Json): string | undefined {
    if (!objectSet) return undefined;
    switch (objectSet.type) {
      case "interfaceBase":
        return String(objectSet.interfaceType);
      case "asType":
        return this.model.interfaceTypes[String(objectSet.entityType)] ? String(objectSet.entityType) : undefined;
      case "filter":
        return this.extractInterfaceScope(objectSet.objectSet);
      case "intersect":
      case "union":
      case "subtract": {
        for (const sub of (objectSet.objectSets ?? []) as Json[]) {
          const found = this.extractInterfaceScope(sub);
          if (found) return found;
        }
        return undefined;
      }
      default:
        return undefined;
    }
  }

  private evaluateObjectSet(objectSet: Json, ifaceHint?: string): Array<{ type: string; row: Json }> {
    if (!objectSet) return [];
    const activeIface = this.extractInterfaceScope(objectSet) ?? ifaceHint;
    switch (objectSet.type) {
      case "base": {
        const t = String(objectSet.objectType);
        return this.readAllRows(t).map((row) => ({ type: t, row }));
      }
      case "interfaceBase": {
        const ifaceName = String(objectSet.interfaceType);
        const iface = this.model.interfaceTypes[ifaceName];
        if (!iface) return [];
        const out: Array<{ type: string; row: Json }> = [];
        for (const otName of iface.implementedBy) {
          for (const row of this.readAllRows(otName)) {
            out.push({ type: otName, row });
          }
        }
        return out;
      }
      case "filter":
        return this.evaluateObjectSet(objectSet.objectSet, activeIface).filter((hit) =>
          this.matchesWhere(objectSet.where, hit.row, hit.type, activeIface),
        );
      case "asType": {
        const target = String(objectSet.entityType);
        const hits = this.evaluateObjectSet(objectSet.objectSet, activeIface);
        if (this.model.objectTypes[target]) {
          return hits.filter((h) => h.type === target);
        }
        const iface = this.model.interfaceTypes[target];
        if (iface) {
          return hits.filter((h) => iface.implementedBy.includes(h.type));
        }
        return [];
      }
      case "intersect": {
        const sets = ((objectSet.objectSets ?? []) as Json[]).map((s) => this.evaluateObjectSet(s, activeIface));
        if (sets.length === 0) return [];
        let acc = sets[0];
        for (let i = 1; i < sets.length; i += 1) {
          const keys = new Set(sets[i].map((h) => this.hitKey(h)));
          acc = acc.filter((h) => keys.has(this.hitKey(h)));
        }
        return acc;
      }
      case "union": {
        const seen = new Set<string>();
        const out: Array<{ type: string; row: Json }> = [];
        for (const s of (objectSet.objectSets ?? []) as Json[]) {
          for (const h of this.evaluateObjectSet(s, activeIface)) {
            const k = this.hitKey(h);
            if (!seen.has(k)) {
              seen.add(k);
              out.push(h);
            }
          }
        }
        return out;
      }
      case "subtract": {
        const sets = ((objectSet.objectSets ?? []) as Json[]).map((s) => this.evaluateObjectSet(s, activeIface));
        if (sets.length === 0) return [];
        const excluded = new Set<string>();
        for (let i = 1; i < sets.length; i += 1) {
          for (const h of sets[i]) excluded.add(this.hitKey(h));
        }
        return sets[0].filter((h) => !excluded.has(this.hitKey(h)));
      }
      case "static": {
        const out: Array<{ type: string; row: Json }> = [];
        const rids: string[] = Array.isArray(objectSet.objects) ? objectSet.objects : [];
        for (const rid of rids) {
          const prefix = `ri.ontology.yataverse.object.${this.model.id}.`;
          if (!rid.startsWith(prefix)) continue;
          const rest = rid.slice(prefix.length);
          const dot = rest.indexOf(".");
          if (dot === -1) continue;
          const typeName = rest.slice(0, dot);
          const pk = this.extractPk(typeName, rid);
          if (!pk) continue;
          const row = this.readRow(typeName, pk);
          if (row) out.push({ type: typeName, row });
        }
        return out;
      }
      case "searchAround": {
        const sourceHits = this.evaluateObjectSet(objectSet.objectSet, activeIface);
        const linkName = String(objectSet.link);
        const seen = new Set<string>();
        const out: Array<{ type: string; row: Json }> = [];
        for (const hit of sourceHits) {
          const link = this.model.links.find((l) => l.sourceType === hit.type && l.apiName === linkName);
          if (!link) continue;
          const fkVal = hit.row[link.sourceKey];
          if (fkVal === undefined) continue;
          for (const candidate of this.readAllRows(link.targetType)) {
            if (candidate[link.targetKey] === fkVal) {
              const targetHit = { type: link.targetType, row: candidate };
              const k = this.hitKey(targetHit);
              if (!seen.has(k)) {
                seen.add(k);
                out.push(targetHit);
              }
            }
          }
        }
        return out;
      }
      default:
        throw new InProcessFoundryError("UNSUPPORTED_OBJECT_SET", `Unsupported objectSet type: ${objectSet.type}`);
    }
  }

  private sortAndPaginate(
    hits: Array<{ type: string; row: Json }>,
    orderBy?: Json,
    pageSize?: number,
    pageToken?: string,
    ifaceName?: string,
  ): { page: Array<{ type: string; row: Json }>; nextPageToken?: string; totalCount: string } {
    const sorted = [...hits];
    const fields: Array<{ field: string; direction?: string }> = Array.isArray(orderBy?.fields) ? orderBy.fields : [];
    if (fields.length > 0) {
      sorted.sort((a, b) => {
        for (const spec of fields) {
          const fa = this.resolvePropertyField(a.type, spec.field, ifaceName);
          const fb = this.resolvePropertyField(b.type, spec.field, ifaceName);
          const va = a.row[fa];
          const vb = b.row[fb];
          if (va === vb) continue;
          const dir = String(spec.direction ?? "asc").toLowerCase() === "desc" ? -1 : 1;
          if (va === undefined || va === null) return 1;
          if (vb === undefined || vb === null) return -1;
          return va < vb ? -1 * dir : 1 * dir;
        }
        return 0;
      });
    }
    const totalCount = String(sorted.length);
    const offset = pageToken && /^\d+$/.test(pageToken) ? Number(pageToken) : 0;
    const limit = typeof pageSize === "number" && pageSize > 0 ? pageSize : sorted.length;
    const page = sorted.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    return {
      page,
      totalCount,
      ...(nextOffset < sorted.length ? { nextPageToken: String(nextOffset) } : {}),
    };
  }

  private interfaceToObjectTypeMappingsFor(ifaceName?: string): {
    interfaceToObjectTypeMappings: Record<string, Record<string, Record<string, string>>>;
    interfaceToObjectTypeMappingsV2: Record<string, Record<string, Record<string, Json>>>;
  } {
    if (!ifaceName || !this.model.interfaceTypes[ifaceName]) {
      return { interfaceToObjectTypeMappings: {}, interfaceToObjectTypeMappingsV2: {} };
    }
    const iface = this.model.interfaceTypes[ifaceName];
    const byOt: Record<string, Record<string, string>> = {};
    for (const otName of iface.implementedBy) {
      const ot = this.model.objectTypes[otName];
      if (!ot) continue;
      byOt[otName] = { ...(ot.implementsInterfaces2[ifaceName]?.properties ?? {}) };
    }
    return {
      interfaceToObjectTypeMappings: { [ifaceName]: byOt },
      interfaceToObjectTypeMappingsV2: {},
    };
  }

  private wireObject(typeName: string, row: Json, select?: string[], excludeRid = false, includeDollarObjectType = false): Json {
    const ot = this.model.objectTypes[typeName];
    const pk = row[ot.primaryKey];
    const keys = select && select.length > 0 ? select : Object.keys(ot.properties);
    const out: Json = {
      __apiName: typeName,
      __primaryKey: pk,
      [ot.primaryKey]: pk,
    };
    if (includeDollarObjectType) out.$objectType = typeName;
    if (!excludeRid) out.__rid = `ri.ontology.yataverse.object.${this.model.id}.${typeName}.${encodeURIComponent(JSON.stringify(pk)).replace(/\./g, "%2E")}`;
    if (row[ot.titleProperty] !== undefined) out.__title = String(row[ot.titleProperty]);
    for (const key of keys) {
      if (row[key] !== undefined) out[key] = row[key];
    }
    return out;
  }

  private objectTypeWire(ot: ParsedObjectType): Json {
    const rid = `ri.ontology.yataverse.object-type.${this.model.id}.${ot.apiName}`;
    return {
      apiName: ot.apiName,
      displayName: ot.displayName,
      pluralDisplayName: ot.pluralDisplayName,
      status: "ACTIVE",
      primaryKey: ot.primaryKey,
      titleProperty: ot.titleProperty,
      properties: Object.fromEntries(
        Object.entries(ot.properties).map(([name, prop]) => [
          name,
          { dataType: prop.dataType, rid: `${rid}.property.${name}`, displayName: prop.displayName },
        ]),
      ),
      rid,
      icon: { type: "blueprint", name: "cube", color: "#2D72D2" },
      visibility: "NORMAL",
    };
  }

  private interfaceTypeWire(iface: ParsedInterfaceType): Json {
    const rid = `ri.ontology.yataverse.interface-type.${this.model.id}.${iface.apiName}`;
    const propsWire = Object.fromEntries(
      Object.entries(iface.properties).map(([name, prop]) => [
        name,
        {
          rid: `${rid}.property.${name}`,
          apiName: name,
          displayName: prop.displayName,
          description: prop.description,
          dataType: prop.dataType,
          required: prop.required,
          typeClasses: [],
        },
      ]),
    );
    return {
      apiName: iface.apiName,
      displayName: iface.displayName,
      description: iface.description,
      rid,
      status: "ACTIVE",
      properties: propsWire,
      allProperties: propsWire,
      propertiesV2: {},
      allPropertiesV2: {},
      extendsInterfaces: iface.extendsInterfaces,
      allExtendsInterfaces: iface.extendsInterfaces,
      implementedByObjectTypes: iface.implementedBy,
      links: {},
      allLinks: {},
    };
  }

  private queryTypeWire(q: QueryHandler): Json {
    return {
      apiName: q.metadata.apiName,
      displayName: q.metadata.displayName ?? q.metadata.apiName,
      description: q.metadata.description ?? "",
      rid: q.metadata.rid ?? `ri.function-registry.yataverse.function.${this.model.id}.${q.metadata.apiName}`,
      version: q.metadata.version ?? "1.0.0",
      parameters: q.metadata.parameters,
      output: q.metadata.output,
      typeReferences: q.metadata.typeReferences ?? {},
    };
  }

  private fullMetadataWire(ot: ParsedObjectType): Json {
    const links = this.model.links.filter((l) => l.sourceType === ot.apiName);
    const implementsInterfaces2 = Object.fromEntries(
      Object.entries(ot.implementsInterfaces2).map(([ifaceName, impl]) => [
        ifaceName,
        { properties: { ...impl.properties }, propertiesV2: {}, links: {}, actionTypes: {} },
      ]),
    );
    return {
      objectType: this.objectTypeWire(ot),
      linkTypes: links.map((l) => ({
        apiName: l.apiName,
        displayName: l.displayName,
        status: "ACTIVE",
        objectTypeApiName: l.targetType,
        cardinality: l.cardinality,
        ...(l.cardinality === "ONE" ? { foreignKeyPropertyApiName: l.foreignKeyProperty } : {}),
        linkTypeRid: `ri.ontology.yataverse.link-type.${this.model.id}.${l.linkTypeId}`,
      })),
      implementsInterfaces: [...ot.implementsInterfaces],
      implementsInterfaces2,
      sharedPropertyTypeMapping: { ...ot.sharedPropertyTypeMapping },
    };
  }

  private actionTypeWire(action: ParsedAction): Json {
    return {
      apiName: action.apiName,
      displayName: action.displayName,
      description: action.description,
      status: "ACTIVE",
      parameters: Object.fromEntries(
        Object.entries(action.parameters).map(([name, p]) => [
          name,
          { dataType: p.dataType, required: p.required, displayName: p.displayName },
        ]),
      ),
      rid: `ri.actions.yataverse.action-type.${this.model.id}.${action.apiName}`,
      operations: action.rules.flatMap((r) =>
        (r.type === "addOrModifyObject" ? ["createObject", "modifyObject"] : [r.type === "addObject" ? "createObject" : "modifyObject"])
          .map((type) => ({ type, objectTypeApiName: r.objectType })),
      ),
    };
  }

  private resolveAction(nameOrCamel: string): ParsedAction | undefined {
    if (this.model.actionTypes[nameOrCamel]) return this.model.actionTypes[nameOrCamel];
    const kebab = nameOrCamel.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    return this.model.actionTypes[kebab];
  }

  private extractPk(objectType: string, value: unknown): string | undefined {
    if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
    if (typeof value === "string") {
      if (value.startsWith("ri.ontology.")) {
        const dot = value.lastIndexOf(".");
        if (dot !== -1) {
          try {
            return String(JSON.parse(decodeURIComponent(value.slice(dot + 1))));
          } catch {
            return undefined;
          }
        }
      }
      return value;
    }
    if (value && typeof value === "object") {
      const ref = value as Json;
      const pkProp = this.model.objectTypes[objectType]?.primaryKey;
      const raw = ref.$primaryKey ?? ref.__primaryKey ?? (pkProp ? ref[pkProp] : undefined);
      return raw !== undefined ? String(raw) : undefined;
    }
    return undefined;
  }

  private resolveActionValidator(apiName: string): ActionValidator | undefined {
    const exact = this.actionValidators.get(apiName);
    if (exact) return exact;
    const camel = apiName.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
    return this.actionValidators.get(camel);
  }

  private validateAndPlan(action: ParsedAction, rawParams: Json): {
    validation: Json;
    planned: Array<{ type: "addObject" | "modifyObject"; objectType: string; pk: string; row: Json }>;
  } {
    this.guard?.(rawParams, `action:${action.apiName}`);
    const parameters: Record<string, Json> = {};
    const values: Record<string, unknown> = {};
    const submissionCriteria: Array<{ configuredFailureMessage: string; result: "VALID" | "INVALID" }> = [];
    let valid = true;

    for (const k of Object.keys(rawParams)) {
      if (!action.parameters[k]) {
        throw new InProcessFoundryError("INVALID_ARGUMENT", `Unknown action parameter ${k}`, 400);
      }
    }

    for (const [name, def] of Object.entries(action.parameters)) {
      const raw = rawParams[name];
      const constraints: Json[] = [];
      let ok = true;
      if (raw === undefined || raw === null) {
        if (def.required) {
          ok = false;
          constraints.push({ type: "required" });
        }
      } else if (def.dataType.type === "object") {
        const pk = this.extractPk(String(def.dataType.objectTypeApiName), raw);
        // addOrModify: a key that does not exist yet creates the object under that key.
        if (!pk || (!def.mayCreate && !this.readRow(String(def.dataType.objectTypeApiName), pk))) {
          ok = false;
          constraints.push({ type: "objectNotFound" });
        } else {
          values[name] = pk;
        }
      } else if (["integer", "short", "byte", "long"].includes(def.dataType.type)) {
        // @osdk/client may send a long as a decimal string.
        const n = typeof raw === "string" && /^-?\d+$/.test(raw) ? Number(raw) : raw;
        if (typeof n !== "number" || !Number.isSafeInteger(n)) {
          ok = false;
          constraints.push({ type: "parameterType", expected: def.dataType.type });
        } else {
          values[name] = n;
        }
      } else if (["double", "float", "decimal"].includes(def.dataType.type)) {
        if (typeof raw !== "number" || !Number.isFinite(raw)) {
          ok = false;
          constraints.push({ type: "parameterType", expected: def.dataType.type });
        } else {
          values[name] = raw;
        }
      } else if (def.dataType.type === "array") {
        const sub = String(def.dataType.subType?.type ?? "string");
        const okItem = (v: unknown) =>
          sub === "string" ? typeof v === "string"
          : sub === "boolean" ? typeof v === "boolean"
          : ["integer", "short", "byte", "long"].includes(sub) ? Number.isSafeInteger(v)
          : ["double", "float", "decimal"].includes(sub) ? typeof v === "number" && Number.isFinite(v)
          : false;
        if (!Array.isArray(raw) || !raw.every(okItem)) {
          ok = false;
          constraints.push({ type: "parameterType", expected: `array<${sub}>` });
        } else {
          values[name] = [...raw];
        }
      } else if (def.dataType.type === "boolean") {
        if (typeof raw !== "boolean") {
          ok = false;
          constraints.push({ type: "parameterType", expected: "boolean" });
        } else {
          values[name] = raw;
        }
      } else if (["string", "timestamp", "date"].includes(def.dataType.type)) {
        if (typeof raw !== "string") {
          ok = false;
          constraints.push({ type: "parameterType", expected: def.dataType.type });
        } else {
          values[name] = raw;
        }
      } else {
        values[name] = String(raw);
      }
      // A closed oneOf list is enforced after conversion, for every scalar type, as yataverse's loopback server does.
      if (ok && def.allowed && values[name] !== undefined && def.dataType.type !== "object" && !Array.isArray(values[name]) && !def.allowed.includes(String(values[name]))) {
        ok = false;
        delete values[name];
        constraints.push({ type: "oneOf", allowed: def.allowed });
      }
      if (!ok) valid = false;
      parameters[name] = { result: ok ? "VALID" : "INVALID", evaluatedConstraints: constraints, required: def.required };
    }

    const planned: Array<{ type: "addObject" | "modifyObject"; objectType: string; pk: string; row: Json }> = [];
    for (const rule of action.rules) {
      const ot = this.model.objectTypes[rule.objectType];
      if (!ot) throw new InProcessFoundryError("OBJECT_TYPE_NOT_FOUND", `Unknown object type ${rule.objectType}`, 404);
      if (rule.type === "addObject") {
        const row: Json = {};
        for (const [prop, src] of Object.entries(rule.propertyValues)) {
          const val = src.type === "parameterId" ? values[src.parameterId!] : src.value;
          if (val !== undefined) row[prop] = val;
        }
        const pkRaw = row[ot.primaryKey];
        // String or integer keys; the slot uses the key's string form, the row keeps the typed value.
        const pk = typeof pkRaw === "number" && Number.isSafeInteger(pkRaw) ? String(pkRaw) : pkRaw;
        if (typeof pk !== "string" || pk.length === 0) {
          valid = false;
          parameters[ot.primaryKey] = {
            result: "INVALID",
            evaluatedConstraints: [{ type: "required", reason: "primary key required" }],
            required: true,
          };
        } else if (this.entries.has(this.slotKey(ot.apiName, pk))) {
          valid = false;
          parameters[ot.primaryKey] = {
            result: "INVALID",
            evaluatedConstraints: [{ type: "duplicatePrimaryKey" }],
            required: true,
          };
        } else {
          planned.push({ type: "addObject", objectType: ot.apiName, pk, row });
        }
      } else {
        const pk = values[rule.objectParameter ?? "objectToModifyParameter"] as string | undefined;
        if (!pk) {
          valid = false;
        } else {
          const existing = this.readRow(ot.apiName, pk);
          const pkParam = values[ot.primaryKey];
          if (!existing && rule.type === "addOrModifyObject" && pkParam !== undefined && String(pkParam) !== pk) {
            // maker also emits a primary-key parameter; it must name the same object.
            valid = false;
            parameters[ot.primaryKey] = {
              result: "INVALID",
              evaluatedConstraints: [{ type: "primaryKeyMismatch" }],
              required: true,
            };
          } else if (!existing && rule.type === "addOrModifyObject") {
            const integerKey = ["integer", "short", "byte", "long"].includes(ot.properties[ot.primaryKey]?.dataType?.type);
            if (integerKey && !/^-?\d+$/.test(pk)) {
              valid = false;
              continue;
            }
            const row: Json = { [ot.primaryKey]: integerKey ? Number(pk) : pk };
            for (const [prop, src] of Object.entries(rule.propertyValues)) {
              const val = src.type === "parameterId" ? values[src.parameterId!] : src.value;
              if (val !== undefined) row[prop] = val;
            }
            planned.push({ type: "addObject", objectType: ot.apiName, pk, row });
          } else if (!existing) {
            valid = false;
          } else {
            const nextRow: Json = { ...existing };
            for (const [prop, src] of Object.entries(rule.propertyValues)) {
              const val = src.type === "parameterId" ? values[src.parameterId!] : src.value;
              if (val !== undefined) nextRow[prop] = val;
            }
            planned.push({ type: "modifyObject", objectType: ot.apiName, pk, row: nextRow });
          }
        }
      }
    }

    const customValidator = this.resolveActionValidator(action.apiName);
    if (customValidator) {
      const check = customValidator({ action, rawParams, values, host: this });
      if (check) {
        if (!check.valid) valid = false;
        if (Array.isArray(check.submissionCriteria)) {
          submissionCriteria.push(...check.submissionCriteria);
        }
        if (check.parameterErrors) {
          for (const [pName, errs] of Object.entries(check.parameterErrors)) {
            valid = false;
            const prev = parameters[pName] ?? { result: "VALID", evaluatedConstraints: [], required: action.parameters[pName]?.required ?? false };
            parameters[pName] = {
              ...prev,
              result: "INVALID",
              evaluatedConstraints: [...(prev.evaluatedConstraints ?? []), ...errs],
            };
          }
        }
      }
    }

    return {
      validation: { result: valid ? "VALID" : "INVALID", submissionCriteria, parameters },
      planned,
    };
  }

  readonly fetchFn: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new InProcessFoundryError("INVALID_URL", `Invalid URL: ${rawUrl}`, 400);
    }

    if (url.origin !== VIRTUAL_ORIGIN) {
      this.networkAttempts += 1;
      throw new InProcessFoundryError(
        "EXTERNAL_NETWORK_FORBIDDEN",
        `Refusing non-virtual origin ${url.origin} inside restricted-wasm-v1 in-process OSDK host`,
        403,
      );
    }

    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    const jsonRes = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });

    try {
      if (!url.pathname.startsWith("/api/v2/ontologies")) {
        return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "RouteNotFound", parameters: {} });
      }
      let parts: string[];
      try {
        parts = url.pathname.slice("/api/v2/".length).split("/").map(decodeURIComponent);
      } catch {
        throw new InProcessFoundryError("INVALID_ARGUMENT", "Malformed percent-encoding in path", 400);
      }
      if (parts.length === 1 || (parts.length === 2 && parts[1] === "")) {
        return jsonRes(200, {
          data: [
            {
              apiName: this.model.apiName,
              displayName: this.model.displayName,
              description: this.model.description,
              rid: this.model.rid,
            },
          ],
        });
      }

      const rid = parts[1];
      if (rid !== this.model.rid && rid !== this.model.apiName) {
        return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "OntologyNotFound", parameters: { ontologyRid: rid } });
      }

      const collection = parts[2];
      const a = parts[3];
      const b = parts[4];
      const c = parts[5];
      const d = parts[6];
      const e = parts[7];

      if (collection === undefined && method === "GET") {
        return jsonRes(200, {
          apiName: this.model.apiName,
          displayName: this.model.displayName,
          description: this.model.description,
          rid: this.model.rid,
        });
      }
      if (collection === "fullMetadata" && method === "GET") {
        return jsonRes(200, {
          ontology: {
            apiName: this.model.apiName,
            displayName: this.model.displayName,
            description: this.model.description,
            rid: this.model.rid,
          },
          objectTypes: Object.fromEntries(
            Object.values(this.model.objectTypes).map((ot) => [ot.apiName, this.fullMetadataWire(ot)]),
          ),
          actionTypes: Object.fromEntries(
            Object.values(this.model.actionTypes).map((act) => [act.apiName, this.actionTypeWire(act)]),
          ),
          queryTypes: Object.fromEntries(
            [...this.queries.values()].map((q) => [q.metadata.apiName, this.queryTypeWire(q)]),
          ),
          interfaceTypes: Object.fromEntries(
            Object.values(this.model.interfaceTypes).map((iface) => [iface.apiName, this.interfaceTypeWire(iface)]),
          ),
          sharedPropertyTypeMapping: Object.fromEntries(
            Object.values(this.model.sharedPropertyTypes).map((spt) => [
              spt.apiName,
              {
                rid: `ri.ontology.yataverse.shared-property-type.${this.model.id}.${spt.apiName}`,
                apiName: spt.apiName,
                displayName: spt.displayName,
                description: spt.description,
                dataType: spt.dataType,
              },
            ]),
          ),
          valueTypes: {},
        });
      }
      if (collection === "interfaceTypes" && method === "GET") {
        if (!a) {
          return jsonRes(200, {
            data: Object.values(this.model.interfaceTypes).map((iface) => this.interfaceTypeWire(iface)),
          });
        }
        const iface = this.model.interfaceTypes[a];
        if (!iface) {
          return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "InterfaceTypeNotFound", parameters: { interfaceType: a } });
        }
        return jsonRes(200, this.interfaceTypeWire(iface));
      }
      if (collection === "queryTypes" && method === "GET") {
        if (!a) {
          return jsonRes(200, { data: [...this.queries.values()].map((q) => this.queryTypeWire(q)) });
        }
        const query = this.queries.get(a);
        if (!query) {
          return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "QueryNotFound", parameters: { queryApiName: a } });
        }
        return jsonRes(200, this.queryTypeWire(query));
      }
      if (collection === "objectTypes" && method === "GET") {
        if (!a) {
          return jsonRes(200, { data: Object.values(this.model.objectTypes).map((ot) => this.objectTypeWire(ot)) });
        }
        const ot = this.model.objectTypes[a];
        if (!ot) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "ObjectTypeNotFound", parameters: { objectType: a } });
        if (!b) return jsonRes(200, this.objectTypeWire(ot));
        if (b === "fullMetadata") return jsonRes(200, this.fullMetadataWire(ot));
        if (b === "outgoingLinkTypes") {
          const links = this.model.links.filter((l) => l.sourceType === ot.apiName);
          return jsonRes(200, {
            data: links.map((l) => ({
              apiName: l.apiName,
              displayName: l.displayName,
              status: "ACTIVE",
              objectTypeApiName: l.targetType,
              cardinality: l.cardinality,
              ...(l.cardinality === "ONE" ? { foreignKeyPropertyApiName: l.foreignKeyProperty } : {}),
            })),
          });
        }
      }
      if (collection === "actionTypes" && method === "GET") {
        if (!a) {
          return jsonRes(200, { data: Object.values(this.model.actionTypes).map((act) => this.actionTypeWire(act)) });
        }
        const action = this.resolveAction(a);
        if (!action) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "ActionTypeNotFound", parameters: { actionType: a } });
        return jsonRes(200, this.actionTypeWire(action));
      }

      const rawBody = init?.body ? (typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body as ArrayBuffer)) : "";
      const body = rawBody ? (JSON.parse(rawBody) as Json) : {};

      if (collection === "interfaces" && a) {
        const iface = this.model.interfaceTypes[a];
        if (!iface) {
          return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "InterfaceTypeNotFound", parameters: { interfaceType: a } });
        }
        const mappings = this.interfaceToObjectTypeMappingsFor(a);
        if (method === "GET" && (!b || b === "objects")) {
          const hits = this.evaluateObjectSet({ type: "interfaceBase", interfaceType: a });
          const selectParam = url.searchParams.getAll("select");
          const select = selectParam.length > 0 ? selectParam : undefined;
          const pageSizeParam = url.searchParams.get("pageSize");
          const pageTokenParam = url.searchParams.get("pageToken") ?? undefined;
          const { page, nextPageToken, totalCount } = this.sortAndPaginate(
            hits,
            undefined,
            pageSizeParam ? Number(pageSizeParam) : undefined,
            pageTokenParam,
            a,
          );
          return jsonRes(200, {
            data: page.map((h) => this.wireObject(h.type, h.row, select, url.searchParams.get("excludeRid") === "true", true)),
            totalCount,
            ...(nextPageToken ? { nextPageToken } : {}),
            ...mappings,
          });
        }
        if (method === "POST" && (b === "search" || b === "objects")) {
          const baseSet = { type: "interfaceBase", interfaceType: a };
          const hits = this.evaluateObjectSet(body.where ? { type: "filter", objectSet: baseSet, where: body.where } : baseSet, a);
          const select = Array.isArray(body.select) && body.select.length > 0 ? body.select : undefined;
          const { page, nextPageToken, totalCount } = this.sortAndPaginate(hits, body.orderBy, body.pageSize, body.pageToken, a);
          return jsonRes(200, {
            data: page.map((h) => this.wireObject(h.type, h.row, select, body.excludeRid === true, true)),
            totalCount,
            ...(nextPageToken ? { nextPageToken } : {}),
            ...mappings,
          });
        }
      }

      if (collection === "objects" && a) {
        const ot = this.model.objectTypes[a];
        if (!ot) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "ObjectTypeNotFound", parameters: { objectType: a } });
        if (method === "GET" && !b) {
          const rows = this.readAllRows(a);
          return jsonRes(200, { data: rows.map((r) => this.wireObject(a, r)), totalCount: String(rows.length) });
        }
        if (method === "GET" && b && !c) {
          const row = this.readRow(a, b);
          if (!row) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "ObjectNotFound", parameters: { primaryKey: b } });
          return jsonRes(200, this.wireObject(a, row));
        }
        if (method === "GET" && b && c === "links" && d) {
          const sourceRow = this.readRow(a, b);
          if (!sourceRow) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "ObjectNotFound", parameters: { primaryKey: b } });
          const link = this.model.links.find((l) => l.sourceType === a && l.apiName === d);
          if (!link) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "LinkTypeNotFound", parameters: { linkType: d } });
          const fkVal = sourceRow[link.sourceKey];
          const targetRows = fkVal === undefined
            ? []
            : this.readAllRows(link.targetType).filter((candidate) => candidate[link.targetKey] === fkVal);
          if (e) {
            const targetOt = this.model.objectTypes[link.targetType];
            const found = targetRows.find((r) => String(r[targetOt.primaryKey]) === e);
            if (!found) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "LinkedObjectNotFound", parameters: { linkedObjectPrimaryKey: e } });
            return jsonRes(200, this.wireObject(link.targetType, found));
          }
          const hits = targetRows.map((row) => ({ type: link.targetType, row }));
          const pageSizeParam = url.searchParams.get("pageSize");
          const pageTokenParam = url.searchParams.get("pageToken") ?? undefined;
          const { page, nextPageToken, totalCount } = this.sortAndPaginate(
            hits,
            undefined,
            pageSizeParam ? Number(pageSizeParam) : undefined,
            pageTokenParam,
          );
          return jsonRes(200, {
            data: page.map((h) => this.wireObject(h.type, h.row, undefined, url.searchParams.get("excludeRid") === "true")),
            totalCount,
            ...(nextPageToken ? { nextPageToken } : {}),
          });
        }
        if (method === "POST" && b === "search") {
          const hits = this.evaluateObjectSet(
            body.where ? { type: "filter", objectSet: { type: "base", objectType: a }, where: body.where } : { type: "base", objectType: a },
          );
          const select = Array.isArray(body.select) && body.select.length > 0 ? body.select : undefined;
          const { page, nextPageToken, totalCount } = this.sortAndPaginate(hits, body.orderBy, body.pageSize, body.pageToken);
          return jsonRes(200, {
            data: page.map((h) => this.wireObject(h.type, h.row, select, body.excludeRid === true)),
            totalCount,
            ...(nextPageToken ? { nextPageToken } : {}),
          });
        }
      }

      if (collection === "objectSets" && method === "POST") {
        if (a === "loadObjects" || a === "loadObjectsMultipleObjectTypes" || a === "loadObjectsOrInterfaces") {
          const ifaceScope = this.extractInterfaceScope(body.objectSet);
          const hits = this.evaluateObjectSet(body.objectSet, ifaceScope);
          const selectFromV2: string[] = Array.isArray(body.selectV2)
            ? body.selectV2
              .map((entry: Json) => (typeof entry?.apiName === "string" ? entry.apiName : entry?.propertyIdentifier?.apiName))
              .filter((x: unknown): x is string => typeof x === "string")
            : [];
          const select = Array.isArray(body.select) && body.select.length > 0
            ? body.select
            : selectFromV2.length > 0
              ? selectFromV2
              : undefined;
          const { page, nextPageToken, totalCount } = this.sortAndPaginate(hits, body.orderBy, body.pageSize, body.pageToken, ifaceScope);
          const mappings = this.interfaceToObjectTypeMappingsFor(ifaceScope);
          return jsonRes(200, {
            data: page.map((h) => {
              const mappedSelect = select && ifaceScope
                ? select.map((prop: string) => this.resolvePropertyField(h.type, prop, ifaceScope))
                : select;
              return this.wireObject(h.type, h.row, mappedSelect, body.excludeRid === true);
            }),
            totalCount,
            ...(nextPageToken ? { nextPageToken } : {}),
            ...(a !== "loadObjects" ? mappings : {}),
          });
        }
        if (a === "loadLinks") {
          const sourceHits = this.evaluateObjectSet(body.objectSet);
          const requestedLinks: string[] = Array.isArray(body.links) ? body.links : [];
          const data = sourceHits.map((hit) => {
            const sourceOt = this.model.objectTypes[hit.type];
            const linkedObjects: Array<{ targetObject: { __apiName: string; __primaryKey: unknown }; linkType: string }> = [];
            for (const linkName of requestedLinks) {
              const link = this.model.links.find((l) => l.sourceType === hit.type && l.apiName === linkName);
              if (!link) continue;
              const fkVal = hit.row[link.sourceKey];
              if (fkVal === undefined) continue;
              const targetOt = this.model.objectTypes[link.targetType];
              for (const candidate of this.readAllRows(link.targetType)) {
                if (candidate[link.targetKey] === fkVal) {
                  linkedObjects.push({
                    targetObject: { __apiName: link.targetType, __primaryKey: candidate[targetOt.primaryKey] },
                    linkType: linkName,
                  });
                }
              }
            }
            return {
              sourceObject: { __apiName: hit.type, __primaryKey: hit.row[sourceOt.primaryKey] },
              linkedObjects,
            };
          });
          return jsonRes(200, { data });
        }
        if (a === "aggregate") {
          const hits = this.evaluateObjectSet(body.objectSet);
          return jsonRes(200, { data: [{ metrics: { count: hits.length } }], accuracy: "EXACT" });
        }
      }

      if (collection === "queries" && method === "POST" && a && b === "execute") {
        const query = this.queries.get(a);
        if (!query) {
          return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "QueryNotFound", parameters: { queryApiName: a } });
        }
        const params = (body.parameters ?? {}) as Json;
        this.guard?.(params, `query:${a}`);
        for (const [pName, pDef] of Object.entries(query.metadata.parameters)) {
          if (pDef.required && (params[pName] === undefined || params[pName] === null)) {
            throw new InProcessFoundryError("INVALID_ARGUMENT", `Missing required query parameter ${pName}`, 400);
          }
        }
        const value = await query.execute(params, this);
        return jsonRes(200, { value });
      }

      if (collection === "actions" && method === "POST" && a && b === "apply") {
        const action = this.resolveAction(a);
        if (!action) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "ActionTypeNotFound", parameters: { actionType: a } });
        return await this.exclusive(async () => {
          const { validation, planned } = this.validateAndPlan(action, body.parameters ?? {});
          if (validation.result === "INVALID" || body.options?.mode === "VALIDATE_ONLY") {
            return jsonRes(200, { validation });
          }
          // Seal everything first; only then assign commit order and apply, so a failure changes nothing.
          const sealed = [];
          for (const p of planned) sealed.push({ ...p, slot: this.slotKey(p.objectType, p.pk), ...(await this.sealRow(p.objectType, p.pk, p.row)) });
          const staged = sealed.map((item) => {
            this.commitSeq += 1;
            this.headCid = sha256Hex(`${this.headCid}:${item.cid}:${this.commitSeq}`);
            const entry: CommittedEnvelopeEntry = { cid: item.cid, envelope: item.envelope, recordKind: item.objectType, logicalId: item.pk, seq: this.commitSeq };
            const replaced = this.entries.get(item.slot);
            if (replaced) this.usedNonces.delete(replaced.envelope.nonceHex);
            this.entries.set(item.slot, entry);
            this.rows.set(item.slot, structuredClone(item.row));
            return { type: item.type, objectType: item.objectType, pk: item.pk };
          });
          const wantsEdits = typeof body.options?.returnEdits === "string" && body.options.returnEdits !== "NONE";
          if (wantsEdits) {
            const edits = staged.map((s) => ({ type: s.type, primaryKey: s.pk, objectType: s.objectType }));
            return jsonRes(200, {
              validation,
              edits: {
                type: "edits",
                edits,
                addedObjectCount: edits.filter((e) => e.type === "addObject").length,
                modifiedObjectsCount: edits.filter((e) => e.type === "modifyObject").length,
                deletedObjectsCount: 0,
                addedLinksCount: 0,
                deletedLinksCount: 0,
              },
            });
          }
          return jsonRes(200, { validation });
        });
      }

      if (collection === "actions" && method === "POST" && a && b === "applyBatch") {
        const action = this.resolveAction(a);
        if (!action) return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "ActionTypeNotFound", parameters: { actionType: a } });
        return await this.exclusive(async () => {
          const requests: Array<{ parameters?: Json }> = Array.isArray(body.requests) ? body.requests : [];
          const allEdits: Array<{ type: "addObject" | "modifyObject"; primaryKey: string; objectType: string }> = [];
          for (const req of requests) {
            const { validation, planned } = this.validateAndPlan(action, req.parameters ?? {});
            if (validation.result === "INVALID") {
              throw new InProcessFoundryError("ACTION_VALIDATION_FAILED", `Batch action ${action.apiName} validation failed`, 400);
            }
            const sealed = [];
            for (const p of planned) sealed.push({ ...p, slot: this.slotKey(p.objectType, p.pk), ...(await this.sealRow(p.objectType, p.pk, p.row)) });
            for (const item of sealed) {
              this.commitSeq += 1;
              this.headCid = sha256Hex(`${this.headCid}:${item.cid}:${this.commitSeq}`);
              const entry: CommittedEnvelopeEntry = { cid: item.cid, envelope: item.envelope, recordKind: item.objectType, logicalId: item.pk, seq: this.commitSeq };
              const replaced = this.entries.get(item.slot);
              if (replaced) this.usedNonces.delete(replaced.envelope.nonceHex);
              this.entries.set(item.slot, entry);
              this.rows.set(item.slot, structuredClone(item.row));
              allEdits.push({ type: item.type, primaryKey: item.pk, objectType: item.objectType });
            }
          }
          const wantsEdits = typeof body.options?.returnEdits === "string" && body.options.returnEdits !== "NONE";
          if (wantsEdits) {
            return jsonRes(200, {
              edits: {
                type: "edits",
                edits: allEdits,
                addedObjectCount: allEdits.filter((e) => e.type === "addObject").length,
                modifiedObjectsCount: allEdits.filter((e) => e.type === "modifyObject").length,
                deletedObjectsCount: 0,
                addedLinksCount: 0,
                deletedLinksCount: 0,
              },
            });
          }
          return jsonRes(200, {});
        });
      }

      return jsonRes(404, { errorCode: "NOT_FOUND", errorName: "RouteNotFound", parameters: { path: url.pathname } });
    } catch (err) {
      if (err instanceof InProcessFoundryError) {
        return jsonRes(err.status, { errorCode: err.code, errorName: err.code, message: err.message, parameters: {} });
      }
      throw err;
    }
  };
}
