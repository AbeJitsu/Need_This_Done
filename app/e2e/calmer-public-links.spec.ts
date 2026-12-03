import { expect, test } from '@playwright/test';

const publicRoutes = [
  '/', '/services', '/pricing', '/how-it-works', '/about', '/philosophy',
  '/work', '/faq', '/contact', '/booking', '/privacy', '/terms', '/visit',
] as const;

test('public CALMER pages and their internal links resolve without dead fragments', async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  const origin = new URL(baseURL ?? '').origin;
  expect(new URL(origin).hostname).toMatch(/^(?:127\.0\.0\.1|localhost)$/);
  const destinations = new Map<string, string>();

  for (const route of publicRoutes) {
    const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
    expect(response?.ok(), route).toBe(true);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1 }), route).toHaveCount(1);
    await expect(main.getByRole('heading', { level: 1 }), route).toBeVisible();
    expect(new URL(page.url()).pathname, route).toBe(route);
    const fitsScreen = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    expect(fitsScreen, route + ' should not overflow the screen').toBe(true);

    for (const href of await page.locator('a[href]').evaluateAll(links => links.map(link => link.getAttribute('href') ?? ''))) {
      expect(href, route + ' should not have placeholder links').not.toMatch(/^(?:\s*|#)$/);
      const url = new URL(href, page.url());
      expect(['http:', 'https:', 'mailto:', 'tel:'], route + ' / ' + href).toContain(url.protocol);
      if (url.origin === origin) destinations.set(url.pathname + url.search + url.hash, route);
    }
  }

  const fragments = new Map<string, { path: string; id: string; source: string }>();
  const checked = new Set<string>(publicRoutes);
  for (const [target, source] of destinations) {
    const url = new URL(target, origin);
    const path = url.pathname + url.search;
    if (!checked.has(path)) {
      const response = await page.request.get(path);
      expect(response.ok(), `${source} -> ${path}`).toBe(true);
      expect(new URL(response.url()).origin, `${source} -> ${path} must stay on site`).toBe(origin);
      checked.add(path);
    }
    if (url.hash) fragments.set(target, { path, id: decodeURIComponent(url.hash.slice(1)), source });
  }
  for (const { path, id, source } of fragments.values()) {
    await page.goto(path, { waitUntil: 'domcontentloaded' });
    expect(await page.evaluate(id => Boolean(document.getElementById(id)), id), `${source} -> ${path}#${id}`).toBe(true);
  }
});

test('public next steps keep customer quote, status help, and owner sign-in separate', async ({ page }) => {
  await page.goto('/contact');
  const main = page.getByRole('main');
  await expect(main.getByText(/No inquiry will be transmitted/)).toBeVisible();
  await main.getByRole('link', { name: 'Visit status help', exact: true }).click();
  await expect(page).toHaveURL(/\/visit$/);
  await expect(page.getByRole('heading', { name: 'How to check a visit' })).toBeVisible();
  await expect(page.getByText(/A sample quote does not create an appointment or a tracking link/)).toBeVisible();
  await page.getByRole('link', { name: 'See how visits work' }).click();
  const how = page.getByRole('main');
  await expect(how.getByRole('heading', { name: 'Get an update by email' })).toBeVisible();
  await how.getByRole('link', { name: 'Request a Visit', exact: true }).click();
  await expect(page).toHaveURL(/#request-visit$/);
  await expect(page.getByRole('form', { name: 'Preview visit request' })).toBeVisible();
  await page.getByRole('link', { name: 'Owner sign-in', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?next=\/admin\/operations$/);
});
