import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, it } from 'vitest';

it('keeps a fictional ordinary visit out of direct browser reads without hiding legacy rows', async () => {
  const local = 'http://127.0.0.1:54321';
  expect(process.env.ENV_TARGET).toBe('local');
  expect(process.env.NEXT_PUBLIC_SUPABASE_URL).toBe(local);
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!anonKey || !serviceKey) throw new Error('Local Supabase test keys are required.');
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const db = createClient(local, serviceKey, options);
  const operator = createClient(local, anonKey, options);
  const customer = createClient(local, anonKey, options);
  const anonymous = createClient(local, anonKey, options);
  const ids = { ordinary: randomUUID(), legacy: randomUUID() };
  const address = '123 Fictional Lane';
  const createdUsers: string[] = [];
  const identity = async (client: typeof operator, label: string) => {
    const email = `booking-privacy-${label}-${randomUUID()}@example.invalid`;
    const password = randomUUID() + 'Ab1!';
    const created = await db.auth.admin.createUser({ email, password, email_confirm: true });
    expect(created.error).toBeNull();
    const id = created.data.user!.id;
    createdUsers.push(id);
    expect((await client.auth.signInWithPassword({ email, password })).error).toBeNull();
    return { id, email };
  };

  try {
    const owner = await identity(operator, 'operator');
    const linked = await identity(customer, 'customer');
    expect((await db.from('user_roles').upsert({ user_id: owner.id, role: 'admin' })).error).toBeNull();
    const base = { name: 'Fictional customer', email: linked.email, message: 'Fictional booking privacy test.' };
    expect((await db.from('projects').insert([
      { ...base, id: ids.ordinary, user_id: linked.id, service: 'visit-request',
        intake_context: { kind: 'visit_request', requestMode: 'operational_visit_v1', serviceAddress: address } },
      { ...base, id: ids.legacy, user_id: linked.id, service: 'website', intake_context: {} },
    ])).error).toBeNull();

    const direct = (client: typeof operator) => client.from('projects')
      .select('id,intake_context').in('id', [ids.ordinary, ids.legacy]);
    const server = await direct(db);
    expect(server.error).toBeNull();
    expect(server.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: ids.ordinary, intake_context: expect.objectContaining({ serviceAddress: address }) }),
      expect.objectContaining({ id: ids.legacy }),
    ]));
    const ownerBrowser = await direct(operator);
    expect(ownerBrowser.error).toBeNull();
    expect(ownerBrowser.data?.map(row => row.id)).toEqual([ids.legacy]);
    for (const client of [customer, anonymous]) {
      const read = await direct(client);
      expect(read.data ?? []).toEqual([]);
      if (read.error) expect(read.error.code).toBe('42501');
    }
  } finally {
    await db.from('projects').delete().in('id', [ids.ordinary, ids.legacy]);
    for (const id of createdUsers.reverse()) await db.auth.admin.deleteUser(id);
  }
});
