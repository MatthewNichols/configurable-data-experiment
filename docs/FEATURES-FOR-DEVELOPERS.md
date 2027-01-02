# Features

**Give every customer the app they asked for, while you keep maintaining one codebase.**

CDE is a Node + Vue platform where every customer install can add its own data, screens, search and business
rules, all without forking the core. You describe a field once and the platform turns it into storage,
validation, search, forms, list columns, TypeScript types and end-to-end tests.

> Status: proof of concept. Everything below is built and covered by tests; see
> [docs/findings.md](findings.md) for the rough edges.

---

## Declare a field once, get the whole stack

```ts
export default defineModule({
  name: 'loyalty',
  extends: {
    Customer: {
      fields: {
        tier: { type: 'enum', values: ['bronze', 'silver', 'gold'], searchable: 'filter', list: true },
        points: { type: 'int', min: 0, searchable: 'range' },
      },
    },
  },
});
```

These few lines give you:

- **Storage.** The field lives in a namespaced JSONB column (`ext.loyalty.tier`), so no migration is needed
  and modules can't collide.
- **Validation.** One zod schema is generated from the registry and runs on both the server and the client.
- **Search.** You get equality and contains filters, `gte`/`lte` ranges, and full-text search through `?q=`.
  Equality filters on ext fields use a GIN index.
- **UI.** The field appears in the form, the detail page, the list grid and the filter bar, in the right
  section, with the right control for its type.
- **Types.** The assembler generates `ext-types.ts`, so ext data is typed in your code.
- **Tests.** The registry-driven Playwright suite picks up the new field automatically.

Supported types are `string`, `text`, `int`, `decimal`, `bool`, `date`, `enum` and `reference`.

## Escalate to code only when you need it

Declarative modules cover the common cases. When you need more, a code module can use the same contract:

| Need | Hook |
| --- | --- |
| New entities | `entities`: a generated table plus the generic API, search, list, form and detail UI, just like core entities. Other modules can extend them and reference them |
| Your own tables | `prismaSchema` fragments, with relation fields injected into core models |
| Views, triggers, raw SQL | `sql`: idempotent extras, tracked by hash |
| API endpoints | an Express router mounted at `/api/modules/<name>` |
| Business rules | `beforeSave` / `afterSave` / `beforeDelete` hooks; thrown `ValidationError`s show up as per-field form errors |
| Custom filters | `search.extend` with Kysely |
| Derived values | `enrich`, which adds batched computed fields to list and detail responses |
| Who is acting | `req.cde.user` in routes, `request.user` in every hook, `useCde().user` (a Vue ref) in the UI |
| UI | components for named slots (`Car.detail.tabs`, `app.dashboard`, `<Entity>.list.actions`…), field renderers and routes |
| Custom pages | `pages`: replace the generic list, detail or form page for any entity (for example, Globex's `Garage.detail`). Overrides can reuse `EntityTable`, `FieldDisplay` and `ModuleSlot` from `@cde/core-web/ui` |

```ts
hooks.beforeSave('Car', ({ input, existing }) => {
  const before = existing?.ext.fleet?.odometer;
  if (before != null && input.ext.fleet?.odometer < before)
    throw new ValidationError('Validation failed', { 'fleet.odometer': `Odometer cannot go backwards (was ${before})` });
});
```

A customer's own module can even restyle a field that belongs to a *shared* module (for example, Acme's
`TierBadge` for `loyalty.tier`). You don't need to fork or patch the shared module.

## Users and sessions, without authentication

`User` is a core entity, so modules can extend it and reference it. The "Acting as" picker in the top bar starts a
session, and core passes that user to module routes and hooks:

```ts
hooks.afterSave('Car', (car, { request }) => logger.info(`${request.user?.name ?? 'Someone'} saved ${car.id}`));
```

- **This is identification, not security.** Anyone can act as, edit or delete any user.
- **`user` is `null` when nobody is picked**, and the request still goes through.
- **All tabs in a browser share one user.** To act as two people at once, use a private window or a second profile.
- **In tests**, `await t.as(userId)` returns an API client acting as that user.

## Several people editing the same record

**Saves merge field by field.** The edit form sends only the fields that changed, with the value each had when the
form loaded:

```http
PATCH /api/cars/<id>
{ "changes": { "color": "Blue", "fleet.depot": "north" }, "base": { "color": "Red", "fleet.depot": "south" } }
```

- **Different fields:** both edits are kept, including two module fields that share the `ext` column.
- **The same field:** the server replies `409` with `conflicts: { color: { base, current, yours } }` and saves nothing. The
  form then offers "Keep mine" or "Use theirs" for each clash.
- **A field left out of `base`** is overwritten without a check. `PUT` still replaces the whole record.
- **`beforeSave` sees the complete merged record**, and can run more than once if saves overlap, so keep it free of
  side effects.

**Pages can subscribe to changes.** `GET /api/events` streams each save as a server-sent event, for everything, one
entity (`?entity=Car`) or one record (`&id=…`). An event says who made the change and gives each field's old and new
value. In a Vue component:

```ts
import { ChangeNotice, useLiveRecord } from '@cde/core-web/ui';
// record refreshes itself; others lists changes made elsewhere since the page opened
const { record, others, deleted } = useLiveRecord(entity, id);
```

The generic detail page also highlights each changed field, with the person's name and the earlier value, until the
notice is dismissed. To do the same on a custom page, wrap each field in `ChangeHighlight` and pass it `others`.

On the edit form, fields you have not edited fill in with other people's changes as they arrive, and stay tinted until
you visit them. Fields you have edited, and the one you are in, are left alone: the notice lists each change with its
new value, and "Use this value" puts that value in the form. Turning off "Auto fill" under "Edit options" offers every
change that way instead. Each line can be dismissed, or "Auto dismiss" removes it after a chosen number of seconds.

**The detail page and edit form show who is editing.** Saving, cancelling or closing the tab takes a page off the list at
once. `useLiveRecord(entity, id, { editing: true })` lists your page, and the
`editors` it returns are the other pages; show them with `EditingNow`. Pages report
in every 30 seconds, so one that crashes or loses its network is dropped after about three minutes. None of this relies
on the connection closing, because proxies such as VS Code's port forwarding can hold it open.

**Auto save is optional.** "Edit options" in the top bar turns it on for the browser (`localStorage`), and the edit form
then shows "Done" instead of "Cancel" and "Save". New records still need "Save".

- **When:** choices save at once, and text after a one-second pause or on leaving the field. Numbers and dates wait until
  the field is left, because a half-typed one is a valid but wrong value.
- **What is held back:** only a field that is invalid, rejected by a `beforeSave` hook, or changed by someone else too.
  The others keep saving. "Done" stays on the form while something is unsaved.
- **For hooks:** expect many small saves, each with the complete merged record. A rule that needs two fields changed
  together can only pass once both are filled in.

Without Vue, use `subscribeToChanges` from `@cde/sdk/web`. Some limits to know about:

- Only entity saves are announced. Module-owned tables, such as service records, are not.
- Events are not stored. After a reconnect the record is refreshed, but what was missed is not listed.
- The feed is in memory, so it assumes one server process per install.
- Browsers allow about six connections per host over HTTP/1.1, and each open record page holds one.

## Per-customer installs that stay reproducible

- **`defineCustomer`** sets the title, theme, module list and entity relabelling (for example,
  Customer → Renter for Globex).
- **Assembled at build time.** `cde build` writes static imports and a registry, so nothing is discovered at
  runtime and every image is reproducible.
- **One Docker image and Compose stack per customer**, from a single `Dockerfile` with `ARG CUSTOMER`.
- **Theming** comes from PrimeVue presets, with primary and surface palettes set per customer.

## Small enough for a modest server

Each customer stack is one Postgres container and one Node container. Each stack is independent, so you can
run several customers side by side on one box, and each one adds only its own small footprint.

- **Compiled at build time.** `cde build --bundle` compiles the server and all workspace code (core, modules,
  customer code and the generated Prisma client) into a single plain-JS file. The image runs it with `node`,
  so no TypeScript tooling runs in production.
- **A small runtime footprint.** Compiling to plain JS halved the app's memory compared with running it
  through `tsx`. An idle acme stack uses about 42 MB for the app and 22 MB for Postgres.
- **Nothing runs in the background.** The migrate-and-seed step runs once and exits. After that, the app just
  serves the prebuilt web bundle and the API.

## Encrypted backups built in

```bash
yarn cde dump acme | age -r age1... > acme-$(date -u +%F).dump.age
```

- **`cde dump`** runs `pg_dump` inside the customer's own db container. You don't need Postgres tools on the
  host, and the client version always matches the server.
- **The dump streams to stdout**, so you can pipe it straight into `age` or `gpg`. Unencrypted data never
  touches the disk.
- **Or save it to a file with `--out`.** The file is owner-only and is written atomically, so a failed dump
  never leaves a truncated file that looks like a good backup.
- **Choose the format.** The default compressed format restores with `pg_restore`; `--format plain` gives you
  readable SQL.
- [recipes/BACKUPS.md](../recipes/BACKUPS.md) covers scheduled, key-pair-encrypted, off-site backups and how to
  test a restore.

## A UI generated from metadata, not hand-written per entity

The Vue app reads `GET /api/meta` at runtime and builds the dashboard, the list grids, the filter bar, the
forms and the detail pages from it.

- **Configurable grid columns.** Users can choose which fields appear in any grid and put them in the order
  they want, in a dialog with Shown and Available lists. The choice is saved per install and per entity.
  If it matches the defaults, nothing is stored, so columns a module adds later still show up.
- **Filter state lives in the URL**, so you can share and bookmark a filtered list.
- **Related records** show up as embedded tables on detail pages.
- **Reference fields** are resolved to readable titles, with lookups batched into one request per entity.

## Testing that grows with every install

- **The registry-driven e2e suite runs unchanged against every install.** It creates, views, edits, searches,
  filters and deletes every entity through the real UI, using whatever fields that install's modules add.
  It has already caught a real validation bug.
- **Module specs travel with the module**, so a module's e2e tests run for every install that uses it.
- **Testcontainers** gives you real Postgres for integration tests. No local database is needed.
- **E2E runs on an isolated compose project** on offset ports, so your demo stacks are never touched.
- **Production-path checks.** `yarn test:docker` compiles every customer's server, migrates and seeds a
  database, and serves the API on plain `node`. It also checks that `cde dump` streams a clean dump that
  restores to identical data.
- **CI** runs a matrix over the customers, with migration drift checks and e2e.

## Developer experience

```bash
yarn cde up acme          # build + run a customer stack
yarn cde up --all         # every customer's stack at once (also: cde down --all [--volumes])
yarn dev acme             # Postgres in Docker, API with tsx watch, Vite with hot reload
yarn cde migrate acme --name add-thing
yarn cde migrate-check acme
yarn cde dump acme --out acme.dump
yarn test && yarn test:docker && yarn test:e2e acme
```

The stack is TypeScript from end to end: Express 5, Prisma 7, Kysely, Vue 3, PrimeVue 4 and Vite.

## Try it

```bash
yarn install
yarn cde up acme     # http://localhost:8081  (loyalty, service history, sales, emerald theme)
yarn cde up globex   # http://localhost:8082  (fleet rules, Renters, dashboard widget, amber theme)
yarn cde up bare     # http://localhost:8083  (core only, the baseline)
yarn cde up --all    # or all three at once
```

To write your first module, see the [README](../README.md#writing-a-module). The README's
[architecture flowchart](../README.md#how-it-fits-together) marks every extensibility point, and
[DB-SCHEMA.md](DB-SCHEMA.md) shows each install's assembled schema and indexes.
