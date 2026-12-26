import os from 'node:os';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { FIRST } from '../playwright.config';

const accessible = async (page: Page, where: string) => {
  // Colours can only be judged when the pictures have come in and nothing moves any more.
  await page.waitForTimeout(500);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const found = violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`);
  expect(found, where).toEqual([]);
};
/** The server starts without a key: with one, and everything looked up. */
test.beforeAll(async ({ request }) => {
  const headers = { 'x-trio': '1' };
  await request.post('/api/settings/tmdb', { headers, data: { key: 'a'.repeat(32) } });
  const running = async () => (await (await request.get('/api/status')).json()).update.running;
  await expect.poll(running, { timeout: 60_000 }).toBe(false);
});

test('first start: a folder, a key, and the library', async ({ page }) => {
  const base = `http://127.0.0.1:${FIRST}`;
  await page.goto(base);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('in one place');
  await accessible(page, 'setup');
  const folder = path.join(os.tmpdir(), 'trio-e2e-first', 'library', 'Movies');
  await page.getByLabel('Folder with videos').fill(folder);
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByTestId('folder-check')).toHaveText('12 videos found.');
  await expect(page.getByRole('button', { name: 'Movies' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('checkbox', { name: /Allow it/ }).check();
  await page.getByRole('button', { name: 'Add folder' }).click();
  await page.getByRole('button', { name: 'Open the library' }).click();
  await expect(page.getByTestId('hero')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('link', { name: /Anora/ }).first()).toBeVisible({ timeout: 15_000 });
  await page.goto(`${base}/settings`);
  await page.getByLabel('TMDB key').fill('0'.repeat(32));
  await page.getByRole('button', { name: 'Save key' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'doesn’t accept the key' })).toBeVisible();
});

test('watch an episode here, and go on with it from home', async ({ page }) => {
  await page.goto('/tv');
  await page.getByRole('link', { name: /Alien: Earth/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Alien: Earth' })).toBeVisible();
  await expect(page.getByTestId('episode')).toHaveCount(8);
  await accessible(page, 'title');
  await page.getByRole('button', { name: /Play episode 2,/ }).click();
  const video = page.getByTestId('video');
  await expect(video).toHaveJSProperty('paused', false);
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = 45;
  });
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('link', { name: 'Home', exact: true }).first().click();
  await expect(page.getByTestId('feature-tv').getByRole('button').first()).toHaveAccessibleName(
    'Resume Alien: Earth, S1 E2',
  );
  await accessible(page, 'home');
  await page.getByTestId('feature-tv').getByRole('button').first().click();
  await expect
    .poll(() => page.getByTestId('video').evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(40);
});

test('marking episodes moves Play along', async ({ page }) => {
  await page.goto('/tv');
  await page.getByRole('link', { name: /My Wife is a Witch/ }).click();
  await expect(page.getByTestId('play')).toHaveText('Play S1 E1');
  await page.getByRole('button', { name: 'Episode 1 watched', exact: true }).click();
  await expect(page.getByTestId('play')).toHaveText('Play S1 E2');
});

test('filters are in the address, and search finds other names', async ({ page }) => {
  await page.goto('/anime');
  await page.getByLabel('Sort by').selectOption('title');
  await page.getByLabel('Genre').selectOption('Animation');
  await expect(page).toHaveURL(/genre=Animation&sort=title/);
  await accessible(page, 'browse');
  await page.keyboard.press('/');
  await page.keyboard.type('okusama wa');
  await expect(page).toHaveURL(/search\?q=okusama/);
  await expect(page.getByRole('main').getByTestId('card')).toHaveCount(1);
  await expect(page.getByTestId('card')).toContainText('My Wife is a Witch');
});

test('18+ titles are only there when asked for', async ({ page }) => {
  await page.goto('/movies');
  await expect(page.getByRole('button', { name: 'All titles' })).toHaveCount(0);
  await page.getByTestId('card').filter({ hasText: 'Anora' }).click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByText('Mark as 18+').click();
  await page.goto('/movies');
  const anora = page.getByTestId('card').filter({ hasText: 'Anora' });
  await expect(page.getByTestId('card').first()).toBeVisible();
  await expect(anora).toHaveCount(0);
  await page.getByRole('button', { name: 'All titles' }).click();
  await expect(anora).toHaveCount(1);
  await accessible(page, 'movies with all titles');
  await page.reload();
  await expect(page.getByTestId('card').first()).toBeVisible();
  await expect(anora).toHaveCount(0);
  await page.getByRole('button', { name: 'All titles' }).click();
  await anora.click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByText('Not an 18+ title').click();
});

test('fix a title that wasn’t found', async ({ page }) => {
  await page.goto('/check');
  const row = page.getByRole('listitem').filter({ hasText: 'Waiting in the Dark' });
  await row.getByRole('button', { name: 'Look it up' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Title in any language, or a MyAnimeList link').fill('Tampopo');
  await dialog.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(dialog.getByTestId('hit')).toContainText('タンポポ');
  await accessible(page, 'fix match');
  await dialog.getByTestId('hit').click();
  await expect(dialog).toBeHidden();
  await expect(row).toHaveCount(0);
});

test('every section is accessible, light and dark', async ({ page }) => {
  await page.goto('/settings');
  for (const look of ['Dark', 'Light']) {
    await page.goto('/settings');
    await page.getByRole('button', { name: look, exact: true }).click();
    await accessible(page, `settings, ${look}`);
    for (const at of ['/', '/movies', '/tv', '/anime', '/check', '/search?q=a']) {
      await page.goto(at);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await accessible(page, `${at}, ${look}`);
    }
    for (const at of ['/movies', '/tv', '/anime']) {
      await page.goto(at);
      await page.getByTestId('card').first().click();
      await expect(page.getByTestId('play')).toBeVisible();
      await accessible(page, `a title of ${at}, ${look}`);
    }
  }
});

test('a phone signs in with the PIN and watches', async ({ page, browser }) => {
  await page.goto('/settings');
  await page.getByRole('checkbox', { name: /home network/ }).click();
  await expect(page.getByTestId('qr')).toBeVisible();
  const pin = (await page.getByTestId('pin').textContent()) ?? '';
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:8761',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const phone = await context.newPage();
  await phone.goto('/');
  await phone.getByTestId('pin-input').fill('000');
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await expect(phone.getByRole('alert')).toContainText('digits of the PIN');
  await accessible(phone, 'sign in');
  await phone.getByTestId('pin-input').fill(pin);
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await expect(phone.getByTestId('hero')).toBeVisible();
  await accessible(phone, 'phone home');
  // Nothing sticks out to the side.
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await phone.getByTestId('tabs').getByRole('link', { name: 'Movies' }).click();
  await phone.getByRole('link', { name: /Anora/ }).click();
  await phone.getByTestId('play').click();
  await expect(phone.getByTestId('video')).toHaveJSProperty('paused', false);
  await phone.goto('/settings');
  await expect(phone.getByText('Everything else is set on the PC.')).toBeVisible();
  await context.close();
});
