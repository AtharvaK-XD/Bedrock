// In-memory Postgres (PGlite) tests for how long rows are kept: the exact cutoffs of purge_old_logs() (0004) and of the
// separate run-record cleanup (runs_purge in db/PAGING.md), and what neither may ever touch.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPglite, migrateUp, neonLike, readDbFile, rows, seedUsers } from './helper';
// @ts-ignore plain .mjs without types
import { collectStats } from '../../db/lib/stats.mjs';

const PGlite = await loadPglite();
const runsPurge = /```sql\n-- name: runs_purge\n([\s\S]*?)```/.exec(readDbFile('PAGING.md').replace(/\r\n/g, '\n'))![1].trim();
const AGES = [29, 30, 31, 89, 90, 91];

describe.skipIf(!PGlite)('retention cutoffs', () => {
  let db: any;
  const ids = async (table: string) => (await rows(db, `SELECT id FROM "${table}" ORDER BY id`)).map((r: any) => r.id);
  const purge = async () => (await rows(db, 'SELECT * FROM purge_old_logs()'))[0];

  beforeAll(async () => {
    db = new PGlite();
    await migrateUp(db, new Set<string>());
    await seedUsers(db);
    for (const d of AGES) {
      // Trace and SecurityLog have a timestamp without time zone (UTC); run records have one with a time zone
      await db.query(`INSERT INTO "Trace" VALUES ('t${d}','ua','n','m',1,1,'OK',(now() AT TIME ZONE 'UTC') - interval '${d} days')`);
      await db.query(`INSERT INTO "SecurityLog"(id,user_id,event_type,message,created_at) VALUES ('s${d}','ua','X','m',(now() AT TIME ZONE 'UTC') - interval '${d} days')`);
      for (const u of ['ua', 'ub']) await db.query(`INSERT INTO "WorkflowRun"(id,user_id,status,node_count,ai_calls,duration_ms,created_at) VALUES ('${u}${d}','${u}','success',1,0,1,now() - interval '${d} days')`);
    }
    await db.query(`INSERT INTO "Trace" VALUES ('t89_23h59','ua','n','m',1,1,'OK',(now() AT TIME ZONE 'UTC') - interval '90 days' + interval '1 minute')`);
    await db.query(`INSERT INTO "Prompt"(id,user_id,title,snippet,full_content,tags,target_type,created_at,updated_at) VALUES ('p','ua','t','s','c','[]','G',now() - interval '400 days',now() - interval '400 days')`);
    await db.query(`INSERT INTO "BranchingTree"(id,user_id,title,nodes,edges,created_at,updated_at) VALUES ('w','ua','t','[]','[]',now() - interval '400 days',now() - interval '400 days')`);
    await db.query(`INSERT INTO "PaymentRecord"(id,user_id,order_id,amount,status,tier,created_at,updated_at) VALUES ('o','ua','o',1,'captured','pro',now() - interval '400 days',now() - interval '400 days')`);
  });
  afterAll(async () => {
    await db?.close();
  });

  it('usage records and logs: kept for 90 days, removed from exactly 90 days on; a second run removes nothing', async () => {
    const first = await purge();
    expect([Number(first.traces), Number(first.security_logs)]).toEqual([2, 2]);
    expect(await ids('Trace')).toEqual(['t29', 't30', 't31', 't89', 't89_23h59']);
    expect(await ids('SecurityLog')).toEqual(['s29', 's30', 's31', 's89']);
    expect(Object.values(await purge()).map(Number)).toEqual([0, 0, 0, 0]);
  });

  it('that cleanup does not touch run records: the growth report says so until runs_purge has run', async () => {
    expect(await ids('WorkflowRun')).toHaveLength(12);
    const behind = await collectStats(neonLike(db));
    expect(behind.overdue.workflowRuns).toBe(4);
    expect(behind.warnings.join(' ')).toMatch(/cleanup is behind: .*workflowRuns 4/);

    await db.query(runsPurge); // every account, also those that never run a workflow again
    expect(await ids('WorkflowRun')).toEqual(['ua29', 'ua30', 'ua31', 'ua89', 'ub29', 'ub30', 'ub31', 'ub89']);
    expect((await collectStats(neonLike(db))).warnings).toEqual([]);
  });

  it('saved work and payments have no age limit', async () => {
    expect([await ids('Prompt'), await ids('BranchingTree'), await ids('PaymentRecord')]).toEqual([['p'], ['w'], ['o']]);
  });

  it('a backlog larger than one batch is removed over several calls, 5,000 rows at a time', async () => {
    await db.query(`ALTER TABLE "Trace" DISABLE TRIGGER USER`); // the daily cap (0015) is not what is tested here
    await db.query(`INSERT INTO "Trace" SELECT 'b'||g,'ua','n','m',1,1,'OK',now() - interval '200 days' FROM generate_series(1,12000) g`);
    await db.query(`ALTER TABLE "Trace" ENABLE TRIGGER USER`);
    const removed = [];
    for (let i = 0; i < 4; i++) removed.push(Number((await purge()).traces));
    expect(removed).toEqual([5000, 5000, 2000, 0]);
    expect(await ids('Trace')).toHaveLength(5);
  });
});
