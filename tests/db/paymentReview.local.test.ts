// In-memory Postgres (PGlite) tests for: "is the database ready to take payments" (billing_ready / branching_ready in
// db/PAGING.md) and the list of payments to look at after a bad deploy (payments_to_check in db/RUNBOOK.md section 9).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf, loadPglite, migrateUp, readDbFile, rows, runSql } from './helper';

const PGlite = await loadPglite();
const Q: Record<string, string> = {};
for (const doc of ['PAGING.md', 'RUNBOOK.md']) {
  for (const m of readDbFile(doc).replace(/\r\n/g, '\n').matchAll(/```sql\n-- name: (\w+)\n([\s\S]*?)```/g)) Q[m[1]] = m[2].trim();
}

describe.skipIf(!PGlite)('ready to take payments?', () => {
  let db: any;
  const asApp = async <T>(fn: () => Promise<T>): Promise<T> => {
    await db.query('SET ROLE bedrock_app');
    try { return await fn(); } finally { await db.query('RESET ROLE'); }
  };
  const ready = async (name: string) => (await asApp(() => rows(db, Q[name])))[0].ready;

  beforeAll(async () => {
    db = new PGlite();
    await db.query('CREATE ROLE bedrock_app');
  });
  afterAll(async () => {
    await db?.close();
  });

  it('before 0020 the check fails with "missing column"; with 0020 but without the rights it is false; then true', async () => {
    const applied = new Set<string>();
    await migrateUp(db, applied, '0019');
    await db.query('GRANT USAGE ON SCHEMA public TO bedrock_app');
    expect(await asApp(() => errorOf(db, Q.billing_ready))).toMatch(/plan_expires_at.*does not exist/);
    await migrateUp(db, applied, '0020');
    expect(await ready('billing_ready')).toBe(false);
    await runSql(db, readDbFile('roles.sql'));
    expect(await ready('billing_ready')).toBe(true);
    // 0021 is not there yet: only Branching is "not ready"
    expect(await ready('branching_ready')).toBe(false);
    await migrateUp(db, applied);
    expect(await ready('branching_ready')).toBe(false); // tables exist, rights do not
    await runSql(db, readDbFile('roles.sql'));
    expect(await ready('branching_ready')).toBe(true);
  });

  it('catches what a read-only check misses: the end date can be read but not changed', async () => {
    await db.query('REVOKE UPDATE (plan_expires_at) ON "User" FROM bedrock_app');
    expect(await asApp(() => errorOf(db, 'SELECT plan_expires_at FROM "User" LIMIT 0'))).toBeNull();
    expect(await ready('billing_ready')).toBe(false);
    await runSql(db, readDbFile('roles.sql'));
  });

  it('payments_to_check lists the suspicious payments with a reason, and not the healthy ones', async () => {
    const pay = async (id: string, plan: string, endsInDays: number | null, orders: Array<[string, number, string?]>) => {
      await db.query(`INSERT INTO "User"(id,email,password_hash,name,subscription_tier,plan,plan_expires_at,updated_at)
        VALUES ($1,$1||'@x.test','x','n',$2,'P',now() + make_interval(days => $3::int),now())`, [id, plan, endsInDays]);
      for (const [i, [tier, daysAgo, status]] of orders.entries()) {
        await db.query(`INSERT INTO "PaymentRecord"(id,user_id,order_id,payment_id,amount,currency,status,tier,updated_at)
          VALUES ($1,$2,$1,'pay_'||$1,1,'INR',$3,$4,(now() AT TIME ZONE 'UTC') - make_interval(days => $5::int))`,
          [`${id}_${i}`, id, status ?? 'captured', tier, daysAgo]);
      }
    };
    await pay('healthy', 'pro', 25, [['pro', 5]]);
    await pay('ranout', 'pro', -10, [['pro', 40]]); // had the full 30 days
    await pay('unpaid', 'free', null, [['pro', 1, 'created']]);
    await pay('upgraded', 'ultimate', 45, [['pro', 10], ['ultimate', 5]]); // Pro first, then Ultimate: fine
    await pay('old', 'pro', null, [['pro', 90]]); // outside the 60 days
    await pay('renewed', 'pro', -3, [['pro', 1]]); // charged, still expired
    await pay('noend', 'pro', null, [['pro', 2]]);
    await pay('running', 'ultimate', 50, [['ultimate', 10], ['pro', 1]]);
    await pay('erased', 'pro', -3, [['pro', 1]]);
    await db.query(`SELECT * FROM delete_user_data('erased')`);
    const list = await rows(db, Q.payments_to_check);
    expect(Object.fromEntries(list.map((r: any) => [r.order_id, r.reason]))).toEqual({
      renewed_0: 'ENDS_TOO_EARLY', noend_0: 'NO_END_DATE', running_1: 'PRO_PAID_ON_ULTIMATE',
    });
    expect(JSON.stringify(list)).not.toMatch(/x\.test/); // no personal data in the list
  });
});
