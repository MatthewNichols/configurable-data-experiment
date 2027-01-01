import type { EntityRecord } from '@cde/sdk';
import type { Install } from './app.ts';

export interface SeedApi {
  create(entity: string, data: Record<string, unknown>): Promise<EntityRecord>;
  prisma: any;
}

export type SeedFn = (api: SeedApi) => Promise<void>;

/** People to act as in the demos. Every install gets them, whatever else its seed creates. */
const DEMO_USERS = [
  { name: 'Alice Martin', email: 'alice@example.com' },
  { name: 'Bob Keller', email: 'bob@example.com' },
  { name: 'Carol Singh', email: 'carol@example.com' },
];

/** Runs a customer's seed through the normal service layer (validation + module hooks) if the DB is empty. */
export async function runSeed(install: Install, seed: SeedFn): Promise<boolean> {
  // before the "not empty" check, so databases seeded before users existed get them too
  const users = await install.service.list('User', { pageSize: 1 });
  if (users.total === 0) for (const u of DEMO_USERS) await install.service.create('User', u);

  const first = install.registry.entityOrder[0];
  const { total } = await install.service.list(first, { pageSize: 1 });
  if (total > 0) return false;
  await seed({ create: (e, d) => install.service.create(e, d), prisma: install.prisma });
  return true;
}
