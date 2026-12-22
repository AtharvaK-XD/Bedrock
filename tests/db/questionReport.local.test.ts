// In-memory Postgres (PGlite) tests for the counts of the "is this a real request?" check (db/lib/questionReport.mjs).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errorOf, loadPglite, migrateUp, neonLike, readDbFile, rows, runSql, seedUsers } from './helper';
// @ts-ignore plain .mjs without types
import { collectQuestionReport, eventsSql, questionReportLines, repeatSql, windowSql } from '../../db/lib/questionReport.mjs';

const PGlite = await loadPglite();
const ORIGIN = 'Wizard.generateQuestions';
const NONE = { success: 0, error: 0, notARequest: 0, offTopic: 0, notAllowed: 0, other: 0, forced: 0, refusedShare: 0, notAllowedShare: 0 };

describe.skipIf(!PGlite)('question request report (db/stats.mjs)', () => {
  let db: any;
  let seq = 0;
  const add = (n: number, status: string, { days = 0, origin = ORIGIN, user = 'ua' } = {}) =>
    db.query(
      `INSERT INTO "Trace"(id,user_id,node_origin,model_target,tokens_used,latency_ms,status,created_at)
       SELECT 'qr'||$1::text||'_'||g, $2, $3, 'm', 1, 1, $4, (now() AT TIME ZONE 'UTC') - make_interval(days => $5::int) FROM generate_series(1,$6::int) g`,
      [String(++seq), user, origin, status, days, n]);
  const addEvents = (n: number, { days = 0, user = null as string | null, ip = null as string | null, type = 'CONTENT_NOT_ALLOWED' } = {}) =>
    db.query(
      `INSERT INTO "SecurityLog"(id,user_id,event_type,severity,ip_address,endpoint,message,created_at)
       SELECT 'qe'||$1::text||'_'||g, $2, $3, 'WARN', $4, 'ai/generate-questions', 'Request refused', (now() AT TIME ZONE 'UTC') - make_interval(days => $5::int) FROM generate_series(1,$6::int) g`,
      [String(++seq), user, type, ip, days, n]);
  const newUser = (id: string) =>
    db.query(`INSERT INTO "User"(id,email,password_hash,name,updated_at) VALUES ($1,$1||'@x.test','x','n',now()) ON CONFLICT DO NOTHING`, [id]);
  const report = () => collectQuestionReport(neonLike(db));

  beforeAll(async () => {
    db = new PGlite();
    await migrateUp(db, new Set<string>());
    await db.query('CREATE ROLE bedrock_app NOLOGIN');
    await runSql(db, readDbFile('roles.sql'));
    await seedUsers(db);
  });
  beforeEach(async () => {
    await db.query(`DELETE FROM "Trace"`);
    await db.query(`DELETE FROM "SecurityLog"`);
  });
  afterAll(() => db?.close());

  it.each([
    ['not_a_request', { notARequest: 1, refusedShare: 1 }],
    ['off_topic', { offTopic: 1, refusedShare: 1 }],
    ['not_allowed', { notAllowed: 1, notAllowedShare: 1 }],
  ])('the app role can write a %s trace (the insert of recordExecutionTrace), and it is counted', async (status, counted) => {
    await db.query('SET ROLE bedrock_app');
    try {
      expect(await errorOf(db, `INSERT INTO "Trace" (id, user_id, node_origin, model_target, tokens_used, latency_ms, status, created_at)
        VALUES ('TRC-1', 'ua', $1, 'm', 400, 900, $2, NOW())`, [ORIGIN, status])).toBeNull();
    } finally {
      await db.query('RESET ROLE');
    }
    const r = await report();
    expect(r.windows[0]).toEqual({ ...NONE, days: 7, total: 1, ...counted });
    expect(r.warnings).toEqual([]); // one trace is not enough to warn
  });

  it('no traces at all, or only traces older than 30 days: zeros, no share, no warning', async () => {
    for (const old of [false, true]) {
      if (old) {
        await add(60, 'not_a_request', { days: 31 });
        await add(60, 'not_allowed', { days: 31 });
        await addEvents(60, { days: 31, user: 'ua' });
      }
      const r = await report();
      expect(r.windows.map((w: any) => [w.days, w.total, w.refusedShare])).toEqual([[7, 0, null], [30, 0, null]]);
      expect(r.events).toEqual([{ days: 7, events: 0, accounts: 0, withoutAccount: 0 }, { days: 30, events: 0, accounts: 0, withoutAccount: 0 }]);
      expect(r.repeatAccounts).toEqual([]);
      expect(r.warnings).toEqual([]);
      expect(questionReportLines(r).join('\n')).not.toMatch(/NaN|null|undefined/);
    }
  });

  it('mixed statuses are counted per window; other routes are left out', async () => {
    await add(6, 'success');
    await add(1, 'error');
    await add(2, 'not_a_request');
    await add(1, 'off_topic');
    await add(2, 'not_allowed');
    await add(1, 'something new');
    await add(10, 'success', { days: 20 });
    await add(4, 'off_topic', { days: 20 });
    await add(3, 'not_allowed', { days: 20 });
    await add(5, 'success', { origin: 'Wizard.synthesize' });
    const { windows } = await report();
    expect(windows[0]).toEqual({ days: 7, total: 13, success: 6, error: 1, notARequest: 2, offTopic: 1, notAllowed: 2, other: 1, forced: 0, refusedShare: 3 / 13, notAllowedShare: 2 / 13 });
    expect(windows[1]).toEqual({ days: 30, total: 30, success: 16, error: 1, notARequest: 2, offTopic: 5, notAllowed: 5, other: 1, forced: 0, refusedShare: 7 / 30, notAllowedShare: 5 / 30 });
  });

  it('warns only above 20% and only from 50 traces, and names both possible causes', async () => {
    await add(38, 'success');
    await add(6, 'not_a_request');
    await add(5, 'off_topic'); // together 11 of 49: 22%, too few
    expect((await report()).warnings).toEqual([]);
    await add(1, 'success'); // 11 of 50: 22%
    const { warnings } = await report();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/11 of 50 .*22\.0%.*"not a request" \(6\) or "off topic" \(5\)/);
    expect(warnings[0]).toMatch(/text that is no idea, or the check refuses real ideas/);
    await add(5, 'success'); // 11 of 55: exactly 20%
    expect((await report()).warnings).toEqual([]);
  });

  it('"not allowed" warns only above 5% and only from 50 traces, names both causes, and is no part of the other warning', async () => {
    await add(46, 'success');
    await add(3, 'not_allowed'); // 3 of 49: 6.1%, too few
    expect((await report()).warnings).toEqual([]);
    await add(1, 'success'); // 3 of 50: 6%
    const { warnings } = await report();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/3 of 50 .*6\.0%.*"not allowed"/);
    expect(warnings[0]).toMatch(/misuse Bedrock, or the check refuses harmless ideas/);
    await add(10, 'success'); // 3 of 60: exactly 5%
    expect((await report()).warnings).toEqual([]);
    await add(40, 'not_allowed'); // 43 of 100
    expect((await report()).warnings).toHaveLength(1);
  });

  it('rows a user can write through POST /api/traces (status OK or ERR) change nothing', async () => {
    await add(40, 'success');
    await add(15, 'off_topic');
    const before = await report();
    expect(before.warnings).toHaveLength(1);
    for (const origin of [ORIGIN, `${ORIGIN}.forced`]) {
      await add(300, 'OK', { origin });
      await add(300, 'ERR', { origin });
    }
    expect(await report()).toEqual(before);
  });

  it('security log: events, accounts and events without an account, per window; other events are left out', async () => {
    await addEvents(2, { user: 'ua' });
    await addEvents(1, { user: 'ub' });
    await addEvents(3, { ip: '198.51.100.7' });
    await addEvents(4, { user: 'ua', days: 20 });
    await addEvents(5, { user: 'ua', type: 'SUSPICIOUS_PROMPT_INJECTION' });
    const r = await report();
    expect(r.events).toEqual([{ days: 7, events: 6, accounts: 2, withoutAccount: 3 }, { days: 30, events: 10, accounts: 2, withoutAccount: 3 }]);
    expect(questionReportLines(r).join('\n')).toMatch(/6 event\(s\) from 2 account\(s\), 3 without an account/);
  });

  it('an account with 10 events in 7 days is shown with its shortened id, one with 9 is not', async () => {
    await newUser('user_2abcdefghTENx');
    await newUser('user_2abcdefghNINE');
    await addEvents(10, { user: 'user_2abcdefghTENx' });
    await addEvents(9, { user: 'user_2abcdefghNINE' });
    await addEvents(5, { user: 'user_2abcdefghNINE', days: 8 });
    await addEvents(30, { ip: '198.51.100.7' }); // no account: never listed
    const r = await report();
    expect(r.repeatAccounts).toEqual([{ user: 'user_...TENx', events: 10 }]);
    const text = questionReportLines(r).join('\n');
    expect(text).toMatch(/account user_\.\.\.TENx: 10 in 7 days/);
    expect(text + JSON.stringify(r)).not.toMatch(/2abcdefgh|NINE|198\.51|x\.test|Request refused/);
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
    expect(r.warnings[0]).toMatch(/20 of 60 .*in 7 days .*"Continue anyway" was pressed 15 time/);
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
    expect(r).toEqual({ windows: [], events: [], repeatAccounts: [], warnings: [] });
    expect(questionReportLines(r)).toEqual([]);
    await empty.query(`CREATE TABLE "SecurityLog"(id text, user_id text, event_type text, created_at timestamp)`); // only one of the two
    expect(await collectQuestionReport(neonLike(empty))).toMatchObject({ windows: [], events: [{ events: 0 }, { events: 0 }] });
    await empty.close();
  });

  it('security log, 7 days: read through the created_at index, not the whole table (90,000 rows over 90 days)', async () => {
    await db.query(`INSERT INTO "SecurityLog"(id,user_id,event_type,message,created_at)
      SELECT 'big'||g, CASE WHEN g % 3 = 0 THEN 'ua' END, CASE g % 20 WHEN 0 THEN 'CONTENT_NOT_ALLOWED' ELSE 'SUSPICIOUS_PROMPT_INJECTION' END, 'm',
        (now() AT TIME ZONE 'UTC') - interval '90 days' + g * interval '86.4 seconds' FROM generate_series(1,90000) g`);
    await db.query('ANALYZE "SecurityLog"');
    const plan = async (q: string) =>
      (await rows(db, `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF) ${q}`)).map((r: any) => r['QUERY PLAN']).join('\n');
    const week = [await plan(eventsSql(7)), await plan(repeatSql)];
    if (process.env.SHOW_PLANS) console.log([...week, await plan(eventsSql(30)), String((await rows(db, `SELECT pg_relation_size('"SecurityLog"')/8192 p`))[0].p)].join('\n\n'));
    for (const p of week) {
      expect(p).toMatch(/SecurityLog_created_at_idx/);
      expect(p).not.toMatch(/Seq Scan/);
    }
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
  it.each(['not_a_request', 'off_topic', 'not_allowed'])('CURRENT RULE: trace_totals() counts %s as a run that did not succeed', async (status) => {
    await add(3, 'success');
    await add(1, status);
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
