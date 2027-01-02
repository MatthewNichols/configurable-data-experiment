import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { apiCreate, loadRegistry, sampleInput } from '../src/e2e.ts';

/** Two people, two browsers, one record. Uses Customer, which every install has. */
const entity = loadRegistry().entities.Customer;
const label = (key: string) => entity.fields.find((f) => f.key === key)!.label;
const input = (page: Page, key: string) => page.getByTestId(`field-${key}`).locator('input');

async function open(browser: Browser, baseURL: string, name: string, url: string) {
  const page = await (await browser.newContext({ baseURL })).newPage();
  const users = await (await page.request.get('/api/users?pageSize=200')).json();
  const userId = users.items.find((u: { name: string }) => u.name === name).id;
  await page.request.post('/api/session', { data: { userId } });
  const connected = page.waitForResponse((r) => r.url().includes('/api/events'));
  await page.goto(url);
  await connected;
  return page;
}

let id: string;
let pages: Page[];
test.beforeEach(async ({ request }) => {
  pages = [];
  id = (await apiCreate(request, entity, { ...sampleInput(entity), firstName: 'Start', lastName: 'Start', phone: '1' })).id;
});
test.afterEach(() => Promise.all(pages.map((p) => p.context().close())));

test('an open record shows who changed what, without a reload', async ({ browser, baseURL }) => {
  const alice = await open(browser, baseURL!, 'Alice Martin', `/customers/${id}`);
  const bob = await open(browser, baseURL!, 'Bob Keller', `/customers/${id}/edit`);
  pages = [alice, bob];
  await expect(input(bob, 'phone')).toHaveValue('1');
  await input(bob, 'phone').fill('2');
  await bob.getByTestId('btn-save').click();

  await expect(alice.getByTestId('detail-phone')).toContainText('2');
  await expect(alice.getByTestId('change-notice')).toHaveText(`Bob Keller changed ${label('phone')}`);
  await expect(bob.getByTestId('detail-phone')).toContainText('2');
  await expect(bob.getByTestId('change-notice')).toHaveCount(0); // not told about his own change

  await bob.getByTestId('btn-delete').click();
  await bob.getByRole('button', { name: 'Delete', exact: true }).last().click();
  await expect(alice.getByTestId('change-notice')).toContainText('Bob Keller deleted this');
});

test('a changed field is highlighted until dismissed', async ({ browser, baseURL }) => {
  const alice = await open(browser, baseURL!, 'Alice Martin', `/customers/${id}`);
  const bob = await open(browser, baseURL!, 'Bob Keller', `/customers/${id}`);
  pages = [alice, bob];
  const patch = async (phone: string) =>
    expect((await bob.request.patch(`/api/customers/${id}`, { data: { changes: { phone } } })).ok()).toBe(true);
  const mark = alice.getByTestId('changed-phone');

  await expect(alice.getByTestId('detail-phone')).toContainText('1');
  await patch('2');
  await expect(mark).toHaveText(/Bob Keller changed this, was\s+1$/);
  await expect(alice.locator('[data-testid^="changed-"]')).toHaveCount(1);
  await patch('3');
  await expect(alice.getByTestId('detail-phone')).toContainText('3');
  await expect(mark).toHaveText(/was\s+1$/); // still what Alice first saw
  await patch('1');
  await expect(mark).toHaveCount(0); // back to what she saw

  await patch('4');
  await expect(mark).toBeVisible();
  await alice.getByTestId('change-notice').getByRole('button').click();
  await expect(mark).toHaveCount(0);
  await expect(alice.getByTestId('change-notice')).toHaveCount(0);
  await patch('5');
  await expect(mark).toHaveText(/was\s+4$/);
});

test('the edit form fills in untouched fields and offers values for the others', async ({ browser, baseURL }) => {
  const alice = await open(browser, baseURL!, 'Alice Martin', `/customers/${id}/edit`);
  const bob = await open(browser, baseURL!, 'Bob Keller', `/customers/${id}`);
  pages = [alice, bob];
  await expect(input(alice, 'phone')).toHaveValue('1');
  await input(alice, 'email').fill('alice-typed@example.com');
  await input(alice, 'lastName').fill('Alice last');
  const patch = async (changes: Record<string, string>) =>
    expect((await bob.request.patch(`/api/customers/${id}`, { data: { changes } })).ok()).toBe(true);
  await patch({ phone: '2', lastName: 'Bob last' });

  const phone = alice.getByTestId('notice-phone');
  const lastName = alice.getByTestId('notice-lastName');
  await expect(phone).toContainText(`Bob Keller changed ${label('phone')} to 2`);
  await expect(lastName).toContainText('to Bob last');
  await expect(input(alice, 'phone')).toHaveValue('2'); // she had not touched it
  await expect(alice.getByTestId('filled-phone')).toHaveCount(1);
  await expect(phone.getByTestId('use-value')).toHaveCount(0);
  await expect(input(alice, 'lastName')).toHaveValue('Alice last'); // she had
  await expect(alice.getByTestId('filled-lastName')).toHaveCount(0);
  await lastName.getByTestId('use-value').click(); // replaces what she typed
  await expect(input(alice, 'lastName')).toHaveValue('Bob last');
  await expect(input(alice, 'email')).toHaveValue('alice-typed@example.com');

  await input(alice, 'phone').focus(); // now it must not change under her hands
  await expect(alice.getByTestId('filled-phone')).toHaveCount(0);
  await patch({ phone: '3' });
  await expect(phone).toContainText('to 3');
  await expect(phone.getByTestId('use-value')).toBeVisible();
  await expect(input(alice, 'phone')).toHaveValue('2');
  await input(alice, 'email').focus(); // left without typing, so it catches up
  await expect(input(alice, 'phone')).toHaveValue('3');
  await alice.getByTestId('btn-save').click();
  await expect(alice).toHaveURL(new RegExp(`/customers/${id}$`)); // no conflict
  const saved = await (await alice.request.get(`/api/customers/${id}`)).json();
  expect(saved).toMatchObject({ phone: '3', lastName: 'Bob last', email: 'alice-typed@example.com' });
});

test('edits of different fields merge; a clash asks, field by field', async ({ browser, baseURL }) => {
  const alice = await open(browser, baseURL!, 'Alice Martin', `/customers/${id}/edit`);
  const bob = await open(browser, baseURL!, 'Bob Keller', `/customers/${id}/edit`);
  pages = [alice, bob];
  for (const p of pages) await expect(input(p, 'phone')).toHaveValue('1');

  await input(alice, 'email').fill('alice-was-here@example.com'); // only Alice
  await input(alice, 'firstName').fill('Alice first'); // both
  await input(alice, 'lastName').fill('Alice last'); // both
  for (const key of ['firstName', 'lastName', 'phone']) await input(bob, key).fill(`9 Bob ${key}`);
  await bob.getByTestId('btn-save').click();
  await expect(alice.getByTestId('change-notice')).toContainText('Bob Keller changed');

  await alice.getByTestId('btn-save').click();
  await expect(alice.getByTestId('conflict-firstName')).toContainText('Bob Keller changed this to 9 Bob firstName');
  await expect(alice.getByTestId('conflict-phone')).toHaveCount(0);

  await alice.getByTestId('conflict-firstName').getByTestId('keep-mine').click();
  await alice.getByTestId('conflict-lastName').getByTestId('use-theirs').click();
  await expect(input(alice, 'lastName')).toHaveValue('9 Bob lastName');
  await alice.getByTestId('btn-save').click();
  await expect(alice).toHaveURL(new RegExp(`/customers/${id}$`));

  const saved = await (await alice.request.get(`/api/customers/${id}`)).json();
  expect(saved).toMatchObject({ firstName: 'Alice first', lastName: '9 Bob lastName', phone: '9 Bob phone', email: 'alice-was-here@example.com' });
});

test('the edit form shows who else is editing, while they are', async ({ browser, baseURL }) => {
  const edit = `/customers/${id}/edit`;
  const alice = await open(browser, baseURL!, 'Alice Martin', edit);
  const bob = await open(browser, baseURL!, 'Bob Keller', `/customers/${id}`);
  pages = [alice, bob];
  const seenBy = (page: Page) => page.getByTestId('editing-now');
  await expect(input(alice, 'phone')).toHaveValue('1');
  await expect(seenBy(alice)).toHaveCount(0); // Bob is only looking
  await expect(seenBy(bob)).toHaveText('Alice Martin is editing'); // and knows before he clicks Edit

  await bob.getByTestId('btn-edit').click();
  await expect(seenBy(alice)).toHaveText('Bob Keller is also editing');
  await expect(seenBy(bob)).toHaveText('Alice Martin is also editing');

  const carol = await open(browser, baseURL!, 'Carol Singh', edit);
  pages.push(carol);
  await expect(seenBy(alice)).toHaveText('Bob Keller and Carol Singh are also editing');
  await carol.close();
  await expect(seenBy(alice)).toHaveText('Bob Keller is also editing');

  // Bob hands over to Carol without leaving the form
  await bob.getByTestId('user-picker').locator('.p-select').click();
  await bob.getByRole('option', { name: 'Carol Singh', exact: true }).click();
  await expect(seenBy(alice)).toHaveText('Carol Singh is also editing');

  await input(bob, 'phone').fill('2');
  await bob.getByTestId('btn-save').click();
  await expect(seenBy(alice)).toHaveCount(0);
  await expect(seenBy(bob)).toHaveText('Alice Martin is editing');

  const secondTab = await alice.context().newPage();
  await secondTab.goto(`/customers/${id}`);
  await expect(seenBy(secondTab)).toHaveText('You are editing this in another tab');
  await secondTab.goto(edit);
  await expect(seenBy(alice)).toHaveText('You are also editing this in another tab');
});

test('cancelling an edit leaves it, also in a tab with no history', async ({ browser, baseURL }) => {
  const detail = `/customers/${id}`;
  const alice = await open(browser, baseURL!, 'Alice Martin', `${detail}/edit`);
  const bob = await open(browser, baseURL!, 'Bob Keller', detail);
  pages = [alice, bob];
  const seen = alice.getByTestId('editing-now');
  const cancel = async (page: Page) => {
    await expect(seen).toHaveText('Bob Keller is also editing');
    await page.getByTestId('btn-cancel').click();
    await expect(page).toHaveURL(new RegExp(`${detail}$`));
    await expect(seen).toHaveCount(0);
  };
  await bob.getByTestId('btn-edit').click();
  await cancel(bob);

  const popup = bob.waitForEvent('popup'); // a new tab straight on the form: nothing to go back to
  await bob.evaluate((url) => void window.open(url), `${detail}/edit`);
  await cancel(await popup);
});

/**
 * Like VS Code's port forwarding: when the browser closes a connection, the server's side stays open,
 * so the server cannot tell from the connection that a page has gone.
 */
async function holdingProxy(target: URL) {
  const upstreams: Socket[] = [];
  const server = createServer((browser) => {
    const upstream = connect(Number(target.port), target.hostname);
    upstreams.push(upstream);
    browser.on('data', (d) => upstream.write(d));
    upstream.on('data', (d) => browser.writable && browser.write(d));
    upstream.on('end', () => browser.end());
    for (const s of [browser, upstream]) s.on('error', () => {});
  });
  await new Promise<void>((done) => server.listen(0, done));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    close: () => {
      upstreams.forEach((s) => s.destroy());
      server.close();
    },
  };
}

test('each change in the edit form notice can be dismissed on its own', async ({ browser, baseURL }) => {
  const alice = await open(browser, baseURL!, 'Alice Martin', `/customers/${id}/edit`);
  const bob = await open(browser, baseURL!, 'Bob Keller', `/customers/${id}`);
  pages = [alice, bob];
  await expect(input(alice, 'phone')).toHaveValue('1');
  await input(alice, 'phone').fill('mine');
  const patch = async (changes: Record<string, string>) =>
    expect((await bob.request.patch(`/api/customers/${id}`, { data: { changes } })).ok()).toBe(true);
  const row = (key: string) => alice.getByTestId(`notice-${key}`);
  await patch({ phone: '2', lastName: 'Bob last' });
  await expect(row('lastName')).toBeVisible();

  /** true if the element was seen part-way faded before it went */
  const fades = (selector: string) =>
    alice.evaluate(
      (sel) =>
        new Promise<boolean>((done) => {
          let partly = false;
          const look = () => {
            const el = document.querySelector(sel);
            if (!el) return done(partly);
            const opacity = Number(getComputedStyle(el).opacity);
            if (opacity > 0.05 && opacity < 0.95) partly = true;
            requestAnimationFrame(look);
          };
          look();
        }),
      selector,
    );
  const phoneFades = fades('[data-testid="notice-phone"]');
  await row('phone').getByTestId('dismiss-change').click();
  expect(await phoneFades).toBe(true);
  await expect(row('lastName')).toBeVisible();
  await expect(input(alice, 'phone')).toHaveValue('mine'); // dismissing changes nothing in the form
  const allFades = fades('div:has(> [data-testid="change-notice"])');
  await row('lastName').getByTestId('dismiss-change').click(); // the last one takes the message with it
  expect(await allFades).toBe(true);
  await expect(alice.getByTestId('change-notice')).toHaveCount(0);

  await patch({ phone: '3' }); // a new change to a dismissed field
  await expect(row('phone')).toContainText('to 3');
  await expect(row('lastName')).toHaveCount(0);
  await row('phone').getByTestId('dismiss-change').click();
  await alice.getByTestId('btn-save').click(); // and a clash still names who
  await expect(alice.getByTestId('conflict-phone')).toContainText('Bob Keller changed this to 3');
});

for (const via of ['directly', 'through a proxy that holds connections open'])
  test(`both edit, then leave in every way, ${via}: nobody stays listed`, async ({ browser, baseURL }) => {
    const proxy = via === 'directly' ? undefined : await holdingProxy(new URL(baseURL!));
    try {
      const url = proxy?.url ?? baseURL!;
      const detail = `/customers/${id}`;
      const alice = await open(browser, url, 'Alice Martin', detail);
      const carol = await open(browser, url, 'Carol Singh', detail);
      pages = [alice, carol];
      const seenBy = (page: Page) => page.getByTestId('editing-now');
      const bothEdit = async () => {
        await alice.getByTestId('btn-edit').click();
        if (!carol.url().endsWith('/edit')) await carol.getByTestId('btn-edit').click();
        await expect(seenBy(alice)).toHaveText('Carol Singh is also editing');
        await expect(seenBy(carol)).toHaveText('Alice Martin is also editing');
      };
      for (let round = 0; round < 2; round++) {
        await bothEdit();
        await alice.getByTestId('btn-cancel').click();
        await expect(seenBy(carol)).toHaveCount(0);
        await carol.getByTestId('btn-cancel').click();
        await expect(carol).toHaveURL(new RegExp(`${detail}$`));
      }
      await bothEdit();
      await alice.goto('/customers'); // leaves the page without the app closing anything
      await expect(seenBy(carol)).toHaveCount(0);
      await alice.goto(detail);
      await bothEdit();
      await alice.close({ runBeforeUnload: true }); // closing the tab, as a person would
      await expect(seenBy(carol)).toHaveCount(0);
    } finally {
      proxy?.close();
    }
  });
