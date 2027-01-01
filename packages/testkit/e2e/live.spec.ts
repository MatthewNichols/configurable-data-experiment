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

test('edits of different fields merge; a clash asks, field by field', async ({ browser, baseURL }) => {
  const alice = await open(browser, baseURL!, 'Alice Martin', `/customers/${id}/edit`);
  const bob = await open(browser, baseURL!, 'Bob Keller', `/customers/${id}/edit`);
  pages = [alice, bob];
  for (const p of pages) await expect(input(p, 'phone')).toHaveValue('1');

  for (const key of ['firstName', 'lastName', 'phone']) await input(bob, key).fill(`9 Bob ${key}`);
  await bob.getByTestId('btn-save').click();
  await expect(alice.getByTestId('change-notice')).toContainText('Bob Keller changed');

  await input(alice, 'email').fill('alice-was-here@example.com'); // only Alice
  await input(alice, 'firstName').fill('Alice first'); // both
  await input(alice, 'lastName').fill('Alice last'); // both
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
