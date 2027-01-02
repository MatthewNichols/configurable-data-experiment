import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChangeEvent, RecordEditor, EntityRecord } from '@cde/sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestInstall, type TestInstall } from '@cde/testkit';

const probe = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/probe');

let t: TestInstall;
let ada: EntityRecord;
beforeAll(async () => {
  t = await startTestInstall({ modules: [probe] });
  ada = await t.create('users', { name: 'Ada', email: 'ada@example.com' });
});
afterAll(() => t?.stop());

let n = 0;
const newCar = (ext = {}) => t.create('cars', { vin: `PATCH${++n}`, make: 'Saab', model: '900', year: 1990, color: 'Red', ext: { probe: ext } });
const read = async (id: string) => (await t.api.get(`/api/cars/${id}`)).body;
const patch = (id: string, changes: object, base?: object) => t.api.patch(`/api/cars/${id}`, { changes, base });

describe('PATCH merges by field', () => {
  it('keeps both edits when two people change different fields of the same version', async () => {
    const { id } = await newCar({ a: 1, b: 1 });
    expect((await patch(id, { color: 'Blue', 'probe.a': 2 }, { color: 'Red', 'probe.a': 1 })).status).toBe(200);
    expect((await patch(id, { year: 1991, 'probe.b': 3 }, { year: 1990, 'probe.b': 1 })).status).toBe(200);
    expect(await read(id)).toMatchObject({ color: 'Blue', year: 1991, make: 'Saab', ext: { probe: { a: 2, b: 3 } } });
  });

  it('rejects the whole save when one field clashes, and says what it is now', async () => {
    const { id } = await newCar();
    await patch(id, { color: 'Blue' }, { color: 'Red' });
    const res = await patch(id, { color: 'Green', year: 2000 }, { color: 'Red', year: 1990 });
    expect(res.status).toBe(409);
    expect(res.body.conflicts).toEqual({ color: { base: 'Red', current: 'Blue', yours: 'Green' } });
    expect(await read(id)).toMatchObject({ color: 'Blue', year: 1990 });
    // having seen Blue, saving over it is allowed; so is leaving the base out
    expect((await patch(id, { color: 'Green' }, { color: 'Blue' })).body.color).toBe('Green');
    expect((await patch(id, { color: 'Black' })).body.color).toBe('Black');
  });

  it('does not treat the same edit twice, or an empty value, as a clash', async () => {
    const { id } = await newCar();
    await patch(id, { color: 'Blue' }, { color: 'Red' });
    expect((await patch(id, { color: 'Blue' }, { color: 'Red' })).status).toBe(200);
    expect((await patch(id, { color: null }, { color: 'Blue' })).body.color).toBeNull();
    expect((await patch(id, { color: 'Teal', 'probe.a': 1 }, { color: '', 'probe.a': null })).status).toBe(200);
  });

  it('loses nothing when saves really overlap', async () => {
    for (let round = 0; round < 10; round++) {
      const { id } = await newCar({ a: 0, b: 0 });
      const edits = [{ color: 'Blue' }, { year: 2001 }, { model: '9-5' }, { 'probe.a': 7 }, { 'probe.b': 8 }, { 'probe.rep': ada.id }];
      const res = await Promise.all(edits.map((e) => patch(id, e)));
      expect(res.map((r) => r.status)).toEqual(edits.map(() => 200));
      expect(await read(id)).toMatchObject({ color: 'Blue', year: 2001, model: '9-5', ext: { probe: { a: 7, b: 8, rep: ada.id } } });
    }
  });

  it('lets exactly one of many simultaneous edits of one field win', async () => {
    const { id } = await newCar({ a: 0 });
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) => patch(id, { 'probe.a': i + 1 }, { 'probe.a': 0 })));
    const won = res.filter((r) => r.status === 200);
    expect(won).toHaveLength(1);
    expect(res.filter((r) => r.status === 409)).toHaveLength(19);
    expect((await read(id)).ext.probe.a).toBe(won[0].body.ext.probe.a);
  });

  it('validates fields and bodies', async () => {
    const { id } = await newCar();
    expect((await patch(id, { nope: 1, 'probe.zip': 1 })).body.fieldErrors).toEqual({ nope: 'Unknown field', 'probe.zip': 'Unknown field' });
    expect((await patch(id, { year: 1, make: '' })).body.fieldErrors).toEqual({ year: expect.any(String), make: expect.any(String) });
    expect((await patch(id, { 'probe.rep': id })).body.fieldErrors).toEqual({ 'probe.rep': 'User not found' });
    expect((await t.api.patch(`/api/cars/${id}`, { color: 'Blue' })).status).toBe(422);
    expect((await patch('nope', { color: 'Blue' })).status).toBe(404);
    expect((await patch('00000000-0000-4000-8000-000000000000', { color: 'Blue' })).status).toBe(404);
  });

  it('is not blocked by a stale reference elsewhere, and keeps data of uninstalled modules', async () => {
    const gone = await t.create('users', { name: 'Gone', email: 'gone@example.com' });
    const { id } = await newCar({ rep: gone.id });
    await t.install.prisma.car.update({ where: { id }, data: { ext: { probe: { rep: gone.id, old: 1 }, removed: { x: 1 } } } });
    await t.api.del(`/api/users/${gone.id}`);
    expect((await patch(id, { color: 'Blue' })).status).toBe(200);
    expect((await t.install.prisma.car.findUnique({ where: { id } })).ext).toEqual({ probe: { rep: gone.id, old: 1 }, removed: { x: 1 } });
  });
});

describe('GET /api/events', () => {
  async function listen(query: string, cookie = '') {
    const stop = new AbortController();
    const res = await fetch(`${t.url}/api/events?${query}`, { signal: stop.signal, headers: { cookie } });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const nextWith = async (prefix: string) => {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end < 0) {
          buffer += (await reader.read()).value ?? '';
          continue;
        }
        const message = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (message.startsWith(prefix)) return JSON.parse(message.slice(prefix.length));
      }
    };
    return {
      res,
      stop: () => stop.abort(),
      next: (): Promise<ChangeEvent> => nextWith('data: '),
      nextEditors: (): Promise<RecordEditor[]> => nextWith('event: editors\ndata: '),
    };
  }

  it('tells pages on a record who is editing it, until they leave', async () => {
    const [car, other] = [await newCar(), await newCar()];
    const cookie = (await fetch(`${t.url}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: ada.id }),
    })).headers.getSetCookie()[0].split(';')[0];
    const on = (id: string, rest = '') => `entity=Car&id=${id}${rest}`;
    const viewer = await listen(on(car.id, '&client=viewer'));
    expect(await viewer.nextEditors()).toEqual([]);

    const elsewhere = await listen(on(other.id, '&client=x&editing=1')); // another record
    const first = await listen(on(car.id, '&client=tab-1&editing=1'), cookie);
    const adaEditor = { clientId: 'tab-1', user: { id: ada.id, name: 'Ada' } };
    expect(await viewer.nextEditors()).toEqual([adaEditor]);
    const second = await listen(on(car.id, '&client=tab-2&editing=1'));
    expect(await second.nextEditors()).toEqual([adaEditor, { clientId: 'tab-2', user: null }]);
    expect(await viewer.nextEditors()).toHaveLength(2);
    first.stop();
    expect(await viewer.nextEditors()).toEqual([{ clientId: 'tab-2', user: null }]);
    for (const s of [viewer, elsewhere, second]) s.stop();
  });

  it('streams who changed which fields of a record, and nothing else', async () => {
    const [car, other] = [await newCar(), await newCar()];
    const feed = await listen(`entity=Car&id=${car.id}`);
    expect(feed.res.headers.get('content-type')).toBe('text/event-stream');
    const api = await t.as(ada.id);

    await api.patch(`/api/cars/${other.id}`, { changes: { color: 'Blue' } }); // another record
    await api.patch(`/api/cars/${car.id}`, { changes: { color: 'Red' } }); // no actual change
    await patch(car.id, { color: 'Green' }, { color: 'Black' }); // rejected
    await api.patch(`/api/cars/${car.id}`, { changes: { color: 'Blue', 'probe.a': 5 } });
    const first = await feed.next();
    expect(first).toEqual({
      op: 'update',
      entity: 'Car',
      id: car.id,
      user: { id: ada.id, name: 'Ada' },
      clientId: null,
      at: expect.any(String),
      changes: { color: { from: 'Red', to: 'Blue' }, 'probe.a': { from: null, to: 5 } },
    });

    await fetch(`${t.url}/api/cars/${car.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-cde-client': 'tab-1' },
      body: JSON.stringify({ vin: car.vin, make: 'Saab', model: '900', year: 1990, color: 'Blue', ext: { probe: { a: 6 } } }),
    });
    expect(await feed.next()).toMatchObject({ user: null, clientId: 'tab-1', changes: { 'probe.a': { from: 5, to: 6 } } });
    await api.del(`/api/cars/${car.id}`);
    expect(await feed.next()).toMatchObject({ op: 'delete', user: { name: 'Ada' }, changes: {} });
    feed.stop();
  });

  it('can follow a whole entity, and rejects unknown ones', async () => {
    const feed = await listen('entity=Car');
    await t.create('customers', { firstName: 'Not', lastName: 'Acar' });
    const car = await newCar();
    expect(await feed.next()).toMatchObject({ op: 'create', id: car.id, changes: { make: { from: null, to: 'Saab' } } });
    feed.stop();
    expect((await t.api.get('/api/events?entity=Boat')).status).toBe(404);
  });
});
