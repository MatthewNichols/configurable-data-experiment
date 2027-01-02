# Plan: Users and sessions on requests

> **Historical.** Built in PR #6. Live updates and conflict detection, which this plan left for later, were built in
> [PR #7](https://github.com/MatthewNichols/configurable-data-experiment/pull/7). Storing who changed a record has not
> been built. For the current system, see [features for developers](../docs/FEATURES-FOR-DEVELOPERS.md).

Status (2027-01-01): built.

## Goal

Every API request should know which user it is acting for, and core and module code should be able to read that
user. Today every request is anonymous.

This is groundwork for an experiment in **several users editing the same records at the same time**. Knowing who
is acting lets the UI say things like "Bob updated this". That experiment is the next branch; this one only
provides the identities.

A person picks who they are from a list, and nothing checks that they really are that person. **It is
identification, not security**, and an install must not rely on it to protect data.

**In scope:** `User` as a full core entity, a `Session` table, a cookie that links a browser to a session, the
user on every request and in module hooks, and a user picker in the top bar.

**Left for the next branch:** recording who changed a record, showing it in the UI, live updates, and detecting
conflicting edits.

**Out of scope:** passwords, sign-in, roles, permissions, blocking anonymous requests, and per-user saved
settings. List column choices stay per browser.

## Design decisions

| Decision | Choice | Why |
| --- | --- | --- |
| `User` | A registry entity, like `Customer` and `Car` | Modules can add fields to users, and records can reference them. List, form, search and API come for free |
| `Session` | A plain core table, not in the registry | It is plumbing. It should not appear in the navigation or the generic API |
| No session | The request continues with `user: null` | Existing API calls, seeds and tests keep working |
| Where sessions live | Postgres, with the session id in a cookie | Sessions survive restarts, and there is no signing key to manage. The browser also sends cookies on `EventSource` and WebSocket connections, which the next branch may use for live updates |
| How the user reaches hooks | Passed explicitly as an argument | It shows in the types. `AsyncLocalStorage` would hide where the user comes from |
| Cookie name | `cde_session_<customer>` | Cookies ignore ports, so the three installs on `localhost` would otherwise overwrite each other's session |

## Data model

Added to `packages/core-server/prisma/core.prisma`. `User` has the same shape as the other core models:

```prisma
model User {
  id           String                   @id @default(uuid()) @db.Uuid
  name         String
  email        String                   @unique
  ext          Json                     @default("{}")
  searchVector Unsupported("tsvector")?
  createdAt    DateTime                 @default(now())
  updatedAt    DateTime                 @updatedAt
  sessions     Session[]
  // @cde:extend User

  @@index([ext(ops: JsonbPathOps)], type: Gin)
  @@index([searchVector], type: Gin)
  @@index([name(ops: raw("gin_trgm_ops"))], type: Gin, map: "User_name_trgm_idx")
}

model Session {
  id        String   @id @default(uuid()) @db.Uuid
  userId    String   @db.Uuid
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  createdAt DateTime @default(now())

  @@index([userId])
}
```

The matching entry in `core-entities.ts` has path `users`, title field `name`, and two required fields, `name` and
`email`. Both are searchable and shown in lists.

Sessions do not expire on the server. The cookie lasts 30 days. Deleting a user deletes their sessions, so a
browser acting as that user becomes anonymous.

### What being an entity brings
- A "Users" item in the navigation and a count on the dashboard, in every install.
- List, detail and form pages, so there is no separate user management screen to build.
- `GET`, `POST`, `PUT` and `DELETE` on `/api/users`, open to anyone, like every other entity.
- Modules can use `extends: { User: … }` and `{ type: 'reference', ref: 'User' }`.
- The shared Playwright suite tests it automatically in every install.

## API

`/api/users` is the generic entity API. The session routes are new:

| Request | Result |
| --- | --- |
| `GET /api/session` | `{ user }`, where `user` is a `User` record or `null` |
| `POST /api/session` with `{ userId }` | Deletes any current session, creates a new one and sets the cookie. 422 if the user is unknown |
| `DELETE /api/session` | Deletes the session and clears the cookie. 204 |

The cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`. It is not `Secure`, because the demo stacks use plain HTTP.

## What module authors see

A new type in `@cde/sdk/server`:

```ts
export interface RequestContext {
  /** includes `ext`, but not `computed` fields */
  user: (EntityRecord & { name: string; email: string }) | null;
  sessionId: string | null;
}
```

Computed fields are left out because filling them in would run every `enrich('User')` hook on every request.

| Extension point | Change |
| --- | --- |
| Module routes | `req.cde` is a `RequestContext`, typed by augmenting Express's `Request` |
| `beforeSave`, `afterSave` | `SaveContext` gains `request: RequestContext` |
| `beforeDelete`, `enrich` | New second argument, `request: RequestContext` |
| `search.extend` | The existing `ctx` argument gains `request` |
| Web modules | `useCde().user`, a Vue ref, from `@cde/core-web/ui` |

These are all additions, so the existing `service-history` and `fleet` modules need no edits.

## Steps

### 1. The `User` entity and `Session` table
- Add both models to `core.prisma`, and `User` to `core-entities.ts`. Put it **after** `Customer` and `Car`:
  `runSeed` checks the first entity to decide whether a database is empty.
- In `packages/assembler/src/registry.ts`, reject a module entity named `Session`, and add `session` to
  `RESERVED_PATHS`. `User` and `users` are already protected by the existing checks against core entities.
- Create a migration for each of `bare`, `acme` and `globex`:
  `yarn cde migrate <customer> --name users_and_sessions`.
- In `runSeed`, create three demo users through the service layer when there are no users. Do this **before** the
  existing "database not empty" check, or demo databases that already have data would never get any. Customers without a `seed.ts` get them too.
- Update the tests that list core entities (`core-api.test.ts`, `assembler.test.ts`) and review the three
  registry snapshots.

**Done when** `yarn cde migrate-check` passes for all three customers, users can be managed in the UI, and an
existing demo database gains the demo users without losing data.

### 2. Sessions on the server
- Add `packages/core-server/src/session.ts` with the middleware and the routes above. The middleware reads the
  cookie, loads the session and its user, and sets `req.cde`. It skips the database when there is no cookie,
  and treats a malformed or unknown session id as anonymous.
- In `app.ts`, mount it after `/api/health` and `/api/meta`, and before the module routers and the generic
  `/api/:entity` routes.
- Read the one cookie with a few lines of code. The bundled server resolves npm packages from the repo root, so a
  second version of `cookie` next to Express's would be fragile.

**Done when** the session routes work and requests without a cookie behave as they do today.

### 3. The user in hooks
- Add `RequestContext` and the changes above to `packages/sdk/src/server.ts`.
- Give each public `EntityService` method an optional final `request` argument that defaults to anonymous. Pass
  it to every hook, including the `enrich` calls made by the internal `get` in `create`, `update` and `remove`.
- Pass `req.cde` from the generic routes in `app.ts`, and pass the context through `buildSearch`.

**Done when** a test module can see the right user in every hook and in its own route.

### 4. User picker
- In `main.ts`, load `/api/session` alongside `/api/meta`, and add `user` to `AppContext` as a ref.
- Add a `UserPicker.vue` to the top bar in `App.vue`: a dropdown labelled "Acting as", with every user plus
  "No user". Load the list each time it opens, so newly added users appear.
- Update the ref on change instead of reloading the page, so switching user does not discard a half-filled form.
- Fetch the session again when the window regains focus. Tabs share the cookie, so a tab could otherwise show
  one user while saving as another.

`apiFetch` needs no change: the browser sends the cookie on same-origin requests, and the Vite dev server proxies
`/api`.

**Done when** the chosen user is still shown after a reload, in both `yarn dev` and the Docker stack.

### 5. Tests and docs
- **Testkit:** add `t.as(userId)`, which starts a session and returns an `api` client that sends its cookie.
  Test installs are not seeded, so tests create their own users with `t.create('users', …)`.
- **Integration tests:**
  - choose, switch and clear a user
  - unknown user id, malformed cookie, and a session whose user was deleted
  - two simultaneous sessions do not see each other's user
  - the user reaches every hook, and is `null` for anonymous requests
  - a module can extend `User` and reference it
- **Assembler test:** the `Session` name and `session` path are rejected.
- **Playwright (shared, so it runs for every install):** pick a user, reload, clear; and two browser contexts
  acting as different users at once, which is the setup the next branch needs.
- **Docs:** update `DB-SCHEMA.md` and `FEATURES-FOR-DEVELOPERS.md`, and correct the sign-in and auth notes in
  `FEATURES-FOR-EXECS.md` and `findings.md` to say that users now exist but authentication does not.

## Risks and limits

- **It can look like security.** Anyone who can reach an install can act as, edit or delete any user. The docs
  should say this plainly.
- **One browser is one user.** All tabs share a session. To act as two people at once, use a second browser
  profile or a private window.
- **Required module fields on `User` would break the demo users**, because the shared seed cannot fill them in.
  No module does this today. The first customer that needs it will need its own demo users.
- **One extra query per request** for browsers with a session. This is fine for an experiment.

## What the next branch starts from

- `afterSave` receives the record, the operation and the user, which is enough to announce "Bob updated this"
  without changing the hook contract again. There is no `afterDelete` hook, so announcing deletions needs one.
- Nothing records who last changed a record. That needs a column such as `updatedById` on every entity, including
  the generated tables for module entities. It also needs a decision on what to show once that user is deleted.
- `PUT` replaces the core fields and the last save silently wins. That is the baseline behaviour for the
  experiment, and this branch does not change it.
- Module-owned tables, such as service records, are written by their own routes and do not run entity hooks.
  Changes to them will not be announced unless the module does it.
