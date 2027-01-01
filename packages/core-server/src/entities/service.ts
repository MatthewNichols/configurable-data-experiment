import type { Kysely } from 'kysely';
import { z } from 'zod';
import {
  entityInputSchema,
  getFieldValue,
  sameValue,
  setFieldValue,
  type ChangeEvent,
  type EntityRecord,
  type FieldConflicts,
  type Registry,
  type RegistryEntity,
  type RegistryField,
} from '@cde/sdk';
import { ANONYMOUS, ValidationError, type RequestContext, type SaveContext } from '@cde/sdk/server';
import { HttpError } from '../errors.ts';
import type { ExtensionPoints } from '../extensions.ts';
import { buildSearch, type SearchParams } from '../search/builder.ts';

export interface ListResult {
  items: EntityRecord[];
  total: number;
  page: number;
  pageSize: number;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** every round at least one competing save succeeds, so this only runs out under extreme contention */
const MAX_ATTEMPTS = 50;
const patchBody = z.strictObject({ changes: z.record(z.string(), z.unknown()), base: z.record(z.string(), z.unknown()).optional() });

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);

/** Column value → API value. Prisma gives Date / Decimal, Kysely gives strings; normalise both. */
function fromColumn(f: RegistryField, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (f.type === 'date') return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
  if (f.type === 'decimal') return Number(v);
  return iso(v);
}

/** Generic CRUD + search for any registry entity. Prisma for writes/reads by id, Kysely for search. */
export class EntityService {
  private schemas = new Map<string, ReturnType<typeof entityInputSchema>>();

  constructor(
    private registry: Registry,
    private prisma: any,
    private db: Kysely<any>,
    private ext: ExtensionPoints,
    private publish: (event: ChangeEvent) => void = () => {},
  ) {}

  entity(name: string): RegistryEntity {
    const e = this.registry.entities[name];
    if (!e) throw new HttpError(404, `Unknown entity ${name}`);
    return e;
  }

  private schema(entity: RegistryEntity) {
    if (!this.schemas.has(entity.name)) this.schemas.set(entity.name, entityInputSchema(entity));
    return this.schemas.get(entity.name)!;
  }

  private delegate(entity: RegistryEntity) {
    return this.prisma[entity.delegate];
  }

  toRecord(entity: RegistryEntity, row: Record<string, unknown>): EntityRecord {
    const rec: EntityRecord = { id: String(row.id), ext: (row.ext as EntityRecord['ext']) ?? {}, computed: {} };
    for (const f of entity.fields) if (f.source === 'core') rec[f.key] = fromColumn(f, row[f.column!]);
    rec.createdAt = iso(row.createdAt) as string;
    rec.updatedAt = iso(row.updatedAt) as string;
    return rec;
  }

  async list(entityName: string, params: SearchParams, request: RequestContext = ANONYMOUS): Promise<ListResult> {
    const entity = this.entity(entityName);
    const { rows, count, page, pageSize } = buildSearch(this.db, entity, params, this.ext.search.get(entity.name), request);
    const [data, [{ count: total }]] = await Promise.all([rows.execute(), count.execute()]);
    const items = data.map((r) => this.toRecord(entity, r));
    await this.ext.run('enrich', entity.name, items, request);
    return { items, total: Number(total), page, pageSize };
  }

  async get(entityName: string, id: string, request: RequestContext = ANONYMOUS): Promise<EntityRecord> {
    const entity = this.entity(entityName);
    const row = await this.delegate(entity).findUnique({ where: { id } }).catch(() => null);
    if (!row) throw new HttpError(404, `${entity.label} ${id} not found`);
    const rec = this.toRecord(entity, row);
    await this.ext.run('enrich', entity.name, [rec], request);
    return rec;
  }

  /**
   * ext references live in JSONB, and module-entity columns have no foreign key, so the
   * database cannot enforce them; check here. Core FK columns are left to the database.
   */
  private async checkReferences(entity: RegistryEntity, input: SaveContext['input'], fields = entity.fields) {
    for (const f of fields) {
      if (f.type !== 'reference' || f.source === 'computed' || (f.source === 'core' && !entity.module)) continue;
      const v = f.source === 'core' ? input[f.key] : input.ext?.[f.path![0]]?.[f.path![1]];
      if (!v) continue;
      const target = this.entity(f.ref!);
      const found = await this.delegate(target).findUnique({ where: { id: String(v) }, select: { id: true } });
      if (!found) throw new ValidationError('Validation failed', { [f.key]: `${target.label} not found` });
    }
  }

  /** Validated input → Prisma data: `date` columns need Date objects. */
  private toData(entity: RegistryEntity, input: SaveContext['input']) {
    const data: Record<string, unknown> = { ...input };
    for (const f of entity.fields)
      if (f.source === 'core' && f.type === 'date' && typeof data[f.key] === 'string') data[f.key] = new Date(`${data[f.key]}T00:00:00Z`);
    return data;
  }

  async create(entityName: string, body: unknown, request: RequestContext = ANONYMOUS): Promise<EntityRecord> {
    const entity = this.entity(entityName);
    const input = this.schema(entity).parse(body) as SaveContext['input'];
    const ctx: SaveContext = { op: 'create', entity, input, request };
    await this.ext.run('beforeSave', entity.name, ctx);
    await this.checkReferences(entity, ctx.input);
    const row = await this.delegate(entity).create({ data: this.toData(entity, ctx.input) });
    const rec = await this.get(entity.name, row.id, request);
    try {
      await this.ext.run('afterSave', entity.name, rec, ctx);
    } finally {
      this.announce('create', entity, row.id, request, undefined, this.toRecord(entity, row));
    }
    return rec;
  }

  /** PUT: replaces the record. Optional core fields that were omitted are cleared. */
  async update(entityName: string, id: string, body: unknown, request: RequestContext = ANONYMOUS): Promise<EntityRecord> {
    const entity = this.entity(entityName);
    return this.save(entity, id, request, (existing) => {
      const input = this.schema(entity).parse(body) as SaveContext['input'];
      for (const f of entity.fields) if (f.source === 'core' && !(f.key in input)) input[f.key] = null;
      // data of modules that are not (or no longer) installed is kept: only replace namespaces we know
      input.ext = { ...existing.ext, ...input.ext };
      return { input };
    });
  }

  /** PATCH: merges the given fields into whatever the record is now, or rejects the save if any of them clash. */
  async patch(entityName: string, id: string, body: unknown, request: RequestContext = ANONYMOUS): Promise<EntityRecord> {
    const entity = this.entity(entityName);
    const { changes, base = {} } = patchBody.parse(body);
    const editable = entity.fields.filter((f) => !f.readOnly && f.source !== 'computed');
    const unknown = Object.keys(changes).filter((k) => !editable.some((f) => f.key === k));
    if (unknown.length) throw new ValidationError('Validation failed', Object.fromEntries(unknown.map((k) => [k, 'Unknown field'])));
    const changed = editable.filter((f) => Object.hasOwn(changes, f.key));

    return this.save(entity, id, request, (existing) => {
      // validate and run hooks on the complete record, since rules can span fields
      const merged: Partial<EntityRecord> = { ext: {} };
      for (const f of editable) {
        const v = Object.hasOwn(changes, f.key) ? changes[f.key] : getFieldValue(existing, f);
        if (v !== undefined) setFieldValue(merged, f, v);
      }
      const input = this.schema(entity).parse(merged) as SaveContext['input'];

      const conflicts: FieldConflicts = {};
      let dirty = false;
      for (const f of changed) {
        const current = getFieldValue(existing, f) ?? null;
        const yours = getFieldValue(input as Partial<EntityRecord>, f) ?? null;
        if (sameValue(current, yours)) continue;
        dirty = true;
        if (Object.hasOwn(base, f.key) && !sameValue(current, base[f.key])) conflicts[f.key] = { base: base[f.key], current, yours };
      }
      if (Object.keys(conflicts).length) throw new HttpError(409, 'Someone else changed the same fields', undefined, conflicts);
      if (!dirty) return undefined;

      const ext = { ...existing.ext };
      for (const [mod, values] of Object.entries(input.ext)) ext[mod] = { ...ext[mod], ...values };
      input.ext = ext;
      // a reference nobody touched may have gone stale; that must not block other edits
      return { input, references: changed };
    });
  }

  /**
   * Reads, builds the new version, runs hooks and writes, starting over if the row changed in
   * between. Without that, two saves of different fields could undo each other, because all module
   * fields share the `ext` column. Hooks run outside the transaction so that their own queries
   * cannot exhaust the connection pool while rows are locked.
   */
  private async save(
    entity: RegistryEntity,
    id: string,
    request: RequestContext,
    build: (existing: EntityRecord) => { input: SaveContext['input']; references?: RegistryField[] } | undefined,
  ): Promise<EntityRecord> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      // version first: if the row changes before it is read, the write below notices
      const version = await this.version(this.prisma, entity, id);
      const existing = await this.get(entity.name, id, request);
      const built = build(existing);
      if (!built) return existing;
      const ctx: SaveContext = { op: 'update', entity, input: built.input, existing, request };
      await this.ext.run('beforeSave', entity.name, ctx);
      await this.checkReferences(entity, ctx.input, built.references);

      const row = await this.prisma.$transaction(async (tx: any) => {
        if ((await this.version(tx, entity, id, true)) !== version) return undefined;
        return tx[entity.delegate].update({ where: { id }, data: this.toData(entity, ctx.input) });
      });
      if (!row) {
        await new Promise((r) => setTimeout(r, Math.random() * 20));
        continue;
      }
      const rec = await this.get(entity.name, id, request);
      try {
        await this.ext.run('afterSave', entity.name, rec, ctx);
      } finally {
        // diff against the row this save wrote, not `rec`, which may already include a later save
        this.announce('update', entity, id, request, existing, this.toRecord(entity, row));
      }
      return rec;
    }
    throw new HttpError(503, `${entity.label} is being changed too often; try again`);
  }

  /** Postgres' own row version: it differs after every update, whoever made it. */
  private async version(client: any, entity: RegistryEntity, id: string, lock = false): Promise<string | undefined> {
    if (!UUID.test(id)) return undefined;
    const rows = await client.$queryRawUnsafe(`select xmin::text as version from "${entity.table}" where id = $1::uuid${lock ? ' for update' : ''}`, id);
    return rows[0]?.version;
  }

  private announce(op: ChangeEvent['op'], entity: RegistryEntity, id: string, request: RequestContext, before?: EntityRecord, after?: EntityRecord) {
    const changes: ChangeEvent['changes'] = {};
    if (after)
      for (const f of entity.fields) {
        if (f.source === 'computed') continue;
        const from = (before && getFieldValue(before, f)) ?? null;
        const to = getFieldValue(after, f) ?? null;
        if (!sameValue(from, to)) changes[f.key] = { from, to };
      }
    if (op === 'update' && !Object.keys(changes).length) return;
    const user = request.user && { id: request.user.id, name: request.user.name };
    // never include sessionId: it is the session cookie's value
    this.publish({ op, entity: entity.name, id, user, clientId: request.clientId, at: new Date().toISOString(), changes });
  }

  async remove(entityName: string, id: string, request: RequestContext = ANONYMOUS): Promise<void> {
    const entity = this.entity(entityName);
    const existing = await this.get(entity.name, id, request);
    await this.ext.run('beforeDelete', entity.name, existing, request);
    await this.delegate(entity).delete({ where: { id } });
    this.announce('delete', entity, id, request);
  }
}
