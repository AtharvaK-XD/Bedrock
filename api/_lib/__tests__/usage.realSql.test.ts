import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPglite, migrateUp } from '../../../tests/db/helper.js';

// The usage read on a real Postgres engine (PGlite) with the real migrations: it must agree with reserveQuota().
const h = vi.hoisted(() => ({ db: null as any }));
vi.mock('@neondatabase/serverless', () => ({
  neon: () => async (strings: TemplateStringsArray, ...values: unknown[]) =>
    (await h.db.query(strings.reduce((t, s, i) => t + (i ? `$${i}` : '') + s, ''), values)).rows,
}));

import { reserveQuota, releaseQuota } from '../security.js';
import { handleUsage } from '../usage.js';

const PGlite = await loadPglite();
const person = (subscriptionTier: string, id = 'u1') => ({ id, email: 'u@example.com', name: 'U', role: 'r', plan: '', subscriptionTier, isGuest: false }) as any;

async function read(user: any, method = 'GET') {
  const out: any = { headers: {} };
  const res: any = { setHeader: (k: string, v: string) => { out.headers[k] = v; }, status: (s: number) => { out.status = s; return res; }, json: (b: unknown) => { out.body = b; return res; } };
  await handleUsage({ method, query: {}, headers: {} } as any, res, user);
  return out;
}
const spend = (user: any, bucket: 'generation' | 'assist') => reserveQuota({ bucket, endpoint: 'test', user, ip: '203.0.113.1' });
const past = (table: 'QuotaEvent' | 'Trace', hours: number, value: string, status = 'success', id = 'u1') =>
  table === 'QuotaEvent'
    ? h.db.query(`INSERT INTO "QuotaEvent" (id, user_id, bucket, created_at) VALUES (gen_random_uuid()::text, $1, $2, NOW() - ($3 || ' hours')::interval)`, [id, value, String(hours)])
    : h.db.query(`INSERT INTO "Trace" (id, user_id, node_origin, model_target, tokens_used, latency_ms, status, created_at) VALUES (gen_random_uuid()::text, $1, $2, 'm', 1, 1, $4, (NOW() AT TIME ZONE 'UTC') - ($3 || ' hours')::interval)`, [id, value, String(hours), status]);

describe.skipIf(!PGlite)('usage read', () => {
  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://pglite-in-memory');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.db = new PGlite();
    await migrateUp(h.db, new Set());
    for (const id of ['u1', 'u2']) await h.db.query(`INSERT INTO "User" (id, email, password_hash, name, updated_at) VALUES ($1, $1 || '@example.com', 'x', 'U', now())`, [id]);
  });
  beforeEach(async () => {
    await h.db.exec('DELETE FROM "QuotaEvent"; DELETE FROM "Trace";');
  });
  afterAll(async () => {
    await h.db?.close();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('starts empty, with the limits of the plan', async () => {
    const free = await read(person('free'));
    expect(free.status).toBe(200);
    expect(free.headers['Cache-Control']).toContain('no-store');
    expect(free.body).toMatchObject({
      windowMs: 18_000_000,
      buckets: { generation: { limit: 10, used: 0, remaining: 10, nextReleaseAt: null }, assist: { limit: 100, used: 0, remaining: 100, nextReleaseAt: null } },
      week: { windowMs: 604_800_000, buckets: { generation: { limit: 336, used: 0 }, assist: { limit: 3360, used: 0 } } },
    });
    for (const tier of ['pro', 'ultimate']) expect((await read(person(tier))).body.buckets).toMatchObject({ generation: { limit: 500 }, assist: { limit: 1000 } });
  });

  it('agrees with the limit that is enforced, down to the refusal and a refund', async () => {
    const me = person('free');
    const spent = [];
    for (let i = 0; i < 10; i++) spent.push(await spend(me, 'generation'));
    await spend(me, 'assist');
    expect((await spend(me, 'generation')).allowed).toBe(false);
    const full = (await read(me)).body;
    expect(full.buckets).toMatchObject({ generation: { used: 10, remaining: 0 }, assist: { used: 1, remaining: 99 } });
    const wait = Date.parse(full.buckets.generation.nextReleaseAt) - Date.now();
    expect(wait).toBeGreaterThan(4.9 * 3_600_000);
    expect(wait).toBeLessThanOrEqual(5 * 3_600_000 + 1000);
    await releaseQuota(spent[0]);
    expect((await read(me)).body.buckets.generation.remaining).toBe(1);
    expect((await read(person('free', 'u2'))).body.buckets.generation.used).toBe(0);
  });

  it('counts the week without counting a request twice', async () => {
    await past('QuotaEvent', 1, 'generation'); // in both windows
    await past('Trace', 1, 'Wizard.synthesize'); // the same request in the activity log
    await past('QuotaEvent', 10, 'generation'); // this week only
    await past('QuotaEvent', 30, 'generation'); // not cleaned up yet: its activity row counts instead
    await past('Trace', 30, 'Wizard.synthesize');
    await past('Trace', 100, 'Wizard.synthesize');
    await past('Trace', 100, 'Wizard.synthesize', 'error');
    await past('Trace', 100, 'Tester.test');
    await past('Trace', 200, 'Wizard.synthesize'); // older than a week
    await past('Trace', 100, 'Wizard.synthesize', 'success', 'u2');
    const { buckets, week } = (await read(person('free'))).body;
    expect(buckets.generation.used).toBe(1);
    expect(week.buckets).toMatchObject({ generation: { used: 4 }, assist: { used: 1 } });
  });

  it('never shows a negative rest after a paid plan ended', async () => {
    for (let i = 0; i < 12; i++) await past('QuotaEvent', 1, 'generation');
    expect((await read(person('free'))).body.buckets.generation).toMatchObject({ used: 10, remaining: 0 });
  });

  it('only reads', async () => {
    expect((await read(person('free'), 'POST')).status).toBe(405);
  });

  it('counts "SecurityLog" when migration 0004 is missing, and reports a broken database', async () => {
    await h.db.exec('ALTER TABLE "QuotaEvent" RENAME TO "Hidden"');
    await h.db.query(`INSERT INTO "SecurityLog" (id, user_id, event_type, severity, message, created_at) VALUES ('s1', 'u1', 'AI_QUOTA_GENERATION', 'INFO', 'x', (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 hour')`);
    const { buckets, week } = (await read(person('free'))).body;
    expect(buckets.generation).toMatchObject({ used: 1, remaining: 9 });
    expect(week.buckets.generation.used).toBe(1);
    await h.db.exec('ALTER TABLE "Trace" RENAME TO "HiddenTrace"');
    const broken = await read(person('free'));
    expect(broken.status).toBeGreaterThanOrEqual(500);
    expect(JSON.stringify(broken.body)).not.toMatch(/Trace|relation/);
  });
});
