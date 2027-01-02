import { expect, test, type Page } from '@playwright/test';
import { apiCreate, loadRegistry, sampleInput } from '../src/e2e.ts';

const entity = loadRegistry().entities.Customer;
const input = (page: Page, key: string) => page.getByTestId(`field-${key}`).locator('input');
const status = (page: Page) => page.getByTestId('autosave-status');

async function setAutosave(page: Page, on: boolean) {
  await page.getByTestId('btn-edit-options').click();
  const toggle = page.getByRole('switch', { name: 'Auto save' });
  await expect(toggle).toBeChecked({ checked: !on });
  await page.getByTestId('opt-autosave').click();
  await expect(toggle).toBeChecked({ checked: on });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

let id: string;
const saved = async (page: Page) => (await page.request.get(`/api/customers/${id}`)).json();
const expectSaved = (page: Page, values: Record<string, unknown>) => expect.poll(() => saved(page)).toMatchObject(values);
/** someone else, in another browser */
const other = async (page: Page, changes: Record<string, unknown>) =>
  expect((await page.request.patch(`/api/customers/${id}`, { data: { changes } })).ok()).toBe(true);

test.beforeEach(async ({ request }) => {
  id = (await apiCreate(request, entity, { ...sampleInput(entity), firstName: 'Start', lastName: 'Start', phone: '1' })).id;
});

test('auto save is off until chosen, is remembered, and swaps the buttons', async ({ page }) => {
  await page.goto(`/customers/${id}/edit`);
  await expect(input(page, 'phone')).toHaveValue('1');
  await expect(page.getByTestId('btn-save')).toBeVisible();
  await expect(page.getByTestId('btn-done')).toHaveCount(0);

  await input(page, 'phone').fill('2'); // typed before turning it on
  await setAutosave(page, true);
  for (const b of ['btn-save', 'btn-cancel']) await expect(page.getByTestId(b)).toHaveCount(0);
  await expectSaved(page, { phone: '2' });

  await page.reload();
  await expect(page.getByTestId('btn-done')).toBeVisible();
  await page.goto('/customers/new'); // nothing to save into yet
  await expect(page.getByTestId('btn-save')).toBeVisible();

  await page.goto(`/customers/${id}/edit`);
  await expect(input(page, 'phone')).toHaveValue('2');
  await setAutosave(page, false);
  await expect(page.getByTestId('btn-save')).toBeVisible();
  await input(page, 'phone').fill('3');
  await input(page, 'email').focus();
  await page.waitForTimeout(1500);
  expect((await saved(page)).phone).toBe('2');
});

test('fields save one by one, and an invalid one holds back only itself', async ({ page }) => {
  await page.goto(`/customers/${id}/edit`);
  await expect(input(page, 'phone')).toHaveValue('1');
  await setAutosave(page, true);

  const patches: string[][] = [];
  page.on('request', (r) => r.method() === 'PATCH' && patches.push(Object.keys(r.postDataJSON().changes)));
  await input(page, 'phone').fill('2');
  await expectSaved(page, { phone: '2' }); // after a pause, still in the field
  await expect(status(page)).toHaveText('All changes saved');

  await input(page, 'lastName').fill('');
  await input(page, 'firstName').fill('New first');
  await input(page, 'phone').focus();
  await expectSaved(page, { firstName: 'New first', lastName: 'Start' });
  await expect(page.getByTestId('error-lastName')).toHaveText('Required');
  expect(patches).toEqual([['phone'], ['firstName']]);

  await page.getByTestId('btn-done').click();
  await expect(status(page)).toHaveText('Some changes are not saved yet');
  await expect(page).toHaveURL(/\/edit$/);
  await input(page, 'lastName').fill('New last');
  await page.getByTestId('btn-done').click(); // without waiting for the pause
  await expect(page).toHaveURL(new RegExp(`/customers/${id}$`));
  await expect(page.getByTestId('detail-lastName')).toContainText('New last');

  // leaving any other way saves too, and giving up is possible
  await page.getByTestId('btn-edit').click();
  await expect(input(page, 'phone')).toHaveValue('2');
  await input(page, 'phone').fill('3');
  await page.getByTestId('nav-/customers').click();
  await expect(page).toHaveURL(/\/customers$/);
  await expectSaved(page, { phone: '3' });
  await page.goto(`/customers/${id}/edit`);
  await expect(input(page, 'phone')).toHaveValue('3');
  await input(page, 'lastName').fill('');
  await page.getByTestId('btn-done').click();
  await page.getByTestId('btn-leave-unsaved').click();
  await expect(page).toHaveURL(new RegExp(`/customers/${id}$`));
  await expectSaved(page, { lastName: 'New last' });
});

test('a clash holds back that field until it is settled', async ({ page }) => {
  await page.goto(`/customers/${id}/edit`);
  await expect(input(page, 'phone')).toHaveValue('1');
  await setAutosave(page, true);
  await input(page, 'phone').focus();
  await other(page, { phone: '2' });
  await expect(page.getByTestId('notice-phone')).toContainText('to 2');

  await input(page, 'phone').fill('3');
  await input(page, 'email').fill('mine@example.com');
  await expect(page.getByTestId('conflict-phone')).toContainText('changed this to 2');
  await expectSaved(page, { phone: '2', email: 'mine@example.com' });
  await page.getByTestId('conflict-phone').getByTestId('keep-mine').click();
  await expectSaved(page, { phone: '3' });
  await expect(page.getByTestId('notice-phone')).toHaveCount(0); // theirs is no longer the current value

  await other(page, { phone: '4' });
  await expect(input(page, 'phone')).toHaveValue('4'); // saved and left, so it follows theirs
  await input(page, 'phone').fill('5'); // no clash: theirs was already in the form
  await expectSaved(page, { phone: '5' });
  await expect(page.getByTestId('conflict-phone')).toHaveCount(0);
});

test('auto fill can be turned off, and catches up when turned on again', async ({ page }) => {
  const toggle = async () => {
    await page.getByTestId('btn-edit-options').click();
    await page.getByTestId('opt-autofill').click();
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await page.goto(`/customers/${id}/edit`);
  await expect(input(page, 'phone')).toHaveValue('1');
  await toggle();
  await page.reload(); // remembered
  await expect(input(page, 'phone')).toHaveValue('1');
  await expect(page.getByTestId('btn-save')).toBeVisible(); // the other option is unaffected

  await other(page, { phone: '2', email: 'theirs@example.com' });
  await expect(page.getByTestId('notice-email').getByTestId('use-value')).toBeVisible();
  await page.getByTestId('notice-phone').getByTestId('use-value').click();
  await expect(input(page, 'phone')).toHaveValue('2');
  await expect(input(page, 'email')).not.toHaveValue('theirs@example.com');

  await toggle();
  await expect(input(page, 'email')).toHaveValue('theirs@example.com');
  await expect(page.getByTestId('filled-email')).toHaveCount(1);
});

test('change messages can dismiss themselves after a chosen time', async ({ page }) => {
  const seconds = page.getByTestId('opt-dismiss-seconds').locator('input');
  const row = (key: string) => page.getByTestId(`notice-${key}`);
  await page.goto(`/customers/${id}/edit`);
  await expect(input(page, 'phone')).toHaveValue('1');
  await other(page, { phone: '2' });
  await expect(row('phone')).toBeVisible();

  await page.getByTestId('btn-edit-options').click();
  await expect(page.getByRole('switch', { name: 'Auto dismiss' })).not.toBeChecked();
  await expect(seconds).toHaveValue('30');
  await expect(seconds).toBeDisabled();
  await page.getByTestId('opt-autodismiss').click();
  await seconds.fill('3');
  await seconds.press('Tab');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row('phone')).toHaveCount(0); // already there when it was turned on

  await page.reload(); // remembered
  await expect(input(page, 'phone')).toHaveValue('2');
  await other(page, { phone: '3' });
  await expect(row('phone')).toBeVisible();
  await page.waitForTimeout(1500);
  await other(page, { lastName: 'Later' }); // has its own, later, time
  await expect(row('lastName')).toBeVisible();
  await expect(row('phone')).toHaveCount(0);
  await expect(row('lastName')).toBeVisible();

  await row('lastName').hover(); // held while pointed at
  await page.waitForTimeout(4000);
  await expect(row('lastName')).toBeVisible();
  await page.getByTestId('field-phone').hover();
  await expect(row('lastName')).toHaveCount(0);
  await expect(input(page, 'lastName')).toHaveValue('Later'); // only the message goes
});

test('two people auto saving see each other in their forms', async ({ browser, baseURL }) => {
  const pages: Page[] = [];
  for (let i = 0; i < 2; i++) {
    const page = await (await browser.newContext({ baseURL })).newPage();
    await page.addInitScript(() => localStorage.setItem('cde.editOptions', '{"autosave":true}'));
    await page.goto(`/customers/${id}/edit`);
    await expect(input(page, 'phone')).toHaveValue('1');
    pages.push(page);
  }
  const [a, b] = pages;
  for (let round = 1; round <= 3; round++) {
    await input(a, 'phone').fill(`a${round}`);
    await input(b, 'lastName').fill(`b${round}`);
    await input(a, 'email').focus();
    await input(b, 'email').focus();
    for (const p of pages) {
      await expect(input(p, 'phone')).toHaveValue(`a${round}`);
      await expect(input(p, 'lastName')).toHaveValue(`b${round}`);
    }
  }
  // the same field, in turn: each edit starts from the other's value, so nothing clashes
  await input(b, 'phone').fill('b-phone');
  await input(b, 'email').focus();
  await expect(input(a, 'phone')).toHaveValue('b-phone');
  await input(a, 'phone').fill('a-phone');
  await input(a, 'email').focus();
  await expect(input(b, 'phone')).toHaveValue('a-phone');
  for (const p of pages) {
    await expect(p.getByTestId('conflict-phone')).toHaveCount(0);
    await expect(status(p)).toHaveText('All changes saved');
  }
  await expectSaved(a, { phone: 'a-phone', lastName: 'b3' });
  for (const p of pages) await p.context().close();
});
