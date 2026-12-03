import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

test('saves a fictional mobile booking and reads its status from disposable Supabase', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  expect(new URL(baseURL ?? '').hostname).toMatch(/^(?:127\.0\.0\.1|localhost)$/);
  expect(process.env.ENV_TARGET).toBe('local');
  expect(process.env.VISIT_REQUEST_TEST_MODE).toBe('true');
  expect(process.env.NEXT_PUBLIC_SUPABASE_URL).toBe('http://127.0.0.1:54321');
  expect(process.env.TRANSACTIONAL_RESEND_PROVIDER).toBe('disabled');
  expect(process.env.STRIPE_INVOICE_PROVIDER).toBe('disabled');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Missing disposable local database service key.');
  const db = createClient('http://127.0.0.1:54321', key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = `calmer-browser-${randomUUID()}@example.invalid`;
  const goals = 'Organize a fictional closet and set up a printer';

  try {
    await page.goto('/booking');
    const form = page.getByRole('form', { name: 'Preview visit request' });
    await expect(page.getByText('Local database test only.')).toBeVisible();
    await form.getByLabel('Your goals or tasks').fill(goals);
    await form.getByRole('button', { name: '2 hours', exact: true }).click();
    await form.getByLabel('Service ZIP code').fill('34442');
    await form.getByLabel('Name', { exact: true }).fill('Fictional Browser Customer');
    await form.getByLabel('Email', { exact: true }).fill(email);
    await form.getByRole('button', { name: 'Review quote request' }).click();
    await expect(page.getByText('2h 0m · $160.00', { exact: true })).toBeVisible();

    const saved = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/visit-requests' && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Save fictional test request' }).click();
    const response = await saved;
    expect(response.status()).toBe(201);
    const receipt = await response.json();
    expect(receipt).toMatchObject({ status: 'received', estimatedLaborCents: 16000, testMode: true, notificationTest: 'disabled' });
    expect(receipt.reference).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page.getByText('Test request saved.', { exact: true })).toBeVisible();
    await expect(page.getByText('Server estimate: $160.00. Not confirmed.')).toBeVisible();

    const record = await db.from('projects').select('id,email,service,status,intake_context').eq('email', email).single();
    expect(record.error).toBeNull();
    expect(record.data).toMatchObject({
      id: receipt.reference, email, service: 'visit-request', status: 'submitted',
      intake_context: { kind: 'visit_request', estimatedMinutes: 120, estimatedLaborCents: 16000, workflow: { state: 'received' } },
    });

    const statusResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/visit-status' && response.request().method() === 'POST');
    await page.getByRole('link', { name: 'Open private test status link' }).click();
    const tracking = await statusResponse;
    expect(tracking.status()).toBe(200);
    expect(await tracking.json()).toEqual({ status: 'received', testMode: true });
    await expect(page.getByRole('main').getByRole('status')).toHaveText('Request received');
    await expect(page).toHaveURL(/\/visit$/);
    await expect(page.getByText(goals, { exact: true })).toHaveCount(0);
    await expect(page.getByText(email, { exact: true })).toHaveCount(0);
  } finally {
    const cleanup = await db.from('projects').delete().eq('service', 'visit-request').eq('email', email);
    expect(cleanup.error).toBeNull();
  }
});
