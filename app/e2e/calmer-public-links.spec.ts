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
  const customerRoutes = publicRoutes.slice(0, 10);
  const sitemap = await page.request.get('/sitemap.xml');
  expect(sitemap.ok()).toBe(true);
  const index = await sitemap.text();
  const sitemapUrls = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]));
  expect(sitemapUrls.map(url => url.pathname)).toEqual(customerRoutes);
  const socialTitles = new Set<string>();
  const shareImage = await page.request.get('/opengraph-image');
  expect(shareImage.ok()).toBe(true);
  expect(shareImage.headers()['content-type']).toMatch(/^image\/png/);
  const png = await shareImage.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);

  const icon = await page.request.get('/favicon.ico?v=calmer-house-1');
  expect(icon.ok()).toBe(true);
  const ico = await icon.body();
  expect([ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([1, 3]);

  for (const route of publicRoutes) {
    const response = await page.goto(route, { waitUntil: 'domcontentloaded' });
    expect(response?.ok(), route).toBe(true);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1 }), route).toHaveCount(1);
    await expect(main.getByRole('heading', { level: 1 }), route).toBeVisible();
    expect(new URL(page.url()).pathname, route).toBe(route);
    if (route === '/') {
      const mark = page.locator('header img.pf-wordmark-mark');
      await expect(mark).toBeVisible();
      await expect(mark).toHaveAttribute('src', '/favicon.svg?v=calmer-house-1');
      await expect(mark).toHaveAttribute('alt', '');
      await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute('href', '/favicon.svg?v=calmer-house-1');
      await expect.poll(() => mark.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    }
    await expect(page.locator('meta[name="robots"]'), route).toHaveAttribute('content', /noindex/);
    if (customerRoutes.some((path) => path === route)) {
      // A root URL with or without a trailing slash is identical. Require
      // the full, normalized URL to match the corresponding sitemap entry.
      const canonical = page.locator('link[rel="canonical"]');
      await expect(canonical, route).toHaveCount(1);
      expect(new URL((await canonical.getAttribute('href'))!).href, route)
        .toBe(sitemapUrls.find(url => url.pathname === route)?.href);
      const social = page.locator('meta[property="og:title"]');
      await expect(social, route).toHaveCount(1);
      const title = (await social.getAttribute('content'))?.trim();
      expect(title, route).toBeTruthy();
      expect(socialTitles.has(title!), route).toBe(false);
      socialTitles.add(title!);
      await expect(page.locator('meta[property="og:image"]'), route).toHaveAttribute('content', /\/opengraph-image(?:\?|$)/);
    }
    if (route === '/contact') {
      await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Find help');
    }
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
  await expect(main.getByRole('heading', { name: /Find the right next step/ })).toBeVisible();
  await expect(main.getByText(/This page doesn’t send a message/)).toBeVisible();
  await main.getByRole('link', { name: 'Visit status help', exact: true }).click();
  await expect(page).toHaveURL(/\/visit$/);
  await expect(page.getByRole('heading', { name: 'How to check a visit' })).toBeVisible();
  await expect(page.getByText(/A sample quote does not create an appointment or a tracking link/)).toBeVisible();
  await page.getByRole('link', { name: 'See how visits work' }).click();
  const how = page.getByRole('main');
  await expect(how.getByRole('heading', { name: 'Get an update by email' })).toBeVisible();
  await expect(how.getByText('A request is not a confirmed appointment.', { exact: true })).toBeVisible();
  await how.getByRole('link', { name: 'Plan a visit', exact: true }).click();
  await expect(page).toHaveURL(/#request-visit$/);
  await expect(page.getByRole('form', { name: 'Preview visit request' })).toBeVisible();
  await page.getByRole('link', { name: 'Owner sign-in', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?next=\/admin\/operations$/);
});

test('a new customer can move from services to a clear price and the shared quote', async ({ page }) => {
  await page.goto('/services');
  const main = page.getByRole('main');
  await expect(main.getByText(/Mix different kinds of help in one visit/)).toBeVisible();
  await main.getByRole('link', { name: 'See pricing', exact: true }).click();
  await expect(page).toHaveURL(/\/pricing$/);

  await expect(main.getByText('$50', { exact: true })).toBeVisible();
  const workSlider = main.getByRole('slider', { name: /Estimated work/ });
  const driveInput = main.getByRole('spinbutton', { name: 'Example drive time' });
  const workBox = await workSlider.boundingBox();
  const driveBox = await driveInput.boundingBox();
  if (!workBox || !driveBox) throw new Error('Estimator controls were not visible.');
  expect(driveBox.y).toBeGreaterThanOrEqual(workBox.y + workBox.height);
  await main.getByLabel('Example drive time').fill('15');
  await expect(main.getByText('45 min total: 15 min driving + a free 30-min break', { exact: true })).toBeVisible();
  await expect(main.getByText(/After each appointment, we set aside time to drive plus a separate 30-minute break.*You never pay for the break/)).toBeVisible();
  await expect(main.getByText('$15', { exact: true })).toBeVisible();
  await expect(main.getByText('$45', { exact: true })).toBeVisible();
  await main.getByLabel('Example drive time').fill('20');
  await main.getByRole('button', { name: '45 min work', exact: true }).click();
  await expect(main.getByText('Estimated work (45 min)', { exact: true })).toBeVisible();
  await expect(main.getByText('$65', { exact: true })).toBeVisible();
  await expect(main.getByText(/first.hour minimum/i)).toHaveCount(0);
  await expect(main.getByText(/only if we both agree and the schedule allows/)).toBeVisible();

  await main.getByRole('link', { name: 'Plan a visit', exact: true }).first().click();
  await expect(page).toHaveURL(/\/#request-visit$/);
  const form = main.getByRole('form', { name: 'Preview visit request' });
  await expect(page.locator('.calmer-request-panel').getByText('Bookings are not open yet. Opening soon.', { exact: true })).toBeVisible();
  await expect(form).toBeVisible();

  await main.getByRole('link', { name: 'Open the visit planner', exact: true }).click();
  await expect(page).toHaveURL(/\/booking$/);
  await expect(main.getByText(/A request is not a confirmed appointment/)).toBeVisible();
  await expect(form).toBeVisible();
});

test('Visit Ideas gives customers examples without opening the historical portfolio', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Footer navigation' }).getByRole('link', { name: 'Visit Ideas', exact: true }).click();
  await expect(page).toHaveURL(/\/work$/);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: /Visit ideas/ })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Get a home office working' })).toBeVisible();
  await expect(main.getByText(/They are not completed customer projects/)).toBeVisible();
  await expect(main.getByRole('heading', { name: 'NeedThisDone', exact: true })).toBeHidden();
  await expect(main.getByRole('link', { name: 'Estimate visit time and cost' })).toHaveAttribute('href', '/pricing');

  // Old links still land at the now-optional technical portfolio.
  await page.goto('/work#case-studies');
  const archive = main.locator('details#case-studies');
  await archive.getByText('Earlier technical portfolio (optional)', { exact: true }).click();
  await expect(archive.getByRole('heading', { name: 'NeedThisDone', exact: true })).toBeVisible();
  await expect(archive.getByRole('link', { name: 'Open the code', exact: true })).toBeVisible();
});

test('support pages distinguish trust, visit questions and draft policies', async ({ page }) => {
  await page.goto('/about');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: /Meet Abe/ })).toBeVisible();
  await expect(main.getByRole('link', { name: 'See what I can help with' })).toHaveAttribute('href', '/services');
  await main.getByRole('link', { name: 'How I work: the CALMER principles' }).click();
  await expect(main.getByRole('heading', { name: 'What that looks like on a visit' })).toBeVisible();

  await page.goto('/faq');
  const cost = main.locator('details').filter({ hasText: 'What does a visit cost?' });
  await cost.getByText('What does a visit cost?', { exact: true }).click();
  await expect(cost.getByText(/\$1 per minute of travel and \$1 per minute of work.*no minimum/)).toBeVisible();
  await expect(cost.getByRole('link', { name: 'See the labor estimate' })).toHaveAttribute('href', '/pricing');
  const account = main.locator('details').filter({ hasText: 'Do I need an account to check a visit?' });
  await account.getByText('Do I need an account to check a visit?', { exact: true }).click();
  await expect(account.getByText(/Sample quotes don’t create a link/)).toBeVisible();
  await account.getByRole('link', { name: 'Visit status help' }).click();
  await expect(page).toHaveURL(/\/visit$/);
  await main.getByRole('link', { name: 'Return home', exact: true }).click();
  await expect(page).toHaveURL('/');

  for (const [label, route, draftCopy] of [
    ['Privacy', '/privacy', /not a final policy for live bookings/],
    ['Terms', '/terms', /draft visit terms/],
  ] as const) {
    await page.getByRole('contentinfo').getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(route);
    await expect(main.getByText(draftCopy)).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /\bnoindex\b/);
  }
});

test('the public menu stays usable on a short mobile viewport', async ({ page }) => {
  const viewport = { width: 667, height: 300 };
  await page.setViewportSize(viewport);
  await page.goto('/services');
  const trigger = page.getByRole('button', { name: 'Open navigation menu' });
  await expect(trigger).toBeEnabled();
  await trigger.click();
  await expect(page.getByRole('button', { name: 'Close navigation menu' })).toHaveAttribute('aria-expanded', 'true');

  const menu = page.getByRole('navigation', { name: 'Mobile navigation' });
  const bounds = await menu.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(await menu.evaluate((nav) => nav.scrollHeight > nav.clientHeight)).toBe(true);

  await menu.getByRole('link', { name: 'Plan a visit', exact: true }).click();
  await expect(page).toHaveURL(/\/#request-visit$/);
  await expect(menu).toHaveCount(0);
});
