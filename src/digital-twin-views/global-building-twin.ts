// @itonami/series-app/digital-twin-views — Phase 7: Global Spatial Router,
// Multi-Jurisdiction Law Crosswalk & 6-City + 195-Country Building BIM SDK.
// Pure, zero-external-runtime-dependency TypeScript.
// Proposal-only what-if; never grants authority; fail-closed registry & LOD gating.

import { isValidNtaCorporateNumber13 } from "./building-bim-lifecycle.ts";

// ── Multi-Jurisdiction & Global Region Types ─────────────────────────────────

export type GlobalJurisdictionCode = "JP" | "US" | "GB" | "FR" | "SG" | "AU" | "GLOBAL";

export type GlobalRegionId =
  | "jp-tokyo-marunouchi"
  | "us-nyc-midtown"
  | "gb-london-city"
  | "fr-paris-ladefense"
  | "sg-singapore-marina"
  | "au-sydney-cbd"
  | "global-195-fallback";

export type GlobalCorporateRegistryKind =
  | "gleif-lei-20"
  | "jp-nta-13"
  | "us-sec-cik"
  | "gb-companies-house"
  | "fr-insee-siren"
  | "sg-acra-uen"
  | "au-abn-11";

export interface GlobalRegionDescriptor {
  readonly regionId: GlobalRegionId;
  readonly jurisdiction: GlobalJurisdictionCode;
  readonly cityEn: string;
  readonly cityJa: string;
  readonly center: { readonly lat: number; readonly lon: number };
  /** Metro bounding box as [westLon, southLat, eastLon, northLat] (RFC 7946). */
  readonly bbox: readonly [number, number, number, number];
  readonly primary3dSource: string;
  readonly primaryValuationSource: string;
  readonly primaryWeatherProvider: string;
  readonly defaultCurrency: "JPY" | "USD" | "GBP" | "EUR" | "SGD" | "AUD";
  readonly flagshipBuildingCount: number;
}

export interface GlobalJurisdictionLawCrosswalk {
  readonly jurisdiction: GlobalJurisdictionCode;
  readonly buildingCodeRef: string;
  readonly fireSafetyRef: string;
  readonly leaseStatuteRef: string;
  readonly insuranceRegulatorRef: string;
  readonly carbonEnergyCodeRef: string;
  readonly isoStandardBridge: "ISO-19650 / IFC-4.3 / Brick / UNSPSC-v26";
}

export interface GlobalSpatialRoutePlan {
  readonly activeScaleBand: string;
  readonly resolvedRegionId: GlobalRegionId | null;
  readonly jurisdiction: GlobalJurisdictionCode | null;
  readonly shouldFetchRegionManifest: boolean;
  readonly shouldFetchBuildingsIndex: boolean;
  readonly shouldFetchSingleBuildingBim: boolean;
  readonly selectedBuildingId: string | null;
  readonly inactiveRegionsSkippedCount: number;
  readonly estimatedBytesToFetch: number;
}

export interface GlobalCorporateIdentifier {
  readonly registry: GlobalCorporateRegistryKind;
  readonly value: string;
  readonly legalName: string;
  readonly jurisdiction: GlobalJurisdictionCode;
}

export interface GlobalBuildingWhatIfInput {
  readonly scenario:
    | "hurricane-coastal-surge-bi"
    | "carbon-mandate-ll97-epbd"
    | "seismic-pml-multi-region";
  readonly regionId: GlobalRegionId;
  readonly jurisdiction: GlobalJurisdictionCode;
  readonly buildingId: string;
  readonly stormSurgeMeters?: number;
  readonly annualCo2KgPerSqm?: number;
  readonly pmlPercent?: number;
  readonly sumInsuredLocal?: number;
  readonly coversFloodOrSurge?: boolean;
  readonly coversBusinessInterruption?: boolean;
  readonly inspectionOverdue?: boolean;
}

export interface GlobalBuildingWhatIfResult {
  readonly proposalOnly: true;
  readonly grantsAuthority: false;
  readonly scenario: string;
  readonly regionId: GlobalRegionId;
  readonly jurisdiction: GlobalJurisdictionCode;
  readonly buildingId: string;
  readonly riskLevel: "low" | "elevated" | "critical";
  readonly triggeredCodeRefs: readonly string[];
  readonly insuranceWarnings: readonly string[];
  readonly summaryNotes: readonly string[];
}

export interface GlobalSpatialLazyLoadInput {
  readonly scaleBand: string;
  readonly lat: number;
  readonly lon: number;
  readonly selectedBuildingId?: string | null;
  readonly regionIndexBytes?: number;
  readonly buildingBimBytes?: number;
}

// ── Canonical 6-City Flagship & 195-Country Fallback Descriptors ─────────────

const ISO_STANDARD_BRIDGE = "ISO-19650 / IFC-4.3 / Brick / UNSPSC-v26" as const;

export const GLOBAL_FLAGSHIP_REGIONS: readonly GlobalRegionDescriptor[] = Object.freeze([
  Object.freeze({
    regionId: "jp-tokyo-marunouchi",
    jurisdiction: "JP",
    cityEn: "Tokyo (Marunouchi)",
    cityJa: "東京（丸の内）",
    center: Object.freeze({ lat: 35.6812, lon: 139.7671 }),
    bbox: Object.freeze([139.4, 35.4, 140.1, 35.95] as const),
    primary3dSource: "MLIT PLATEAU CityGML / 3D Tiles (CC BY 4.0)",
    primaryValuationSource: "MLIT ReinfoLib / NTA Rosenka Public Land Price",
    primaryWeatherProvider: "JMA Bosai Open JSON",
    defaultCurrency: "JPY",
    flagshipBuildingCount: 12,
  }),
  Object.freeze({
    regionId: "us-nyc-midtown",
    jurisdiction: "US",
    cityEn: "New York City (Midtown)",
    cityJa: "ニューヨーク（ミッドタウン）",
    center: Object.freeze({ lat: 40.7549, lon: -73.984 }),
    bbox: Object.freeze([-74.35, 40.45, -73.65, 40.98] as const),
    primary3dSource: "NYC DoITT 3D Building Model / Overture Maps Buildings",
    primaryValuationSource: "NYC DOF PLUTO & Property Valuation Roll",
    primaryWeatherProvider: "NOAA / NWS Weather API",
    defaultCurrency: "USD",
    flagshipBuildingCount: 12,
  }),
  Object.freeze({
    regionId: "gb-london-city",
    jurisdiction: "GB",
    cityEn: "London (City of London)",
    cityJa: "ロンドン（シティ）",
    center: Object.freeze({ lat: 51.5145, lon: -0.0886 }),
    bbox: Object.freeze([-0.55, 51.25, 0.35, 51.72] as const),
    primary3dSource: "Ordnance Survey OS NGD / OpenStreetMap 3D & Overture",
    primaryValuationSource: "HM Land Registry Price Paid & VOA Rating List",
    primaryWeatherProvider: "UK Met Office DataHub / Open-Meteo UKV",
    defaultCurrency: "GBP",
    flagshipBuildingCount: 10,
  }),
  Object.freeze({
    regionId: "fr-paris-ladefense",
    jurisdiction: "FR",
    cityEn: "Paris (La Défense)",
    cityJa: "パリ（ラ・デファンス）",
    center: Object.freeze({ lat: 48.8917, lon: 2.2417 }),
    bbox: Object.freeze([1.95, 48.62, 2.7, 49.08] as const),
    primary3dSource: "IGN BD TOPO 3D / Overture Maps Buildings (Etalab 2.0)",
    primaryValuationSource: "DGFiP DVF (Demandes de Valeurs Foncières)",
    primaryWeatherProvider: "Météo-France Open Data / Open-Meteo AROME",
    defaultCurrency: "EUR",
    flagshipBuildingCount: 10,
  }),
  Object.freeze({
    regionId: "sg-singapore-marina",
    jurisdiction: "SG",
    cityEn: "Singapore (Marina Bay)",
    cityJa: "シンガポール（マリーナベイ）",
    center: Object.freeze({ lat: 1.2804, lon: 103.8545 }),
    bbox: Object.freeze([103.58, 1.14, 104.12, 1.49] as const),
    primary3dSource: "SLA OneMap 3D / Virtual Singapore Open 3D & Overture",
    primaryValuationSource: "URA REALIS Public Transactions / IRAS Property Tax",
    primaryWeatherProvider: "NEA / MSS Data.gov.sg",
    defaultCurrency: "SGD",
    flagshipBuildingCount: 8,
  }),
  Object.freeze({
    regionId: "au-sydney-cbd",
    jurisdiction: "AU",
    cityEn: "Sydney (CBD)",
    cityJa: "シドニー（CBD）",
    center: Object.freeze({ lat: -33.8688, lon: 151.2093 }),
    bbox: Object.freeze([150.6, -34.2, 151.4, -33.5] as const),
    primary3dSource: "NSW Spatial Services 3D Digital Twin / Overture Maps",
    primaryValuationSource: "NSW Valuer General Land Values & Property Sales",
    primaryWeatherProvider: "Australian Bureau of Meteorology / Open-Meteo",
    defaultCurrency: "AUD",
    flagshipBuildingCount: 8,
  }),
]);

export const GLOBAL_195_FALLBACK_REGION: GlobalRegionDescriptor = Object.freeze({
  regionId: "global-195-fallback",
  jurisdiction: "GLOBAL",
  cityEn: "Global 195-Country Fallback",
  cityJa: "全世界195か国フォールバック",
  center: Object.freeze({ lat: 0, lon: 0 }),
  bbox: Object.freeze([-180, -90, 180, 90] as const),
  primary3dSource: "Overture Maps Buildings / OpenStreetMap 3D + GADM",
  primaryValuationSource: "World Bank / UN-Habitat / Local Public Cadastre Summary",
  primaryWeatherProvider: "WMO / Open-Meteo Global IFS/GFS",
  defaultCurrency: "USD",
  flagshipBuildingCount: 0,
});

// ── Multi-Jurisdiction Statutory & Regulatory Crosswalk ──────────────────────

export const GLOBAL_LAW_CROSSWALK: Readonly<
  Record<GlobalJurisdictionCode, GlobalJurisdictionLawCrosswalk>
> = Object.freeze({
  JP: Object.freeze({
    jurisdiction: "JP",
    buildingCodeRef: "Building Standards Act (e-Gov 325AC0000000201)",
    fireSafetyRef: "Fire Service Act (e-Gov 323AC1000000186)",
    leaseStatuteRef: "Act on Land and Building Leases (e-Gov 403AC0000000090)",
    insuranceRegulatorRef: "FSA Japan / Insurance Business Act (e-Gov 407AC0000000105)",
    carbonEnergyCodeRef: "Building Energy Efficiency Act (e-Gov 427AC0000000053 / ZEB)",
    isoStandardBridge: ISO_STANDARD_BRIDGE,
  }),
  US: Object.freeze({
    jurisdiction: "US",
    buildingCodeRef: "IBC / NYC Building Code (Title 28 NYC Admin. Code)",
    fireSafetyRef: "NFPA 101 / NYC Fire Code (Title 29 NYC Admin. Code)",
    leaseStatuteRef: "NY Real Property Law Art. 7 / Commercial Lease Common Law",
    insuranceRegulatorRef: "NY DFS / NAIC / FEMA NFIP",
    carbonEnergyCodeRef: "NYC Local Law 97 (LL97 Climate Mobilization Act) / ASHRAE 90.1",
    isoStandardBridge: ISO_STANDARD_BRIDGE,
  }),
  GB: Object.freeze({
    jurisdiction: "GB",
    buildingCodeRef: "UK Building Safety Act 2022 (UK BSA) / Building Regulations 2010",
    fireSafetyRef: "Regulatory Reform (Fire Safety) Order 2005 / Fire Safety Act 2021",
    leaseStatuteRef: "Landlord and Tenant Act 1954 (Part II Commercial Tenancies)",
    insuranceRegulatorRef: "PRA / FCA ICOBS / Flood Re",
    carbonEnergyCodeRef: "UK MEES / Building Regulations Part L Energy Conservation",
    isoStandardBridge: ISO_STANDARD_BRIDGE,
  }),
  FR: Object.freeze({
    jurisdiction: "FR",
    buildingCodeRef: "Code de la construction et de l'habitation (CCH) / Eurocodes",
    fireSafetyRef: "Règlement de sécurité ERP / IGH (Immeubles de Grande Hauteur)",
    leaseStatuteRef: "Code de commerce Art. L145-1 (Baux commerciaux / Loi Pinel)",
    insuranceRegulatorRef: "ACPR / Code des assurances (CatNat Regime)",
    carbonEnergyCodeRef: "EU EPBD (Directive 2024/1275) / Décret Tertiaire / RE2020",
    isoStandardBridge: ISO_STANDARD_BRIDGE,
  }),
  SG: Object.freeze({
    jurisdiction: "SG",
    buildingCodeRef: "Singapore Building Control Act 1989 (BCA)",
    fireSafetyRef: "Singapore Fire Safety Act 1993 (SCDF Fire Code)",
    leaseStatuteRef: "Conveyancing and Law of Property Act / Fair Tenancy Framework",
    insuranceRegulatorRef: "MAS Insurance Act 1966",
    carbonEnergyCodeRef: "BCA Green Mark 2021 / Mandatory Energy Improvement Regime",
    isoStandardBridge: ISO_STANDARD_BRIDGE,
  }),
  AU: Object.freeze({
    jurisdiction: "AU",
    buildingCodeRef: "National Construction Code (NCC / ABCB) & NSW EP&A Act",
    fireSafetyRef: "NCC Volume One Fire Safety / AS 1851 Routine Service",
    leaseStatuteRef: "NSW Retail Leases Act 1994 / Conveyancing Act 1919",
    insuranceRegulatorRef: "APRA / Insurance Contracts Act 1984",
    carbonEnergyCodeRef: "NABERS / Commercial Building Disclosure Act 2010 / NCC Section J",
    isoStandardBridge: ISO_STANDARD_BRIDGE,
  }),
  GLOBAL: Object.freeze({
    jurisdiction: "GLOBAL",
    buildingCodeRef: "ISO 2394 Structural Reliability / Local Statutory Building Code",
    fireSafetyRef: "ISO 23932 Fire Safety Engineering / NFPA International Baseline",
    leaseStatuteRef: "UNIDROIT / RICS Global Commercial Lease Standards",
    insuranceRegulatorRef: "IAIS Insurance Core Principles / Local Prudential Regulator",
    carbonEnergyCodeRef: "ISO 52000 EPB / CRREM / GHG Protocol Building Baseline",
    isoStandardBridge: ISO_STANDARD_BRIDGE,
  }),
});

// ── Corporate Registry Check-Digit Validators ────────────────────────────────

const GLEIF_LEI_RE = /^[0-9A-Z]{18}[0-9]{2}$/;
const US_SEC_CIK_RE = /^\d{1,10}$/;
const GB_COMPANIES_HOUSE_RE = /^([A-Z]{2}\d{6}|\d{8})$/;
const FR_INSEE_SIREN_RE = /^\d{9}$/;
const SG_ACRA_UEN_RE = /^[0-9A-Z]{9,10}$/;
const AU_ABN_RE = /^[1-9]\d{10}$/;
const AU_ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const;

const VALID_JURISDICTIONS = new Set<string>(Object.keys(GLOBAL_LAW_CROSSWALK));

/**
 * Validates a 20-character ISO 17442 GLEIF Legal Entity Identifier (LEI)
 * using exact ISO 7064 MOD-97-10 check-digit verification.
 */
export function isValidGleifLei20(lei: string): boolean {
  if (typeof lei !== "string" || !GLEIF_LEI_RE.test(lei)) return false;
  const checkDigits = Number(lei.slice(18, 20));
  if (checkDigits < 2 || checkDigits > 98) return false;

  let rem = 0;
  for (let i = 0; i < lei.length; i++) {
    const code = lei.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      rem = (rem * 10 + (code - 48)) % 97;
    } else {
      rem = (rem * 100 + (code - 55)) % 97;
    }
  }
  return rem === 1;
}

function isValidFrenchSiren9(value: string): boolean {
  if (!FR_INSEE_SIREN_RE.test(value) || value === "000000000") return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = value.length - 1; i >= 0; i--) {
    let digit = value.charCodeAt(i) - 48;
    if (doubleNext) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

function isValidAustralianAbn11(value: string): boolean {
  if (!AU_ABN_RE.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const digit = value.charCodeAt(i) - 48 - (i === 0 ? 1 : 0);
    sum += digit * AU_ABN_WEIGHTS[i]!;
  }
  return sum % 89 === 0;
}

/**
 * Fail-closed validator across GLEIF LEI-20 and all 6 national corporate registries.
 */
export function validateGlobalCorporateId(
  id: GlobalCorporateIdentifier,
): { readonly ok: boolean; readonly errors: readonly string[] } {
  const errors: string[] = [];
  if (typeof id.legalName !== "string" || id.legalName.trim().length === 0) {
    errors.push("legalName must be non-empty");
  }
  if (!VALID_JURISDICTIONS.has(id.jurisdiction)) {
    errors.push(`unsupported jurisdiction '${String(id.jurisdiction)}'`);
  }
  const value = typeof id.value === "string" ? id.value : "";
  if (value.trim().length === 0) {
    errors.push("value must be non-empty");
    return { ok: false, errors };
  }

  switch (id.registry) {
    case "gleif-lei-20":
      if (!isValidGleifLei20(value)) {
        errors.push("value failed ISO 17442 / ISO 7064 MOD-97-10 GLEIF LEI validation");
      }
      break;
    case "jp-nta-13":
      if (!isValidNtaCorporateNumber13(value)) {
        errors.push("value failed JP NTA 13-digit corporate number check-digit validation");
      }
      break;
    case "us-sec-cik":
      if (!US_SEC_CIK_RE.test(value) || /^0+$/.test(value)) {
        errors.push("value must be a non-zero 1-10 digit US SEC CIK");
      }
      break;
    case "gb-companies-house":
      if (!GB_COMPANIES_HOUSE_RE.test(value)) {
        errors.push("value must match UK Companies House format (^([A-Z]{2}\\d{6}|\\d{8})$)");
      }
      break;
    case "fr-insee-siren":
      if (!isValidFrenchSiren9(value)) {
        errors.push("value failed French INSEE 9-digit SIREN Luhn validation");
      }
      break;
    case "sg-acra-uen":
      if (!SG_ACRA_UEN_RE.test(value)) {
        errors.push("value must match Singapore ACRA UEN format (^[0-9A-Z]{9,10}$)");
      }
      break;
    case "au-abn-11":
      if (!isValidAustralianAbn11(value)) {
        errors.push("value failed Australian 11-digit ABN MOD-89 validation");
      }
      break;
    default:
      errors.push(`unsupported corporate registry '${String(id.registry)}'`);
      break;
  }

  return { ok: errors.length === 0, errors };
}

// ── Global Spatial Router & Lazy LOD Planner ─────────────────────────────────

const GLOBAL_ZERO_FETCH_BANDS = new Set([
  "L4",
  "L3.5",
  "L3",
  "L2.5",
  "L2",
  "L1",
  "L0.5",
  "L0",
]);

const REGION_MANIFEST_ONLY_BANDS = new Set(["L-0.5", "L-1", "L-1.5"]);
const SINGLE_BUILDING_BIM_BANDS = new Set(["L-2.5", "L-3", "L-4"]);

const DEFAULT_REGION_MANIFEST_BYTES = 8_192;
const DEFAULT_REGION_INDEX_BYTES = 65_536;
const DEFAULT_BUILDING_BIM_BYTES = 262_144;

function isValidLatLon(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

function sanitizeByteBudget(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Resolves the canonical flagship metro region covering (lat, lon), or returns
 * `null` (which routes to `global-195-fallback` at regional/district scales).
 */
export function resolveGlobalRegionAtPoint(
  lat: number,
  lon: number,
): GlobalRegionDescriptor | null {
  if (!isValidLatLon(lat, lon)) return null;
  for (const region of GLOBAL_FLAGSHIP_REGIONS) {
    const [westLon, southLat, eastLon, northLat] = region.bbox;
    if (lon >= westLon && lon <= eastLon && lat >= southLat && lat <= northLat) {
      return region;
    }
  }
  return null;
}

/**
 * Strict scale-gated lazy-loading planner across the 6 flagship world regions
 * and the 195-country global fallback. Guarantees 0-byte fetches at L4..L0 and
 * prevents fan-out across inactive regions or unselected buildings.
 */
export function planGlobalSpatialLazyLoad(
  input: GlobalSpatialLazyLoadInput,
): GlobalSpatialRoutePlan {
  const totalFlagship = GLOBAL_FLAGSHIP_REGIONS.length;
  const selectedId =
    typeof input.selectedBuildingId === "string" && input.selectedBuildingId.trim().length > 0
      ? input.selectedBuildingId.trim()
      : null;

  if (GLOBAL_ZERO_FETCH_BANDS.has(input.scaleBand)) {
    return {
      activeScaleBand: input.scaleBand,
      resolvedRegionId: null,
      jurisdiction: null,
      shouldFetchRegionManifest: false,
      shouldFetchBuildingsIndex: false,
      shouldFetchSingleBuildingBim: false,
      selectedBuildingId: selectedId,
      inactiveRegionsSkippedCount: totalFlagship,
      estimatedBytesToFetch: 0,
    };
  }

  if (!isValidLatLon(input.lat, input.lon)) {
    return {
      activeScaleBand: input.scaleBand,
      resolvedRegionId: null,
      jurisdiction: null,
      shouldFetchRegionManifest: false,
      shouldFetchBuildingsIndex: false,
      shouldFetchSingleBuildingBim: false,
      selectedBuildingId: selectedId,
      inactiveRegionsSkippedCount: totalFlagship,
      estimatedBytesToFetch: 0,
    };
  }

  const matched = resolveGlobalRegionAtPoint(input.lat, input.lon);
  const resolvedRegionId: GlobalRegionId = matched
    ? matched.regionId
    : GLOBAL_195_FALLBACK_REGION.regionId;
  const jurisdiction: GlobalJurisdictionCode = matched
    ? matched.jurisdiction
    : GLOBAL_195_FALLBACK_REGION.jurisdiction;
  const inactiveRegionsSkippedCount = matched ? totalFlagship - 1 : totalFlagship;

  if (REGION_MANIFEST_ONLY_BANDS.has(input.scaleBand)) {
    return {
      activeScaleBand: input.scaleBand,
      resolvedRegionId,
      jurisdiction,
      shouldFetchRegionManifest: true,
      shouldFetchBuildingsIndex: false,
      shouldFetchSingleBuildingBim: false,
      selectedBuildingId: selectedId,
      inactiveRegionsSkippedCount,
      estimatedBytesToFetch: DEFAULT_REGION_MANIFEST_BYTES,
    };
  }

  const indexBytes = sanitizeByteBudget(input.regionIndexBytes, DEFAULT_REGION_INDEX_BYTES);

  if (input.scaleBand === "L-2") {
    return {
      activeScaleBand: input.scaleBand,
      resolvedRegionId,
      jurisdiction,
      shouldFetchRegionManifest: true,
      shouldFetchBuildingsIndex: true,
      shouldFetchSingleBuildingBim: false,
      selectedBuildingId: selectedId,
      inactiveRegionsSkippedCount,
      estimatedBytesToFetch: indexBytes,
    };
  }

  if (SINGLE_BUILDING_BIM_BANDS.has(input.scaleBand)) {
    if (!selectedId) {
      return {
        activeScaleBand: input.scaleBand,
        resolvedRegionId,
        jurisdiction,
        shouldFetchRegionManifest: true,
        shouldFetchBuildingsIndex: true,
        shouldFetchSingleBuildingBim: false,
        selectedBuildingId: null,
        inactiveRegionsSkippedCount,
        estimatedBytesToFetch: indexBytes,
      };
    }
    const bimBytes = sanitizeByteBudget(input.buildingBimBytes, DEFAULT_BUILDING_BIM_BYTES);
    return {
      activeScaleBand: input.scaleBand,
      resolvedRegionId,
      jurisdiction,
      shouldFetchRegionManifest: true,
      shouldFetchBuildingsIndex: true,
      shouldFetchSingleBuildingBim: true,
      selectedBuildingId: selectedId,
      inactiveRegionsSkippedCount,
      estimatedBytesToFetch: indexBytes + bimBytes,
    };
  }

  // Unrecognized scale band: fail closed with 0 bytes fetched
  return {
    activeScaleBand: input.scaleBand,
    resolvedRegionId: null,
    jurisdiction: null,
    shouldFetchRegionManifest: false,
    shouldFetchBuildingsIndex: false,
    shouldFetchSingleBuildingBim: false,
    selectedBuildingId: selectedId,
    inactiveRegionsSkippedCount: totalFlagship,
    estimatedBytesToFetch: 0,
  };
}

// ── Multi-Jurisdiction Proposal-Only Building What-If Evaluator ──────────────

const CARBON_THRESHOLDS_KG_PER_SQM: Readonly<
  Record<GlobalJurisdictionCode, { readonly elevated: number; readonly critical: number }>
> = Object.freeze({
  JP: { elevated: 45, critical: 90 },
  US: { elevated: 48, critical: 91 },
  GB: { elevated: 40, critical: 80 },
  FR: { elevated: 35, critical: 70 },
  SG: { elevated: 45, critical: 85 },
  AU: { elevated: 50, critical: 95 },
  GLOBAL: { elevated: 45, critical: 90 },
});

/**
 * Deterministic, proposal-only multi-jurisdiction building what-if evaluator.
 * Always returns `proposalOnly: true` and `grantsAuthority: false`; cites the
 * local jurisdiction's statutory crosswalk alongside the ISO standard bridge.
 */
export function evaluateGlobalBuildingWhatIf(
  input: GlobalBuildingWhatIfInput,
): GlobalBuildingWhatIfResult {
  const crosswalk = GLOBAL_LAW_CROSSWALK[input.jurisdiction] ?? GLOBAL_LAW_CROSSWALK.GLOBAL;
  const codeRefs = new Set<string>();
  const insuranceWarnings: string[] = [];
  const summaryNotes: string[] = [];
  let riskLevel: "low" | "elevated" | "critical" = "low";

  if (input.scenario === "hurricane-coastal-surge-bi") {
    const hasSurgeMeasurement =
      typeof input.stormSurgeMeters === "number" && Number.isFinite(input.stormSurgeMeters);
    const surge = hasSurgeMeasurement ? input.stormSurgeMeters! : undefined;

    if (surge === undefined) {
      summaryNotes.push("stormSurgeMeters is unmeasured; baseline regional codes attached");
      codeRefs.add(crosswalk.buildingCodeRef);
      codeRefs.add(crosswalk.insuranceRegulatorRef);
    } else if (surge >= 0.5) {
      codeRefs.add(crosswalk.buildingCodeRef);
      codeRefs.add(crosswalk.insuranceRegulatorRef);
      summaryNotes.push(
        `storm surge ${surge.toFixed(2)}m in ${input.regionId} exceeds 0.50m coastal hazard threshold`,
      );
      if (surge >= 1.0 || input.coversBusinessInterruption !== true) {
        codeRefs.add(crosswalk.leaseStatuteRef);
      }
      if (surge >= 1.5 || input.inspectionOverdue === true) {
        codeRefs.add(crosswalk.fireSafetyRef);
      }
      if (input.coversFloodOrSurge !== true) {
        insuranceWarnings.push(
          `flood/coastal surge coverage missing under ${crosswalk.insuranceRegulatorRef}`,
        );
      }
      if (input.coversBusinessInterruption !== true) {
        insuranceWarnings.push("business interruption (BI) coverage missing for surge outage");
      }
    } else {
      codeRefs.add(crosswalk.buildingCodeRef);
      summaryNotes.push(`storm surge ${surge.toFixed(2)}m remains below 0.50m threshold`);
    }

    if (input.inspectionOverdue === true) {
      codeRefs.add(crosswalk.fireSafetyRef);
      insuranceWarnings.push(
        `overdue statutory inspection risks policy exclusion under ${crosswalk.fireSafetyRef}`,
      );
    }

    if (
      (surge !== undefined && surge >= 1.5) ||
      (surge !== undefined &&
        surge >= 0.5 &&
        (insuranceWarnings.length >= 2 || input.inspectionOverdue === true))
    ) {
      riskLevel = "critical";
    } else if (
      (surge !== undefined && surge >= 0.5) ||
      input.inspectionOverdue === true ||
      insuranceWarnings.length > 0
    ) {
      riskLevel = "elevated";
    }
  } else if (input.scenario === "carbon-mandate-ll97-epbd") {
    const thresholds = CARBON_THRESHOLDS_KG_PER_SQM[crosswalk.jurisdiction];
    const hasCo2 =
      typeof input.annualCo2KgPerSqm === "number" && Number.isFinite(input.annualCo2KgPerSqm);
    const co2 = hasCo2 ? input.annualCo2KgPerSqm! : undefined;

    codeRefs.add(crosswalk.carbonEnergyCodeRef);
    codeRefs.add(crosswalk.buildingCodeRef);

    if (co2 === undefined) {
      summaryNotes.push("annualCo2KgPerSqm is unmeasured; statutory energy code attached");
    } else {
      summaryNotes.push(
        `annual CO2 intensity ${co2.toFixed(1)} kgCO2e/m2 vs ${crosswalk.jurisdiction} thresholds (elevated=${thresholds.elevated}, critical=${thresholds.critical})`,
      );
      if (co2 >= thresholds.critical) {
        codeRefs.add(crosswalk.leaseStatuteRef);
        codeRefs.add(crosswalk.insuranceRegulatorRef);
        if (input.coversBusinessInterruption !== true) {
          insuranceWarnings.push(
            `regulatory stranding / retrofit downtime lacks BI coverage under ${crosswalk.insuranceRegulatorRef}`,
          );
        }
      }
    }

    if (input.inspectionOverdue === true) {
      codeRefs.add(crosswalk.fireSafetyRef);
      insuranceWarnings.push(
        `overdue building/MEP inspection complicates energy retrofit underwriting under ${crosswalk.buildingCodeRef}`,
      );
    }

    if (
      (co2 !== undefined && co2 >= thresholds.critical) ||
      (co2 !== undefined && co2 >= thresholds.elevated && input.inspectionOverdue === true)
    ) {
      riskLevel = "critical";
    } else if (
      (co2 !== undefined && co2 >= thresholds.elevated) ||
      input.inspectionOverdue === true
    ) {
      riskLevel = "elevated";
    }
  } else {
    // seismic-pml-multi-region
    const hasPml = typeof input.pmlPercent === "number" && Number.isFinite(input.pmlPercent);
    const pml = hasPml ? input.pmlPercent! : undefined;

    codeRefs.add(crosswalk.buildingCodeRef);

    if (pml === undefined) {
      summaryNotes.push("pmlPercent is unmeasured; baseline seismic code reference attached");
      codeRefs.add(crosswalk.insuranceRegulatorRef);
    } else if (pml >= 15) {
      codeRefs.add(crosswalk.insuranceRegulatorRef);
      summaryNotes.push(`seismic PML ${pml.toFixed(1)}% meets >= 15% catastrophe review threshold`);
      insuranceWarnings.push(
        `seismic PML ${pml.toFixed(1)}% requires dedicated earthquake endorsement review under ${crosswalk.insuranceRegulatorRef}`,
      );
      if (pml >= 20) {
        codeRefs.add(crosswalk.fireSafetyRef);
        codeRefs.add(crosswalk.leaseStatuteRef);
      }
      if (input.coversBusinessInterruption !== true) {
        insuranceWarnings.push("post-seismic business interruption (BI) coverage missing");
      }
      if (
        typeof input.sumInsuredLocal === "number" &&
        Number.isFinite(input.sumInsuredLocal) &&
        input.sumInsuredLocal > 0
      ) {
        const estimatedLoss = Math.round(input.sumInsuredLocal * (pml / 100));
        summaryNotes.push(`estimated PML loss exposure=${estimatedLoss} (local currency units)`);
      }
    } else {
      summaryNotes.push(`seismic PML ${pml.toFixed(1)}% remains below 15% review threshold`);
    }

    if (input.inspectionOverdue === true) {
      codeRefs.add(crosswalk.fireSafetyRef);
      insuranceWarnings.push(
        `overdue structural/fire inspection risks insurer exclusion under ${crosswalk.fireSafetyRef}`,
      );
    }

    if (
      (pml !== undefined && pml >= 20) ||
      (pml !== undefined &&
        pml >= 15 &&
        (input.inspectionOverdue === true || input.coversBusinessInterruption !== true))
    ) {
      riskLevel = "critical";
    } else if ((pml !== undefined && pml >= 15) || input.inspectionOverdue === true) {
      riskLevel = "elevated";
    }
  }

  summaryNotes.push(
    `crosswalk bridge: ${crosswalk.isoStandardBridge}; proposal-only analysis (grantsAuthority=false)`,
  );

  return {
    proposalOnly: true,
    grantsAuthority: false,
    scenario: input.scenario,
    regionId: input.regionId,
    jurisdiction: input.jurisdiction,
    buildingId: input.buildingId,
    riskLevel,
    triggeredCodeRefs: [...codeRefs],
    insuranceWarnings,
    summaryNotes,
  };
}
