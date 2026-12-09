import { expect, test } from '@playwright/test';

for (const entry of ['/', '/booking']) {
  test(`reviews and edits a fictional quote from ${entry} without sending it`, async ({ page, baseURL }) => {
    expect(new URL(baseURL ?? '').hostname).toMatch(/^(?:127\.0\.0\.1|localhost)$/);
    const submissions: string[] = [];
    await page.route('**/api/visit-requests', async route => {
      submissions.push(route.request().method());
      await route.abort();
    });

    await page.goto(entry);
    if (entry === '/') {
      const main = page.getByRole('main');
      const hero = main.getByRole('region', { name: /A little help\. A calmer life\./ });
      await expect(hero.getByRole('link', { name: 'Check your visit' })).toHaveAttribute('href', '/visit');
      await hero.getByRole('link', { name: 'Check your visit' }).click();
      await expect(page.getByRole('heading', { name: 'How to check a visit' })).toBeVisible();
      await expect(page.getByText(/check your spam folder/)).toBeVisible();
      await expect(page.getByRole('link', { name: 'Common questions' })).toHaveAttribute('href', '/faq');
      await page.getByRole('link', { name: 'Return home', exact: true }).click();
      const tiles = main.locator('#services').getByRole('article');
      await expect(tiles.getByRole('heading')).toHaveText(['Everyday Help', 'Home & Organization', 'Tech Help', 'Fun & Recreation']);
      await expect(tiles.filter({ has: page.getByRole('heading', { name: 'Everyday Help' }) }).getByText('Clean and tidy a room')).toBeVisible();
      await expect(tiles.getByRole('link', { name: 'Explore Fun & Recreation' })).toHaveAttribute('href', '/services#enjoy');
      await expect(tiles.locator('.calmer-service-art[aria-hidden="true"]')).toHaveCount(4);
      const art = await page.request.get('/images/public/calmer-service-tiles.webp');
      expect(art.ok()).toBeTruthy();
      expect(art.headers()['content-type']).toContain('image/webp');
      const steps = page.getByRole('list', { name: 'Visit steps' });
      await expect(steps.getByRole('heading')).toHaveText([
        'Tell us what you need', 'Agree on a time', 'Follow your visit', 'Review and pay',
      ]);
      await expect(main.getByRole('region', { name: 'A visit in four steps' }).getByText('This preview doesn’t send requests or take payments.', { exact: false })).toBeVisible();
      await page.getByRole('main').getByRole('link', { name: 'Plan a visit', exact: true }).first().click();
      await expect(page).toHaveURL(/#request-visit$/);
    }

    const form = page.getByRole('form', { name: 'Preview visit request' });
    const goals = form.getByLabel('Your goals or tasks');
    await expect(form.getByText(/a deadline or a task you want done first/)).toBeVisible();
    await expect(form.getByRole('checkbox', { name: 'Fun & Recreation' })).toBeVisible();
    const reviewButton = form.getByRole('button', { name: 'Review quote request' });
    const heading = page.getByRole('heading', { name: '5. Review your draft' });

    await expect(page.locator('.calmer-request-panel').getByText('Bookings are not open yet. Opening soon.', { exact: true })).toBeVisible();
    await expect(form.getByText('2. How much time would you like to start with?', { exact: true })).toBeVisible();
    await expect(form.getByRole('slider')).toHaveAttribute('aria-valuetext', '30 minutes');
    await expect(form.getByText(/If you want more time and we both agree/)).toBeVisible();
    await reviewButton.click();
    await expect(heading).toBeHidden();
    await expect(goals).toBeFocused();

    await goals.fill('Organize a closet and set up a printer');
    await form.getByLabel('Example drive time').fill('15');
    await form.getByRole('button', { name: '45 min work', exact: true }).click();
    const duration = form.getByRole('slider');
    await duration.press('ArrowRight');
    await expect(duration).toHaveAttribute('aria-valuetext', '46 minutes');
    await form.getByLabel('Service ZIP code').fill('34442');
    await form.getByLabel('Name', { exact: true }).fill('Fictional Customer');
    const email = form.getByLabel('Email', { exact: true });
    await email.fill('calmer@example.invalid');
    await email.press('Enter');

    await expect(heading).toBeFocused();
    await expect(page.getByText('No category selected', { exact: true })).toBeVisible();
    await expect(page.getByText('15 min · $15.00', { exact: true })).toBeVisible();
    await expect(page.getByText('46 min · $46.00', { exact: true })).toBeVisible();
    await expect(page.getByText('$61.00', { exact: true })).toBeVisible();
    await expect(page.getByText(/This request has not been submitted/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save fictional test request' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Edit request' }).click();
    await expect(goals).toBeFocused();
    await expect(goals).toHaveValue('Organize a closet and set up a printer');
    await form.getByRole('button', { name: '20 min work', exact: true }).click();
    await reviewButton.click();
    await expect(page.getByText('$35.00', { exact: true })).toBeVisible();
    await form.getByRole('button', { name: 'Clear draft' }).click();
    await expect(goals).toHaveValue('');
    await expect(heading).toBeHidden();
    expect(submissions).toEqual([]);
  });
}
