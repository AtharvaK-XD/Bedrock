// In-memory Postgres (PGlite) tests for the counts of the "is this a real request?" check (db/lib/questionReport.mjs).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errorOf, loadPglite, migrateUp, neonLike, readDbFile, rows, runSql, seedUsers } from './helper';
// @ts-ignore plain .mjs without types
import { collectQuestionReport, questionReportLines, windowSql } from '../../db/lib/questionReport.mjs';

const PGlite = await loadPglite();
const ORIGIN = 'Wizard.generateQuestions';

describe.skipIf(!PGlite)('question request report (db/stats.mjs)', () => {
  let db: any;
  let seq = 0;
  const add = (n: number, status: string, { days = 0, origin = ORIGIN, user = 'ua' } = {}) =>
    db.query(
      `INSERT INTO "Trace"(id,user_id,node_origin,model_target,tokens_used,latency_ms,status,created_at)
       SELECT 'qr'||$1::text||'_'||g, $2, $3, 'm', 1, 1, $4, (now() AT TIME ZONE 'UTC') - make_interval(days => $5::int) FROM generate_series(1,$6::int) g`,
      [String(++seq), user, origin, status, days, n]);
  const report = () => collectQuestionReport(neonLike(db));

  beforeAll(async () => {
    db = new PGlite();
    await migrateUp(db, new Set<string>());
    await db.query('CREATE ROLE bedrock_app NOLOGIN');
    await runSql(db, readDbFile('roles.sql'));
    await seedUsers(db);
  });
  beforeEach(() => db.query(`DELETE FROM "Trace"`));
  afterAll(() => db?.close());

  it('the app role can write a not_a_request trace (the insert of recordExecutionTrace), and it is counted', async () => {
    await db.query('SET ROLE bedrock_app');
    try {
      expect(await errorOf(db, `INSERT INTO "Trace" (id, user_id, node_origin, model_target, tokens_used, latency_ms, status, created_at)
        VALUES ('TRC-1', 'ua', $1, 'm', 400, 900, 'not_a_request', NOW())`, [ORIGIN])).toBeNull();
    } finally {
      await db.query('RESET ROLE');
    }
    const r = await report();
    expect(r.windows[0]).toEqual({ days: 7, total: 1, success: 0, error: 0, notARequest: 1, other: 0, forced: 0, refusedShare: 1 });
    expect(r.warnings).toEqual([]); // one trace is not enough to warn
  });

  it('no traces at all, or only traces older than 30 days: zeros, no share, no warning', async () => {
    for (const old of [false, true]) {
      if (old) await add(60, 'not_a_request', { days: 31 });
      const r = await report();
      expect(r.windows.map((w: any) => [w.days, w.total, w.refusedShare])).toEqual([[7, 0, null], [30, 0, null]]);
      expect(r.warnings).toEqual([]);
      expect(questionReportLines(r).join('\n')).not.toMatch(/NaN|null|undefined/);
    }
  });

  it('mixed statuses are counted per window; other routes are left out', async () => {
    await add(6, 'success');
    await add(1, 'error');
    await add(3, 'not_a_request');
    await add(10, 'success', { days: 20 });
    await add(5, 'success', { origin: 'Wizard.synthesize' });
    const { windows } = await report();
    expect(windows[0]).toEqual({ days: 7, total: 10, success: 6, error: 1, notARequest: 3, other: 0, forced: 0, refusedShare: 0.3 });
    expect(windows[1]).toEqual({ days: 30, total: 20, success: 16, error: 1, notARequest: 3, other: 0, forced: 0, refusedShare: 0.15 });
  });

  it('warns only above 20% and only from 50 traces, and names both possible causes', async () => {
    await add(38, 'success');
    await add(11, 'not_a_request'); // 11 of 49: 22%, too few
    expect((await report()).warnings).toEqual([]);
    await add(1, 'success'); // 11 of 50: 22%
    const { warnings } = await report();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/11 of 50 .*22\.0%/);
    expect(warnings[0]).toMatch(/sending junk, or the check refuses real ideas/);
    await add(5, 'success'); // 11 of 55: exactly 20%
    expect((await report()).warnings).toEqual([]);
  });

  it('"Continue anyway" is counted on its own: it changes neither the total nor the share, and the warning names it', async () => {
    await add(40, 'success');
    await add(20, 'not_a_request');
    await add(14, 'success', { origin: `${ORIGIN}.forced` });
    await add(1, 'error', { origin: `${ORIGIN}.forced` });
    await add(2, 'success', { origin: `${ORIGIN}.forced`, days: 20 });
    const r = await report();
    expect(r.windows[0]).toMatchObject({ total: 60, success: 40, error: 0, notARequest: 20, other: 0, forced: 15 });
    expect(r.windows[1]).toMatchObject({ total: 60, forced: 17 });
    expect(r.warnings[0]).toMatch(/20 of 60 .*in 7 days, and "Continue anyway" was pressed 15 time/);
    expect(questionReportLines(r).join('\n')).toMatch(/pressed 15 time/);
  });

  it('the output holds no user id, IP address or text, not even from an unexpected status', async () => {
    await db.query(`INSERT INTO "SecurityLog"(id,user_id,event_type,ip_address,message) VALUES ('s','ua','X','198.51.100.7','my secret idea')`);
    await db.query(`INSERT INTO "User"(id,email,password_hash,name,updated_at) VALUES ('user_secret1','s@x.test','x','s',now()) ON CONFLICT DO NOTHING`);
    await add(60, 'not_a_request', { user: 'user_secret1' });
    await add(1, 'my secret idea', { user: 'user_secret1' });
    const r = await report();
    expect(r.windows[0].other).toBe(1);
    const all = JSON.stringify(r) + questionReportLines(r).join('\n');
    expect(all).toMatch(/other 1/);
    expect(all).not.toMatch(/user_|secret|198\.51|@/);
  });

  it('a database without the Trace table is skipped', async () => {
    const empty = new PGlite();
    const r = await collectQuestionReport(neonLike(empty));
    expect(r).toEqual({ windows: [], warnings: [] });
    expect(questionReportLines(r)).toEqual([]);
    await empty.close();
  });

  it('7 days: read through the created_at index, not the whole table (90,000 rows over 90 days)', async () => {
    await db.query(`ALTER TABLE "Trace" DISABLE TRIGGER "Trace_daily_cap"`); // only to load the test data
    await db.query(`INSERT INTO "Trace"(id,user_id,node_origin,model_target,tokens_used,latency_ms,status,created_at)
      SELECT 'big'||g, 'ua', CASE g % 4 WHEN 0 THEN '${ORIGIN}' ELSE 'Wizard.synthesize' END, 'm', 1, 1, 'success',
        (now() AT TIME ZONE 'UTC') - interval '90 days' + g * interval '86.4 seconds' FROM generate_series(1,90000) g`);
    await db.query(`ALTER TABLE "Trace" ENABLE TRIGGER "Trace_daily_cap"`);
    await db.query('ANALYZE "Trace"');
    const plan = async (days: number) =>
      (await rows(db, `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) ${windowSql(days)}`)).map((r: any) => r['QUERY PLAN']).join('\n');
    const week = await plan(7);
    if (process.env.SHOW_PLANS) console.log(`${week}\n\n${await plan(30)}`);
    expect(week).toMatch(/Trace_created_at_idx/);
    expect(week).not.toMatch(/Seq Scan/);
  });

  // The user's dashboard. Backend decides how to show the status (HANDOFF): change this test if trace_totals() changes.
  it('CURRENT RULE: trace_totals() counts not_a_request as a run that did not succeed', async () => {
    await add(3, 'success');
    await add(1, 'not_a_request');
    const [t] = await rows(db, `SELECT total_inferences, reliability FROM trace_totals('ua')`);
    expect([t.total_inferences, Number(t.reliability)]).toEqual([4, 75]);
  });

  it('quota needs no change: a refusal by the AI keeps its unit, a failed call gives it back', async () => {
    const reserve = async (id: string) => (await rows(db, `SELECT reserve_quota($1,'ub'::text,'ip','assist','ai/generate-questions',2::int) AS ok`, [id]))[0].ok;
    expect(await reserve('kept')).toBe(true); // AI said not_a_request: nothing is released
    expect(await reserve('failed')).toBe(true);
    expect(await reserve('third')).toBe(false);
    await db.query(`DELETE FROM "QuotaEvent" WHERE id = 'failed'`); // releaseQuota()
    expect(await reserve('third')).toBe(true);
    expect(await reserve('fourth')).toBe(false);
  });
});
