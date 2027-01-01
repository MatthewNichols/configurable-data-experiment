import { afterAll, beforeAll, expect, it } from 'vitest';
import { runSeed } from '@cde/core-server';
import { startTestInstall, type TestInstall } from '@cde/testkit';

let t: TestInstall;
beforeAll(async () => {
  t = await startTestInstall({ modules: [] });
});
afterAll(() => t?.stop());

it('adds demo users once, even to a database that already has data', async () => {
  const kept = await t.create('customers', { firstName: 'Already', lastName: 'Here' });
  const seed = async () => {
    throw new Error('must not reseed');
  };
  expect(await runSeed(t.install, seed)).toBe(false);
  expect(await runSeed(t.install, seed)).toBe(false);
  expect((await t.api.get('/api/users')).body.total).toBe(3);
  expect((await t.api.get(`/api/customers/${kept.id}`)).status).toBe(200);
});
