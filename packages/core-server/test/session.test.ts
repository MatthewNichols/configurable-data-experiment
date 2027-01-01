import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { EntityRecord } from '@cde/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestInstall, type TestInstall } from '@cde/testkit';

const probe = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/probe');
const MISSING = '00000000-0000-4000-8000-000000000000';

describe('users and sessions', () => {
  let t: TestInstall;
  let ada: EntityRecord;
  let bob: EntityRecord;
  beforeAll(async () => {
    t = await startTestInstall({ modules: [probe] });
    ada = await t.create('users', { name: 'Ada', email: 'ada@example.com', ext: { probe: { team: 'blue' } } });
    bob = await t.create('users', { name: 'Bob', email: 'bob@example.com' });
  });
  afterAll(() => t?.stop());

  const send = (method: string, cookie?: string, body?: unknown) =>
    fetch(`${t.url}/api/session`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  const cookieOf = (res: Response) => res.headers.getSetCookie()[0].split(';')[0];
  const userOf = async (cookie?: string) => (await (await send('GET', cookie)).json()).user;

  it('picks, switches and clears a user', async () => {
    expect(await userOf()).toBeNull();

    const picked = await send('POST', undefined, { userId: ada.id });
    expect(picked.status).toBe(201);
    expect(picked.headers.getSetCookie()[0]).toMatch(/^cde_session_test=[0-9a-f-]{36};.*HttpOnly; SameSite=Lax/);
    const first = cookieOf(picked);
    expect(await userOf(`other=1; ${first}`)).toMatchObject({ id: ada.id, name: 'Ada', ext: { probe: { team: 'blue' } } });

    const second = cookieOf(await send('POST', first, { userId: bob.id }));
    expect((await userOf(second)).name).toBe('Bob');
    expect(await userOf(first)).toBeNull(); // replaced, not left behind

    const cleared = await send('DELETE', second);
    expect(cleared.status).toBe(204);
    expect(cleared.headers.getSetCookie()[0]).toMatch(/^cde_session_test=;.*Expires=Thu, 01 Jan 1970/);
    expect(await userOf(second)).toBeNull();
  });

  it('rejects unknown users and keeps the current session', async () => {
    const cookie = cookieOf(await send('POST', undefined, { userId: ada.id }));
    for (const body of [{ userId: MISSING }, { userId: 'nope' }, { userId: 7 }, {}]) {
      const res = await send('POST', cookie, body);
      expect(res.status).toBe(422);
      expect((await res.json()).fieldErrors).toEqual({ userId: 'User not found' });
    }
    expect((await userOf(cookie)).name).toBe('Ada');
  });

  it('treats malformed, unknown and orphaned sessions as anonymous', async () => {
    expect(await userOf('cde_session_test=garbage')).toBeNull();
    expect(await userOf('cde_session_test=%E0%A4%A')).toBeNull();
    expect(await userOf(`cde_session_test=${MISSING}`)).toBeNull();

    const temp = await t.create('users', { name: 'Temp', email: 'temp@example.com' });
    const api = await t.as(temp.id);
    expect((await api.get('/api/session')).body.user.name).toBe('Temp');
    expect((await api.del(`/api/users/${temp.id}`)).status).toBe(204);
    expect((await api.get('/api/session')).body.user).toBeNull();
    expect((await api.get('/api/cars')).status).toBe(200);
  });

  it('keeps simultaneous sessions apart', async () => {
    const [a, b] = await Promise.all([t.as(ada.id), t.as(bob.id)]);
    const names = await Promise.all(
      Array.from({ length: 20 }, async (_, i) => (await (i % 2 ? b : a).get('/api/session')).body.user.name),
    );
    expect(names).toEqual(Array.from({ length: 20 }, (_, i) => (i % 2 ? 'Bob' : 'Ada')));
  });

  it.each([['Ada'], [null]])('passes the user to every extension point (%s)', async (name) => {
    const api = name ? await t.as(ada.id) : t.api;
    const seen = async () => (await api.get('/api/modules/probe/seen')).body;
    const car = { vin: `PROBE${name}`, make: 'A', model: 'B', year: 2020 };
    await seen();

    const { id } = (await api.post('/api/cars', car)).body;
    expect((await seen()).seen).toEqual([['beforeSave:create', name], ['enrich', name], ['afterSave:create', name]]);
    await api.put(`/api/cars/${id}`, car);
    expect((await seen()).seen).toEqual([['enrich', name], ['beforeSave:update', name], ['enrich', name], ['afterSave:update', name]]);
    await api.patch(`/api/cars/${id}`, { changes: { color: 'Red' } });
    expect((await seen()).seen).toEqual([['enrich', name], ['beforeSave:update', name], ['enrich', name], ['afterSave:update', name]]);
    await api.get('/api/cars?filter[probe.any]=true');
    expect((await seen()).seen).toEqual([['search', name], ['enrich', name]]);
    await api.get(`/api/cars/${id}`);
    expect((await seen()).seen).toEqual([['enrich', name]]);
    await api.del(`/api/cars/${id}`);
    const last = await seen();
    expect(last.seen).toEqual([['enrich', name], ['beforeDelete', name]]);
    expect(last.route?.name ?? null).toBe(name);
  });

  it('lets modules extend and reference users', async () => {
    expect((await t.api.get('/api/users?filter[probe.team]=blue')).body.items.map((u: any) => u.name)).toEqual(['Ada']);
    const car = { vin: 'REP0000000000001', make: 'A', model: 'B', year: 2020 };
    await t.create('cars', { ...car, ext: { probe: { rep: bob.id } } });
    expect((await t.api.get(`/api/cars?filter[probe.rep]=${bob.id}`)).body.total).toBe(1);
    const bad = await t.api.post('/api/cars', { ...car, vin: 'REP2', ext: { probe: { rep: MISSING } } });
    expect(bad.body.fieldErrors).toEqual({ 'probe.rep': 'User not found' });
  });

  it('requires a unique email', async () => {
    expect((await t.api.post('/api/users', { name: 'Ada 2', email: 'ada@example.com' })).status).toBe(409);
  });
});
