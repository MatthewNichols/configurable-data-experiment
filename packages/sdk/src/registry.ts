import type { FieldDef, FilterDef, SearchMode } from './fields.ts';
import type { CustomerTheme } from './manifest.ts';

/**
 * The merged, serialisable description of an install: produced by the assembler at build
 * time, served at GET /api/meta, consumed by the server (validation/search) and the UI.
 */
export interface Registry {
  customer: { name: string; title: string; tagline?: string; theme: CustomerTheme };
  entityOrder: string[];
  entities: Record<string, RegistryEntity>;
  modules: RegistryModule[];
}

export interface RegistryModule {
  name: string;
  label: string;
  description?: string;
  server: boolean;
  web: boolean;
}

export interface RegistrySection {
  key: string;
  label: string;
  module?: string;
}

export interface RegistryEntity {
  name: string;
  label: string;
  pluralLabel: string;
  /** URL segment, e.g. 'customers' */
  path: string;
  /** SQL table name */
  table: string;
  /** Prisma client delegate, e.g. 'customer' */
  delegate: string;
  /** fields used to render a record title */
  titleFields: string[];
  /** PrimeIcons class for the nav */
  icon?: string;
  /** module that declares this entity; absent for core entities */
  module?: string;
  fields: RegistryField[];
  filters: RegistryFilter[];
  sections: RegistrySection[];
}

export type FieldSource = 'core' | 'ext' | 'computed';

export interface RegistryField extends Omit<FieldDef, 'searchable'> {
  /** 'lastName' for core fields, 'loyalty.tier' for module fields */
  key: string;
  label: string;
  source: FieldSource;
  module?: string;
  /** core: SQL column */
  column?: string;
  /** ext / computed: [module, field] */
  path?: [string, string];
  searchable: SearchMode[];
  operators: string[];
  section: string;
  readOnly?: boolean;
}

export interface RegistryFilter extends FilterDef {
  key: string;
  label: string;
  module: string;
}

/** API record shape. */
export interface EntityRecord {
  id: string;
  ext: Record<string, Record<string, unknown>>;
  computed?: Record<string, Record<string, unknown>>;
  createdAt?: string;
  updatedAt?: string;
  [coreField: string]: unknown;
}

export function getFieldValue(record: Partial<EntityRecord>, field: RegistryField): unknown {
  if (field.source === 'core') return record[field.key];
  const [mod, key] = field.path!;
  const bag = field.source === 'ext' ? record.ext : record.computed;
  return bag?.[mod]?.[key];
}

export function setFieldValue(record: Partial<EntityRecord>, field: RegistryField, value: unknown): void {
  if (field.source === 'core') {
    record[field.key] = value;
    return;
  }
  const [mod, key] = field.path!;
  const bagName = field.source === 'ext' ? 'ext' : 'computed';
  const bag = (record[bagName] ??= {}) as Record<string, Record<string, unknown>>;
  (bag[mod] ??= {})[key] = value;
}

export function recordTitle(entity: RegistryEntity, record: Partial<EntityRecord>): string {
  return entity.titleFields
    .map((k) => record[k])
    .filter((v) => v !== null && v !== undefined && v !== '')
    .join(' ');
}

export function findEntityByPath(registry: Registry, path: string): RegistryEntity | undefined {
  return Object.values(registry.entities).find((e) => e.path === path);
}

/** Field values are primitives; null, undefined and '' all mean "empty". */
export function sameValue(a: unknown, b: unknown): boolean {
  return (a === '' ? null : (a ?? null)) === (b === '' ? null : (b ?? null));
}

/**
 * Body of `PATCH /api/<entity>/<id>`. Keys are field keys ('color', 'fleet.depot').
 * `base` holds the values the edit started from: if a field has since become something else, the
 * whole save is rejected with a 409 and `FieldConflicts`. A field missing from `base` is overwritten.
 */
export interface FieldPatch {
  changes: Record<string, unknown>;
  base?: Record<string, unknown>;
}

export type FieldConflicts = Record<string, { base: unknown; current: unknown; yours: unknown }>;

/** A page with a record open in its edit form; the same person has one entry per page. */
export interface RecordEditor {
  clientId: string;
  /** null when nobody was picked */
  user: { id: string; name: string } | null;
}

/** One saved change, as streamed by `GET /api/events`. */
export interface ChangeEvent {
  op: 'create' | 'update' | 'delete';
  entity: string;
  id: string;
  /** who the request acted for; null when nobody was picked */
  user: { id: string; name: string } | null;
  /** the browser page that made the change, so it can ignore its own events */
  clientId: string | null;
  at: string;
  /** by field key; empty for deletes */
  changes: Record<string, { from: unknown; to: unknown }>;
}
