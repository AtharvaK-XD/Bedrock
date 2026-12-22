// In-memory Postgres (PGlite) tests for the "do not lose someone's edit" queries in db/PAGING.md (tree_read, tree_save).
// The API does not use them yet; Backend copies them from the document, so the document is what is tested here.
// PGlite has one connection: two saves "at the same time" are queued. On Neon the row lock of the UPDATE does the same.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPglite, migrateUp, readDbFile, rows, runSql, seedUsers } from './helper';

const PGlite = await loadPglite();
const Q: Record<string, string> = {};
for (const m of readDbFile('PAGING.md').replace(/\r\n/g, '\n').matchAll(/```sql\n-- name: (\w+)\n([\s\S]*?)```/g)) Q[m[1]] = m[2].trim();

describe.skipIf(!PGlite)('saving a workflow without losing a newer edit', () => {
  let db: any;
  const save = async (id: string, title: string, base: string | null, user = 'ua') =>
    (await rows(db, Q.tree_save, [id, `server-${id}`, user, title, '[]', '[]', base]))[0];
  const read = async (id: string, user = 'ua') => (await rows(db, Q.tree_read, [id, `server-${id}`, user]))[0];
  const create = (id: string) =>
    db.query(`INSERT INTO "BranchingTree"(id,user_id,title,nodes,edges,updated_at) VALUES ($1,'ua','first','[]','[]',now())`, [`server-${id}`]);

  beforeAll(async () => {
    db = new PGlite();
    await migrateUp(db, new Set<string>());
    await seedUsers(db);
    await db.query('CREATE ROLE bedrock_app');
    await runSql(db, readDbFile('roles.sql'));
    await db.query('SET ROLE bedrock_app'); // the app's limited rights are enough
  });
  afterAll(async () => {
    await db?.close();
  });

  it('two devices start from the same version: the first save wins, the second is told, nothing is overwritten', async () => {
    await create('w1');
    const base = (await read('w1')).version_ts;
    const [a, b] = await Promise.all([save('w1', 'device 1', base), save('w1', 'device 2', base)]);
    expect(a.id).toBe('server-w1');
    expect(b).toBeUndefined();
    const now = await read('w1');
    expect(now.title).toBe('device 1');
    expect(now.version_ts).toBe(a.version_ts); // what the 409 answer carries
    expect((await save('w1', 'device 2 again', now.version_ts)).id).toBe('server-w1');
  });

  it('every save gets a new version text, even many in the same millisecond or when the clock is behind', async () => {
    await create('w2');
    await db.query(`UPDATE "BranchingTree" SET updated_at = now()::timestamp + interval '1 hour' WHERE id = 'server-w2'`);
    let base = (await read('w2')).version_ts;
    const seen = new Set([base]);
    for (let i = 0; i < 50; i++) {
      base = (await save('w2', `t${i}`, base)).version_ts;
      seen.add(base);
    }
    expect(seen.size).toBe(51);
  });

  it('an older app that sends no version still saves (last one wins, as today)', async () => {
    await create('w3');
    expect((await save('w3', 'old app', null)).id).toBe('server-w3');
    expect((await read('w3')).title).toBe('old app');
  });

  it('a save after the workflow was deleted elsewhere changes nothing and does not bring it back', async () => {
    await create('w4');
    const base = (await read('w4')).version_ts;
    await db.query(`DELETE FROM "BranchingTree" WHERE id = 'server-w4'`);
    expect(await save('w4', 'late', base)).toBeUndefined();
    expect(await read('w4')).toBeUndefined();
  });

  it('a restore does not overwrite a save that landed after it read the workflow', async () => {
    await create('w5');
    const seen = await read('w5');
    await save('w5', 'saved meanwhile', seen.version_ts);
    expect(await save('w5', 'restored old version', seen.version_ts)).toBeUndefined();
    expect((await read('w5')).title).toBe('saved meanwhile');
  });

  it('another account can neither read nor change it, with or without the right version text', async () => {
    await create('w6');
    const base = (await read('w6')).version_ts;
    expect(await read('w6', 'ub')).toBeUndefined();
    expect(await save('w6', 'x', base, 'ub')).toBeUndefined();
    expect(await save('w6', 'x', null, 'ub')).toBeUndefined();
    expect((await read('w6')).title).toBe('first');
  });
});
