import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { AuthenticatedUser } from './auth.js';
import { sendDbFailure } from './dataHttp.js';
import { getDb } from './db.js';
import { FIVE_HOURS_MS, QUOTA_EVENT, QUOTA_LIMITS, isPaidTier, type QuotaBucket } from './security.js';

/**
 * How much of the caller's own allowance is used (GET /api/user/profile?action=usage). Read only: it never reserves,
 * refunds or changes anything, and it counts the same rows as reserveQuota().
 *
 * The only limit Bedrock enforces is the 5-hour one. `week` is information: what was used in the last 7 days, next to
 * the most the 5-hour limit lets through in that time.
 */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const BUCKETS: readonly QuotaBucket[] = ['generation', 'assist'];

const PG_UNDEFINED_TABLE = '42P01';

interface CountRow {
  generation: number | string;
  assist: number | string;
  generation_wait: number | string | null;
  assist_wait: number | string | null;
  generation_day: number | string;
  assist_day: number | string;
}

export async function handleUsage(req: VercelRequest, res: VercelResponse, user: AuthenticatedUser) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const sql = getDb();
    // The wait is computed by the database, so its clock and the server's clock never mix
    const fromQuotaTable = () => sql`
      SELECT
        COUNT(*) FILTER (WHERE bucket = 'generation' AND recent)::int AS generation,
        COUNT(*) FILTER (WHERE bucket = 'assist' AND recent)::int AS assist,
        EXTRACT(EPOCH FROM MIN(created_at) FILTER (WHERE bucket = 'generation' AND recent) + INTERVAL '5 hours' - NOW())::float8 AS generation_wait,
        EXTRACT(EPOCH FROM MIN(created_at) FILTER (WHERE bucket = 'assist' AND recent) + INTERVAL '5 hours' - NOW())::float8 AS assist_wait,
        COUNT(*) FILTER (WHERE bucket = 'generation')::int AS generation_day,
        COUNT(*) FILTER (WHERE bucket = 'assist')::int AS assist_day
      FROM (
        SELECT bucket, created_at, created_at >= NOW() - INTERVAL '5 hours' AS recent
        FROM "QuotaEvent" WHERE user_id = ${user.id} AND bucket IN ('generation', 'assist') AND created_at >= NOW() - INTERVAL '24 hours'
      ) q
    `;
    // Same as reserveQuota(): without migration 0004 the usage rows are in "SecurityLog"
    const fromSecurityLog = () => sql`
      SELECT
        COUNT(*) FILTER (WHERE event_type = ${QUOTA_EVENT.generation} AND recent)::int AS generation,
        COUNT(*) FILTER (WHERE event_type = ${QUOTA_EVENT.assist} AND recent)::int AS assist,
        EXTRACT(EPOCH FROM MIN(created_at) FILTER (WHERE event_type = ${QUOTA_EVENT.generation} AND recent) + INTERVAL '5 hours' - (NOW() AT TIME ZONE 'UTC'))::float8 AS generation_wait,
        EXTRACT(EPOCH FROM MIN(created_at) FILTER (WHERE event_type = ${QUOTA_EVENT.assist} AND recent) + INTERVAL '5 hours' - (NOW() AT TIME ZONE 'UTC'))::float8 AS assist_wait,
        COUNT(*) FILTER (WHERE event_type = ${QUOTA_EVENT.generation})::int AS generation_day,
        COUNT(*) FILTER (WHERE event_type = ${QUOTA_EVENT.assist})::int AS assist_day
      FROM (
        SELECT event_type, created_at, created_at >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '5 hours' AS recent
        FROM "SecurityLog"
        WHERE user_id = ${user.id} AND event_type IN (${QUOTA_EVENT.generation}, ${QUOTA_EVENT.assist})
          AND created_at >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '24 hours'
      ) q
    `;
    // Usage rows are deleted after a day (purge_old_logs), so the six days before that come from the activity log. Only
    // the server writes the status 'success' there. Small gaps are possible: a person can clear their activity, and
    // the workflow generator and explainer write no such row. Nothing is refused because of this number.
    const earlier = sql`
      SELECT
        COUNT(*) FILTER (WHERE node_origin = 'Wizard.synthesize')::int AS generation,
        COUNT(*) FILTER (WHERE node_origin <> 'Wizard.synthesize')::int AS assist
      FROM "Trace"
      WHERE user_id = ${user.id} AND status = 'success'
        AND created_at >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '7 days'
        AND created_at < (NOW() AT TIME ZONE 'UTC') - INTERVAL '24 hours'
    `;
    const [[now], [before]] = (await Promise.all([
      fromQuotaTable().catch((err: { code?: string }) => {
        if (err?.code === PG_UNDEFINED_TABLE) return fromSecurityLog();
        throw err;
      }),
      earlier,
    ])) as unknown as [CountRow[], Array<Record<QuotaBucket, number | string>>];

    const at = Date.now();
    const paid = isPaidTier(user.subscriptionTier);
    const buckets = {} as Record<QuotaBucket, { limit: number; used: number; remaining: number; nextReleaseAt: string | null }>;
    const week = {} as Record<QuotaBucket, { limit: number; used: number }>;
    for (const bucket of BUCKETS) {
      const limit = paid ? QUOTA_LIMITS[bucket].paid : QUOTA_LIMITS[bucket].free;
      // After a plan has ended, more can be used than the smaller plan allows
      const used = Math.min(limit, Number(now?.[bucket]) || 0);
      const wait = now?.[`${bucket}_wait`];
      buckets[bucket] = {
        limit,
        used,
        remaining: limit - used,
        nextReleaseAt: used && wait != null ? new Date(at + Math.max(0, Number(wait)) * 1000).toISOString() : null,
      };
      week[bucket] = {
        limit: Math.floor((limit * WEEK_MS) / FIVE_HOURS_MS),
        used: (Number(now?.[`${bucket}_day`]) || 0) + (Number(before?.[bucket]) || 0),
      };
    }
    return res.status(200).json({
      serverTime: new Date(at).toISOString(),
      windowMs: FIVE_HOURS_MS,
      buckets,
      week: { windowMs: WEEK_MS, buckets: week },
    });
  } catch (err) {
    return sendDbFailure(res, '[Usage] GET error:', 'Failed to read usage', err);
  }
}
