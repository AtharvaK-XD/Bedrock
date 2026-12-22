// Read-only counts for the "what does this person want?" check (used by db/stats.mjs; tests: tests/db/questionReport.local.test.ts).
// "Trace": rows the server writes for signed-in users in api/ai/generate-questions.ts. NOT in these numbers: visitors
// who are not signed in, junk caught before the AI (both only in the server logs), and rows a user deleted with
// "clear traces". "SecurityLog": every refusal as CONTENT_NOT_ALLOWED, from all AI routes, also without an account;
// users cannot delete those. Counts only: no IP address, message or text is read, and account ids are shortened.
import { short } from './stats.mjs';

export const QUESTION_ORIGIN = 'Wizard.generateQuestions';
// "Continue anyway" after the AI refused (force: true). Kept out of the total: it is a second try of a refused request.
export const FORCED_ORIGIN = `${QUESTION_ORIGIN}.forced`;
export const NOT_ALLOWED_EVENT = 'CONTENT_NOT_ALLOWED';
export const REFUSED_WARN = { share: 0.2, minTraces: 50 };
export const NOT_ALLOWED_WARN = { share: 0.05, minTraces: 50 };
export const REPEAT_EVENTS = 10; // in 7 days, by one account

const since = (days) => `created_at >= (now() AT TIME ZONE 'UTC') - interval '${Number(days)} days'`;

// POST /api/traces lets a signed-in user store rows under any node name, but only with status 'OK' or 'ERR'. The server
// never uses those two for this step, so they are left out: made-up rows cannot push the shares up or down.
// Any other unknown status is counted as "other" and never printed.
export const windowSql = (days) => `
  SELECT count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}') AS total,
    count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}' AND status = 'success') AS success,
    count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}' AND status = 'error') AS error,
    count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}' AND status = 'not_a_request') AS not_a_request,
    count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}' AND status = 'off_topic') AS off_topic,
    count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}' AND status = 'not_allowed') AS not_allowed,
    count(*) FILTER (WHERE node_origin = '${FORCED_ORIGIN}') AS forced
  FROM "Trace"
  WHERE ${since(days)} AND node_origin IN ('${QUESTION_ORIGIN}', '${FORCED_ORIGIN}') AND status NOT IN ('OK', 'ERR')`;

export const eventsSql = (days) => `
  SELECT count(*) AS events, count(DISTINCT user_id) AS accounts, count(*) FILTER (WHERE user_id IS NULL) AS no_account
  FROM "SecurityLog" WHERE ${since(days)} AND event_type = '${NOT_ALLOWED_EVENT}'`;

export const repeatSql = `
  SELECT user_id AS id, count(*) AS events FROM "SecurityLog"
  WHERE ${since(7)} AND event_type = '${NOT_ALLOWED_EVENT}' AND user_id IS NOT NULL
  GROUP BY user_id HAVING count(*) >= ${REPEAT_EVENTS} ORDER BY count(*) DESC, user_id LIMIT 10`;

export async function collectQuestionReport(sql) {
  const out = { windows: [], events: [], repeatAccounts: [], warnings: [] };
  const has = async (table) => (await sql.query(`SELECT to_regclass('public."${table}"') IS NOT NULL AS ok`))[0].ok;

  if (await has('Trace')) {
    for (const days of [7, 30]) { // one query each, so the 7-day one only reads 7 days of the created_at index
      const [r] = await sql.query(windowSql(days));
      const [total, success, error, notARequest, offTopic, notAllowed, forced] =
        [r.total, r.success, r.error, r.not_a_request, r.off_topic, r.not_allowed, r.forced].map(Number);
      out.windows.push({ days, total, success, error, notARequest, offTopic, notAllowed,
        other: total - success - error - notARequest - offTopic - notAllowed, forced,
        refusedShare: total ? (notARequest + offTopic) / total : null, notAllowedShare: total ? notAllowed / total : null });
    }
  }
  if (await has('SecurityLog')) {
    for (const days of [7, 30]) {
      const [r] = await sql.query(eventsSql(days));
      out.events.push({ days, events: Number(r.events), accounts: Number(r.accounts), withoutAccount: Number(r.no_account) });
    }
    out.repeatAccounts = (await sql.query(repeatSql)).map((r) => ({ user: short(r.id), events: Number(r.events) }));
  }

  const refused = out.windows.filter((w) => w.total >= REFUSED_WARN.minTraces && w.refusedShare > REFUSED_WARN.share);
  if (refused.length) {
    out.warnings.push(`The AI sent back ${refused.map((w) => `${w.notARequest + w.offTopic} of ${w.total} question requests (${percent(w.refusedShare)}) in ${w.days} days as "not a request" (${w.notARequest}) or "off topic" (${w.offTopic}), and "Continue anyway" was pressed ${w.forced} time(s)`).join('; ')}. `
      + 'Either people send text that is no idea, or the check refuses real ideas: many "Continue anyway" presses point to the second.');
  }
  const blocked = out.windows.filter((w) => w.total >= NOT_ALLOWED_WARN.minTraces && w.notAllowedShare > NOT_ALLOWED_WARN.share);
  if (blocked.length) {
    out.warnings.push(`The AI refused ${blocked.map((w) => `${w.notAllowed} of ${w.total} question requests (${percent(w.notAllowedShare)}) in ${w.days} days`).join('; ')} as "not allowed". `
      + 'Either someone is trying to misuse Bedrock, or the check refuses harmless ideas.');
  }
  return out;
}

const percent = (share) => (share === null ? '-' : `${(share * 100).toFixed(1)}%`);
const last = (days) => `  last ${String(days).padStart(2)} days: `;

export function questionReportLines(report) {
  const lines = [];
  if (report.windows.length) {
    lines.push('Question requests (signed-in users, answered by the AI):',
      ...report.windows.map((w) => `${last(w.days)}${w.total} total, success ${w.success}, error ${w.error}, not_a_request ${w.notARequest}, `
        + `off_topic ${w.offTopic}, not_allowed ${w.notAllowed}${w.other ? `, other ${w.other}` : ''}  -> no idea or off topic: ${percent(w.refusedShare)}, `
        + `not allowed: ${percent(w.notAllowedShare)}, "Continue anyway" pressed ${w.forced} time(s)`));
  }
  if (report.events.length) {
    lines.push('Refused as not allowed (security log, all AI routes):',
      ...report.events.map((e) => `${last(e.days)}${e.events} event(s) from ${e.accounts} account(s), `
        + `${e.withoutAccount} without an account (not signed in, or the account was deleted since)`),
      ...report.repeatAccounts.map((a) => `  account ${a.user}: ${a.events} in 7 days`));
  }
  return lines;
}
