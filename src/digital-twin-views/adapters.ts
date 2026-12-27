// Thin typed adapters converting @osdk/client objects or SQL table results
// into @itonami/series-app/digital-twin-views models with minimal boilerplate.

import type {
  DigitalTwinShellSpec,
  ObjectExplorerFacet,
  ObjectExplorerModel,
  ObjectExplorerRecord,
  ObjectViewField,
  QuiverBarDatum,
  QuiverBarSeries,
  QuiverReferenceLine,
  TwinBadgeTone,
  WorkshopSqlCell,
  WorkshopSqlExecutionResult,
} from "./types.ts";

/** Generic shape of an @osdk/client object instance or plain JSON row. */
export type OsdkRowLike = Readonly<Record<string, unknown>>;

/** Columnar SQL query result matching Yataverse / Foundry SQL responses. */
export interface OsdkSqlTableResult {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly (string | number | boolean | null | undefined)[])[];
}

/** Field mapping descriptor used by fromOsdkRows. */
export interface OsdkFieldMapping<TRow extends OsdkRowLike = OsdkRowLike> {
  readonly key: string;
  readonly label?: string;
  readonly format?: (value: unknown, row: TRow) => string;
  readonly mono?: boolean;
  readonly badge?: TwinBadgeTone | boolean | ((value: unknown, row: TRow) => TwinBadgeTone | boolean | undefined);
  readonly url?: string | ((row: TRow) => string | undefined);
}

/** Options controlling how OSDK/SQL rows map into an ObjectExplorerModel. */
export interface FromOsdkRowsExplorerOptions<TRow extends OsdkRowLike = OsdkRowLike> {
  readonly title?: string;
  readonly description?: string;
  readonly searchPlaceholder?: string;
  readonly emptyMessage?: string;
  readonly detailHeading?: string;
  readonly idKey?: string;
  readonly titleKey?: string;
  readonly subtitleKey?: string;
  readonly summaryKey?: string;
  readonly facets?: readonly ObjectExplorerFacet[];
  readonly fields?: readonly (string | OsdkFieldMapping<TRow>)[];
  readonly previewFieldKeys?: readonly string[];
  readonly initialSelectedId?: string;
  readonly getBadge?: (row: TRow) => { readonly label: string; readonly tone?: TwinBadgeTone } | undefined;
}

/** Options controlling how OSDK/SQL rows map into a QuiverBarSeries. */
export interface FromOsdkRowsQuiverOptions<TRow extends OsdkRowLike = OsdkRowLike> {
  readonly id?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly labelKey: string;
  readonly valueKey: string;
  readonly unit?: string;
  readonly noteKey?: string;
  readonly maxValue?: number;
  readonly referenceLine?: QuiverReferenceLine;
  readonly getTone?: (row: TRow) => TwinBadgeTone | undefined;
}

/** Typed adapter contract any Itonami app can implement to bind raw data to a shell spec. */
export interface DigitalTwinDataAdapter<TRaw> {
  readonly id: string;
  toShellSpec(raw: TRaw): DigitalTwinShellSpec;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => formatCellValue(item)).join(", ");
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function humanizeKey(key: string): string {
  return key
    .replace(/^\$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
}

function pickFirstString(row: OsdkRowLike, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = row[key];
    if (typeof val === "string" && val.trim() !== "") return val;
    if (typeof val === "number" && Number.isFinite(val)) return String(val);
  }
  return undefined;
}

function isScalarOrArray(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  const t = typeof value;
  if (t === "string" || t === "number" || t === "boolean") return true;
  if (Array.isArray(value)) return value.every((v) => v === null || ["string", "number", "boolean"].includes(typeof v));
  return false;
}

/** Normalize either object rows or columnar SQL `{ columns, rows }` into plain object rows. */
export function normalizeOsdkSqlRows(
  input: readonly OsdkRowLike[] | OsdkSqlTableResult,
): readonly OsdkRowLike[] {
  if (Array.isArray(input)) {
    return input;
  }
  const table = input as OsdkSqlTableResult;
  return table.rows.map((values) => {
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < table.columns.length; i += 1) {
      obj[table.columns[i]] = values[i] ?? null;
    }
    return obj;
  });
}

/**
 * Convert `@osdk/client` object rows or columnar SQL results into an `ObjectExplorerModel`.
 * Automatically detects `$primaryKey`/`id`/`rid` and `$title`/`title`/`name` when omitted.
 */
export function fromOsdkRows<TRow extends OsdkRowLike = OsdkRowLike>(
  input: readonly TRow[] | OsdkSqlTableResult,
  options: FromOsdkRowsExplorerOptions<TRow> = {},
): ObjectExplorerModel {
  const normalized = normalizeOsdkSqlRows(input) as readonly TRow[];
  const idKeys = options.idKey ? [options.idKey] : ["$primaryKey", "id", "rid", "key"];
  const titleKeys = options.titleKey ? [options.titleKey] : ["$title", "title", "name", "label", ...idKeys];
  const facetKeys = new Set((options.facets ?? []).map((f) => f.key));
  const previewSet = new Set(options.previewFieldKeys ?? []);

  const records: ObjectExplorerRecord[] = normalized.map((row, index) => {
    const id = pickFirstString(row, idKeys) ?? `row-${index + 1}`;
    const title = pickFirstString(row, titleKeys) ?? id;
    const subtitle = options.subtitleKey ? pickFirstString(row, [options.subtitleKey]) : undefined;
    const summary = options.summaryKey ? pickFirstString(row, [options.summaryKey]) : undefined;

    const fieldSpecs: readonly OsdkFieldMapping<TRow>[] = options.fields
      ? options.fields.map((entry) => (typeof entry === "string" ? { key: entry } : entry))
      : Object.keys(row)
          .filter((k) => !k.startsWith("$") && isScalarOrArray(row[k]))
          .map((k) => ({ key: k }));

    const fields: ObjectViewField[] = fieldSpecs.map((spec) => {
      const raw = row[spec.key];
      const badgeVal = typeof spec.badge === "function" ? spec.badge(raw, row) : spec.badge;
      const urlVal = typeof spec.url === "function" ? spec.url(row) : spec.url;
      return {
        key: spec.key,
        label: spec.label ?? humanizeKey(spec.key),
        value: spec.format ? spec.format(raw, row) : formatCellValue(raw),
        ...(spec.mono !== undefined ? { mono: spec.mono } : {}),
        ...(badgeVal !== undefined ? { badge: badgeVal } : {}),
        ...(urlVal !== undefined ? { url: urlVal } : {}),
      };
    });

    const previewFields =
      previewSet.size > 0
        ? fields.filter((f) => previewSet.has(f.key))
        : fields.slice(0, 3);

    const facets: Record<string, string | readonly string[]> = {};
    for (const key of facetKeys) {
      const val = row[key];
      if (Array.isArray(val)) {
        facets[key] = val.filter((v): v is string | number | boolean => v !== null && v !== undefined).map(String);
      } else if (val !== null && val !== undefined && val !== "") {
        facets[key] = String(val);
      }
    }

    const badge = options.getBadge?.(row);
    return {
      id,
      title,
      ...(subtitle !== undefined ? { subtitle } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(badge !== undefined ? { badge } : {}),
      ...(Object.keys(facets).length > 0 ? { facets } : {}),
      ...(previewFields.length > 0 ? { previewFields } : {}),
      fields,
    };
  });

  return {
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...(options.description !== undefined ? { description: options.description } : {}),
    ...(options.searchPlaceholder !== undefined ? { searchPlaceholder: options.searchPlaceholder } : {}),
    ...(options.emptyMessage !== undefined ? { emptyMessage: options.emptyMessage } : {}),
    ...(options.detailHeading !== undefined ? { detailHeading: options.detailHeading } : {}),
    ...(options.facets !== undefined ? { facets: options.facets } : {}),
    records,
    ...(options.initialSelectedId !== undefined ? { initialSelectedId: options.initialSelectedId } : {}),
  };
}

/** Convert OSDK/SQL rows into a Quiver horizontal bar series. */
export function fromOsdkRowsToQuiverSeries<TRow extends OsdkRowLike = OsdkRowLike>(
  input: readonly TRow[] | OsdkSqlTableResult,
  options: FromOsdkRowsQuiverOptions<TRow>,
): QuiverBarSeries {
  const normalized = normalizeOsdkSqlRows(input) as readonly TRow[];
  const items: QuiverBarDatum[] = normalized.map((row, idx) => {
    const label = pickFirstString(row, [options.labelKey]) ?? `item-${idx + 1}`;
    const rawNum = Number(row[options.valueKey]);
    const value = Number.isFinite(rawNum) ? rawNum : 0;
    const note = options.noteKey ? pickFirstString(row, [options.noteKey]) : undefined;
    const tone = options.getTone?.(row);
    return {
      label,
      value,
      ...(options.unit !== undefined ? { unit: options.unit } : {}),
      ...(tone !== undefined ? { tone } : {}),
      ...(note !== undefined ? { note } : {}),
    };
  });

  return {
    ...(options.id !== undefined ? { id: options.id } : {}),
    title: options.title,
    ...(options.subtitle !== undefined ? { subtitle: options.subtitle } : {}),
    ...(options.maxValue !== undefined ? { maxValue: options.maxValue } : {}),
    ...(options.referenceLine !== undefined ? { referenceLine: options.referenceLine } : {}),
    items,
  };
}

/** Wrap a columnar SQL result as a WorkshopSqlCell with optional async re-execution hook. */
export function fromOsdkSqlResultToCell(
  id: string,
  title: string,
  sql: string,
  result: OsdkSqlTableResult,
  options: {
    readonly description?: string;
    readonly execute?: (query: string) => Promise<WorkshopSqlExecutionResult>;
  } = {},
): WorkshopSqlCell {
  const rows = result.rows.map((r) =>
    r.map((cell) => (cell === undefined ? null : cell)),
  );
  return {
    id,
    title,
    ...(options.description !== undefined ? { description: options.description } : {}),
    sql,
    columns: [...result.columns],
    rows,
    ...(options.execute !== undefined ? { execute: options.execute } : {}),
  };
}

/** Identity helper preserving strict generic typing for reusable app data adapters. */
export function createDigitalTwinAdapter<TRaw>(
  adapter: DigitalTwinDataAdapter<TRaw>,
): DigitalTwinDataAdapter<TRaw> {
  return adapter;
}
