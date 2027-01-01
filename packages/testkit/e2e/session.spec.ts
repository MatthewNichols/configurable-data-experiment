import { expect, test, type Page } from '@playwright/test';
import { apiCreate, loadRegistry, sampleInput } from '../src/e2e.ts';

const entity = loadRegistry().entities.User;
const picker = (page: Page) => page.getByTestId('user-picker');

async function pick(page: Page, name: string) {
  await picker(page).locator('.p-select').click();
  await page.getByRole('option', { name, exact: true }).click();
  await expect(picker(page)).toContainText(name);
}
const actingAs = async (page: Page) => (await (await page.request.get('/api/session')).json()).user?.name ?? null;

test('pick a user without losing a half-filled form, reload, clear', async ({ page, request }) => {
  const user = await apiCreate(request, entity, sampleInput(entity));
  const name = String(user.name);

  await page.goto('/customers/new');
  await expect(picker(page)).toContainText('No user');
  const first = page.getByTestId('field-firstName').locator('input');
  await first.fill('Half typed');
  await pick(page, name);
  await expect(first).toHaveValue('Half typed');
  await expect.poll(() => actingAs(page)).toBe(name);

  await page.reload();
  await expect(picker(page)).toContainText(name);

  await pick(page, 'No user');
  await expect.poll(() => actingAs(page)).toBeNull();
  await page.reload();
  await expect(picker(page)).toContainText('No user');
});

test('two browsers act as different users; tabs of one browser agree', async ({ browser, baseURL }) => {
  const a = await browser.newContext({ baseURL });
  const b = await browser.newContext({ baseURL });
  const [alice, bob] = [await a.newPage(), await b.newPage()];
  await Promise.all([alice.goto('/'), bob.goto('/')]);
  await pick(alice, 'Alice Martin');
  await pick(bob, 'Bob Keller');
  await Promise.all([alice.reload(), bob.reload()]);
  await expect(picker(alice)).toContainText('Alice Martin');
  await expect(picker(bob)).toContainText('Bob Keller');

  const tab = await a.newPage();
  await tab.goto('/');
  await pick(tab, 'Carol Singh');
  await alice.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(picker(alice)).toContainText('Carol Singh');
  await expect(picker(bob)).toContainText('Bob Keller');
  await Promise.all([a.close(), b.close()]);
});
