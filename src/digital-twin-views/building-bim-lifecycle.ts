// @itonami/series-app/digital-twin-views — Phase 6: Public-Photo BIM & 9-Domain
// Building Lifecycle SDK. Pure, zero-external-runtime-dependency.
// Proposal-only what-if; never grants authority; fail-closed epistemic/PII/E2EE validators.

// ── Core Enums & Constants ───────────────────────────────────────────────────

export type BuildingLifecycleDomainId =
  | "bim-structure"
  | "mep-equipment"
  | "aec-supply-chain"
  | "land-valuation-rights"
  | "property-management-maintenance"
  | "tenant-occupancy"
  | "contracts-leases-sla"
  | "insurance-hazard-pml"
  | "esg-statutes";

export const BUILDING_LIFECYCLE_DOMAINS: readonly BuildingLifecycleDomainId[] = Object.freeze([
  "bim-structure",
  "mep-equipment",
  "aec-supply-chain",
  "land-valuation-rights",
  "property-management-maintenance",
  "tenant-occupancy",
  "contracts-leases-sla",
  "insurance-hazard-pml",
  "esg-statutes",
]);

export type DataVisibilityTier = "observed-public" | "hypothesis-public" | "private-e2ee";

export type OwnerEntityKind =
  | "corporate-nta"
  | "j-reit-trust"
  | "public-authority"
  | "natural-person-redacted";

export type ContractFormKind =
  | "ordinary-lease"
  | "fixed-term-lease"
  | "temporary-use"
  | "master-lease-passthrough"
  | "master-lease-guaranteed"
  | "fixed-term-land-lease"
  | "lump-sum-construction"
  | "design-build"
  | "cm-contract"
  | "fm-full-maintenance"
  | "pog-maintenance"
  | "pfi-designated-manager"
  | "ppa-energy";

export type InsurancePolicyKind =
  | "fire-all-risk"
  | "earthquake-extension"
  | "parametric-disaster"
  | "facility-liability"
  | "elevator-liability"
  | "machinery-breakdown"
  | "car-ear-construction"
  | "business-interruption"
  | "defect-warranty"
  | "cyber-bems-ot";

export type StatutoryInspectionKind =
  | "bsa-art12-building"
  | "bsa-art12-equipment"
  | "bsa-art12-fire-door"
  | "bsa-art12-elevator"
  | "fire-act-art17-3-3"
  | "electricity-business-act"
  | "building-sanitation-act"
  | "fluorocarbon-act";

export const JP_BUILDING_LAW_IDS = Object.freeze({
  buildingStandardsAct: "325AC0000000201",
  fireServiceAct: "323AC1000000186",
  electricityBusinessAct: "339AC0000000170",
  constructionBusinessAct: "324AC0000000100",
  airPollutionControlAct: "343AC0000000097",
} as const);

export interface ValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

// ── 9-Domain Structured Contracts ────────────────────────────────────────────

export interface PhotoReconstructedBimElement {
  readonly elementId: string;
  readonly buildingId: string;
  readonly ifcClass:
    | "IfcBuilding"
    | "IfcBuildingStorey"
    | "IfcSpace"
    | "IfcColumn"
    | "IfcBeam"
    | "IfcSlab"
    | "IfcCurtainWall"
    | "IfcRoofEquipment";
  readonly visibilityTier: "observed-public" | "hypothesis-public";
  readonly epistemicStatus: "observed" | "public-record" | "hypothesis";
  readonly observedPromotionForbidden: boolean;
  readonly confidence?: number;
  readonly falsifiers: readonly string[];
  readonly promptSha256?: string;
  readonly sourcePhotoLicenseVerified: boolean;
  readonly commercialOk: boolean;
}

export interface BuildingEquipmentAsset {
  readonly assetId: string;
  readonly buildingId: string;
  readonly category:
    | "elevator"
    | "hvac-chiller"
    | "dhc-heat"
    | "cubicle-power"
    | "backup-generator"
    | "fire-suppression"
    | "water-pump"
    | "telecom-mdf";
  readonly unspscCode: string;
  readonly manufacturerCorporateNumber?: string;
  readonly usefulLifeYears: number;
  readonly activeRecallNoticeId?: string;
  readonly nextInspectionDueIso?: string;
  readonly inspectionOverdue: boolean;
}

export interface BuildingOwnershipValuation {
  readonly buildingId: string;
  readonly ownerKind: OwnerEntityKind;
  readonly corporateNumber13?: string;
  readonly ownerDisplayLabel: string;
  readonly containsNaturalPersonPii: boolean;
  readonly landPriceYenPerSqm?: number;
  readonly rosenkaYenPerSqm?: number;
  readonly pmlPercent?: number;
  readonly noiYieldPercent?: number;
  readonly titleRight:
    | "ownership"
    | "condominium"
    | "ordinary-leasehold"
    | "fixed-term-leasehold"
    | "trust-beneficiary";
}

export interface BuildingContractRecord {
  readonly contractId: string;
  readonly buildingId: string;
  readonly form: ContractFormKind;
  readonly visibilityTier: DataVisibilityTier;
  readonly publicSummaryOnly: boolean;
  readonly privatePackCid?: string;
  readonly dekKeyRef?: string;
  readonly forceMajeureRentRelief?: boolean;
  readonly maintenanceSlaHours?: number;
  readonly containsRawContractText: boolean;
}

export interface BuildingInsuranceRecord {
  readonly policyId: string;
  readonly buildingId: string;
  readonly kind: InsurancePolicyKind;
  readonly visibilityTier: DataVisibilityTier;
  readonly insurerCorporateNumber13?: string;
  readonly sumInsuredYen?: number;
  readonly deductibleYen?: number;
  readonly excludesUninspectedEquipment: boolean;
  readonly pmlPercent?: number;
  readonly coversFlood: boolean;
  readonly coversBusinessInterruption: boolean;
}

export interface SingleBuildingLazyBimPlan {
  readonly activeScaleBand: string;
  readonly selectedBuildingId: string | null;
  readonly shouldFetchBimBlock: boolean;
  readonly shouldFetchLifecycleGraph: boolean;
  readonly estimatedBytesToFetch: number;
  readonly skippedReason: string | null;
}

export interface BuildingCompoundWhatIfInput {
  readonly scenario:
    | "flood-substation-bi"
    | "elevator-recall-overdue-inspection"
    | "zeb-retrofit-valuation";
  readonly buildingId: string;
  readonly floodDepthMeters?: number;
  readonly backupGenHours?: number;
  readonly affectedEquipment: readonly BuildingEquipmentAsset[];
  readonly insurancePolicies: readonly BuildingInsuranceRecord[];
  readonly contracts: readonly BuildingContractRecord[];
  readonly capexYen?: number;
  readonly expectedNoiDeltaPercent?: number;
}

export interface BuildingCompoundWhatIfResult {
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly scenario: string;
  readonly buildingId: string;
  readonly riskLevel: "low" | "elevated" | "critical";
  readonly triggeredStatuteLawIds: readonly string[];
  readonly insuranceExclusionWarnings: readonly string[];
  readonly impactedContractIds: readonly string[];
  readonly summaryNotes: readonly string[];
}

// ── Pure Fail-Closed Validators & Evaluators ─────────────────────────────────

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const NTA_CORP_RE = /^[1-9]\d{12}$/;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_RE = /(?:\+81|0\d{1,4})[-\s]?\d{2,4}[-\s]?\d{3,4}/;

const COARSE_ZERO_BYTE_BANDS = new Set([
  "L4",
  "L3.5",
  "L3",
  "L2.5",
  "L2",
  "L1",
  "L0.5",
  "L0",
  "L-0.5",
  "L-1",
  "L-1.5",
]);

const DEFAULT_BIM_BLOCK_BYTES = 262_144;
const LIFECYCLE_GRAPH_BYTES = 65_536;

/** Validates a 13-digit Japanese NTA Corporate Number check digit (right-to-left weights 1,2). */
export function isValidNtaCorporateNumber13(value: string): boolean {
  if (!NTA_CORP_RE.test(value)) return false;
  const checkDigit = Number(value[0]);
  let sum = 0;
  for (let pos = 1; pos <= 12; pos++) {
    const digit = Number(value[13 - pos]);
    const weight = pos % 2 === 1 ? 1 : 2;
    sum += digit * weight;
  }
  return checkDigit === 9 - (sum % 9);
}

/** Fail-closed validator for photo-reconstructed BIM elements and epistemic boundaries. */
export function validatePhotoBimElement(el: PhotoReconstructedBimElement): ValidationResult {
  const errors: string[] = [];
  if (el.elementId.trim().length === 0) errors.push("elementId must be non-empty");
  if (el.buildingId.trim().length === 0) errors.push("buildingId must be non-empty");
  if (el.sourcePhotoLicenseVerified !== true) {
    errors.push("sourcePhotoLicenseVerified must be true");
  }
  if (el.commercialOk !== true) errors.push("commercialOk must be true");
  if (el.confidence !== undefined) {
    if (!Number.isFinite(el.confidence) || el.confidence < 0 || el.confidence > 1) {
      errors.push("confidence must be finite within [0, 1]");
    }
  }
  if (el.promptSha256 !== undefined && !SHA256_HEX_RE.test(el.promptSha256)) {
    errors.push("promptSha256 must be 64 lowercase hex characters");
  }
  if (el.epistemicStatus === "hypothesis") {
    if (el.visibilityTier === "observed-public") {
      errors.push("hypothesis element cannot use visibilityTier 'observed-public'");
    }
    if (el.observedPromotionForbidden !== true) {
      errors.push("hypothesis element must set observedPromotionForbidden=true");
    }
    if (!el.falsifiers.some((f) => f.trim().length > 0)) {
      errors.push("hypothesis element must include at least one non-empty falsifier");
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Fail-closed validator for natural-person PII redaction and NTA Corporate Numbers. */
export function validateOwnerPiiAndCorporate(owner: BuildingOwnershipValuation): ValidationResult {
  const errors: string[] = [];
  if (owner.buildingId.trim().length === 0) errors.push("buildingId must be non-empty");
  if (owner.ownerDisplayLabel.trim().length === 0) {
    errors.push("ownerDisplayLabel must be non-empty");
  }
  if (owner.containsNaturalPersonPii === true) {
    errors.push("containsNaturalPersonPii must be false");
  }
  if (owner.ownerKind === "natural-person-redacted") {
    if (owner.corporateNumber13 !== undefined) {
      errors.push("natural-person-redacted owner must not carry corporateNumber13");
    }
    if (EMAIL_RE.test(owner.ownerDisplayLabel) || PHONE_RE.test(owner.ownerDisplayLabel)) {
      errors.push("natural-person-redacted ownerDisplayLabel must not contain raw email or phone");
    }
  } else if (owner.corporateNumber13 !== undefined) {
    if (!isValidNtaCorporateNumber13(owner.corporateNumber13)) {
      errors.push("corporateNumber13 failed NTA 13-digit check-digit validation");
    }
  }
  if (owner.pmlPercent !== undefined) {
    if (!Number.isFinite(owner.pmlPercent) || owner.pmlPercent < 0 || owner.pmlPercent > 100) {
      errors.push("pmlPercent must be finite within [0, 100]");
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Fail-closed validator enforcing the 3-tier public vs private-e2ee contract boundary. */
export function validateContractVisibilityBoundary(rec: BuildingContractRecord): ValidationResult {
  const errors: string[] = [];
  if (rec.contractId.trim().length === 0) errors.push("contractId must be non-empty");
  if (rec.buildingId.trim().length === 0) errors.push("buildingId must be non-empty");
  if (rec.visibilityTier !== "private-e2ee") {
    if (rec.containsRawContractText === true) {
      errors.push("raw contract text is forbidden outside private-e2ee tier");
    }
    if (rec.publicSummaryOnly !== true) {
      errors.push("public tiers must set publicSummaryOnly=true");
    }
  } else {
    if (!rec.dekKeyRef || rec.dekKeyRef.trim().length === 0) {
      errors.push("private-e2ee contract requires non-empty dekKeyRef");
    }
    if (!rec.privatePackCid || rec.privatePackCid.trim().length === 0) {
      errors.push("private-e2ee contract requires non-empty privatePackCid");
    }
    if (rec.publicSummaryOnly === true && rec.containsRawContractText === true) {
      errors.push("private-e2ee record cannot expose raw contract text in public summary");
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Scale-gated lazy BIM and 8-hop lifecycle-graph loader plan (0-byte outside L-2.5..L-4). */
export function planSingleBuildingLazyBimLoad(
  scaleBand: string,
  selectedBuildingId: string | null,
  bimBlockBytes: number = DEFAULT_BIM_BLOCK_BYTES,
): SingleBuildingLazyBimPlan {
  const selectedId =
    selectedBuildingId && selectedBuildingId.trim().length > 0
      ? selectedBuildingId.trim()
      : null;
  const safeBlockBytes =
    Number.isFinite(bimBlockBytes) && bimBlockBytes > 0 ? Math.floor(bimBlockBytes) : 0;

  if (COARSE_ZERO_BYTE_BANDS.has(scaleBand)) {
    return {
      activeScaleBand: scaleBand,
      selectedBuildingId: selectedId,
      shouldFetchBimBlock: false,
      shouldFetchLifecycleGraph: false,
      estimatedBytesToFetch: 0,
      skippedReason: "scale band outside street/building LOD (0-byte gate)",
    };
  }
  if (scaleBand === "L-2") {
    return {
      activeScaleBand: scaleBand,
      selectedBuildingId: selectedId,
      shouldFetchBimBlock: false,
      shouldFetchLifecycleGraph: false,
      estimatedBytesToFetch: 0,
      skippedReason: "L-2 district prism and land-price summary only",
    };
  }
  if (scaleBand === "L-2.5" || scaleBand === "L-3") {
    if (!selectedId) {
      return {
        activeScaleBand: scaleBand,
        selectedBuildingId: null,
        shouldFetchBimBlock: false,
        shouldFetchLifecycleGraph: false,
        estimatedBytesToFetch: 0,
        skippedReason: "no building selected",
      };
    }
    return {
      activeScaleBand: scaleBand,
      selectedBuildingId: selectedId,
      shouldFetchBimBlock: true,
      shouldFetchLifecycleGraph: false,
      estimatedBytesToFetch: safeBlockBytes,
      skippedReason: null,
    };
  }
  if (scaleBand === "L-4") {
    if (!selectedId) {
      return {
        activeScaleBand: scaleBand,
        selectedBuildingId: null,
        shouldFetchBimBlock: false,
        shouldFetchLifecycleGraph: false,
        estimatedBytesToFetch: 0,
        skippedReason: "no building selected",
      };
    }
    return {
      activeScaleBand: scaleBand,
      selectedBuildingId: selectedId,
      shouldFetchBimBlock: true,
      shouldFetchLifecycleGraph: true,
      estimatedBytesToFetch: safeBlockBytes + LIFECYCLE_GRAPH_BYTES,
      skippedReason: null,
    };
  }
  return {
    activeScaleBand: scaleBand,
    selectedBuildingId: selectedId,
    shouldFetchBimBlock: false,
    shouldFetchLifecycleGraph: false,
    estimatedBytesToFetch: 0,
    skippedReason: "unrecognized scale band (fail-closed)",
  };
}

const CONSTRUCTION_CONTRACT_FORMS = new Set<ContractFormKind>([
  "lump-sum-construction",
  "design-build",
  "cm-contract",
]);

const FM_CONTRACT_FORMS = new Set<ContractFormKind>([
  "fm-full-maintenance",
  "pog-maintenance",
  "pfi-designated-manager",
]);

/** Proposal-only compound building Vertex what-if evaluator across equipment, contracts, and insurance. */
export function evaluateBuildingCompoundWhatIf(
  input: BuildingCompoundWhatIfInput,
): BuildingCompoundWhatIfResult {
  const lawIds = new Set<string>();
  const warnings: string[] = [];
  const impacted = new Set<string>();
  const notes: string[] = [];
  let riskLevel: "low" | "elevated" | "critical" = "low";

  if (input.scenario === "flood-substation-bi") {
    const floodDepth = input.floodDepthMeters ?? 0;
    const hasFloodRisk = floodDepth >= 0.5;
    const hasCubicle = input.affectedEquipment.some((e) => e.category === "cubicle-power");
    const hasFireSystem = input.affectedEquipment.some((e) => e.category === "fire-suppression");
    const shortBackup = input.backupGenHours !== undefined && input.backupGenHours < 24;
    const overdueAssets = input.affectedEquipment.filter((e) => e.inspectionOverdue);

    if (hasFloodRisk) {
      lawIds.add(JP_BUILDING_LAW_IDS.buildingStandardsAct);
      notes.push(`flood depth ${floodDepth}m meets >= 0.5m hazard threshold`);
      if (hasCubicle || shortBackup) {
        lawIds.add(JP_BUILDING_LAW_IDS.electricityBusinessAct);
        notes.push("substation cubicle or <24h backup generator exposure detected");
      }
      if (hasFireSystem) {
        lawIds.add(JP_BUILDING_LAW_IDS.fireServiceAct);
        notes.push("fire suppression equipment potentially affected by flooding");
      }
      if (!input.insurancePolicies.some((p) => p.coversFlood)) {
        warnings.push("no insurance policy covers flood damage");
      }
      if (
        !input.insurancePolicies.some(
          (p) => p.coversBusinessInterruption || p.kind === "business-interruption",
        )
      ) {
        warnings.push("no insurance policy covers business interruption (BI)");
      }
      for (const c of input.contracts) {
        if (c.forceMajeureRentRelief === true) impacted.add(c.contractId);
        if ((hasCubicle || shortBackup) && c.maintenanceSlaHours !== undefined) {
          impacted.add(c.contractId);
        }
      }
    }
    if (overdueAssets.length > 0) {
      for (const p of input.insurancePolicies) {
        if (p.excludesUninspectedEquipment) {
          warnings.push(`policy ${p.policyId} excludes uninspected overdue equipment`);
        }
      }
    }
    if (floodDepth >= 1.0 || (hasFloodRisk && hasCubicle && (warnings.length > 0 || shortBackup))) {
      riskLevel = "critical";
    } else if (hasFloodRisk || shortBackup || warnings.length > 0) {
      riskLevel = "elevated";
    }
  } else if (input.scenario === "elevator-recall-overdue-inspection") {
    const recalled = input.affectedEquipment.filter(
      (e) => e.activeRecallNoticeId !== undefined && e.activeRecallNoticeId.trim().length > 0,
    );
    const overdue = input.affectedEquipment.filter((e) => e.inspectionOverdue);
    const flagged = [...recalled, ...overdue];

    if (flagged.length > 0) {
      lawIds.add(JP_BUILDING_LAW_IDS.buildingStandardsAct);
      notes.push(`recalled=${recalled.length}, overdue=${overdue.length} equipment assets`);
      if (flagged.some((e) => e.category === "fire-suppression")) {
        lawIds.add(JP_BUILDING_LAW_IDS.fireServiceAct);
      }
      if (
        flagged.some((e) => e.category === "cubicle-power" || e.category === "backup-generator")
      ) {
        lawIds.add(JP_BUILDING_LAW_IDS.electricityBusinessAct);
      }
      if (overdue.length > 0) {
        const overdueIds = overdue.map((e) => e.assetId).join(", ");
        for (const p of input.insurancePolicies) {
          if (p.excludesUninspectedEquipment) {
            warnings.push(
              `policy ${p.policyId} excludes uninspected equipment (overdue: ${overdueIds})`,
            );
          }
        }
      }
      for (const c of input.contracts) {
        if (FM_CONTRACT_FORMS.has(c.form) || c.maintenanceSlaHours !== undefined) {
          impacted.add(c.contractId);
        }
      }
    }
    if ((recalled.length > 0 && overdue.length > 0) || (overdue.length > 0 && warnings.length > 0)) {
      riskLevel = "critical";
    } else if (recalled.length > 0 || overdue.length > 0) {
      riskLevel = "elevated";
    }
  } else {
    const capex = input.capexYen ?? 0;
    const noiDelta = input.expectedNoiDeltaPercent ?? 0;
    const hasConstructionContract = input.contracts.some((c) =>
      CONSTRUCTION_CONTRACT_FORMS.has(c.form),
    );
    lawIds.add(JP_BUILDING_LAW_IDS.airPollutionControlAct);
    lawIds.add(JP_BUILDING_LAW_IDS.buildingStandardsAct);
    notes.push("asbestos pre-renovation survey required under Air Pollution Control Act");
    if (capex >= 5_000_000 || hasConstructionContract) {
      lawIds.add(JP_BUILDING_LAW_IDS.constructionBusinessAct);
      notes.push("Construction Business Act compliance triggered by CAPEX or construction contract");
    }
    if (capex > 0 && !input.insurancePolicies.some((p) => p.kind === "car-ear-construction")) {
      warnings.push("ZEB retrofit CAPEX lacks car-ear-construction policy coverage");
    }
    for (const c of input.contracts) {
      if (
        CONSTRUCTION_CONTRACT_FORMS.has(c.form) ||
        c.form === "ppa-energy" ||
        c.form === "fm-full-maintenance"
      ) {
        impacted.add(c.contractId);
      }
    }
    if (capex > 0 && noiDelta < 0 && warnings.length > 0) {
      riskLevel = "critical";
    } else if (capex > 0 || noiDelta < 0) {
      riskLevel = "elevated";
    }
    notes.push(`capexYen=${capex}, expectedNoiDeltaPercent=${noiDelta}`);
  }

  return {
    proposalOnly: true,
    grantsAuthority: false,
    scenario: input.scenario,
    buildingId: input.buildingId,
    riskLevel,
    triggeredStatuteLawIds: [...lawIds],
    insuranceExclusionWarnings: warnings,
    impactedContractIds: [...impacted],
    summaryNotes: notes,
  };
}
