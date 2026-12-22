// Read-only counts for the "is this a real request?" check (used by db/stats.mjs; tests: tests/db/questionReport.local.test.ts).
// Source: "Trace" rows the server writes for signed-in users in api/ai/generate-questions.ts. NOT in these numbers:
// visitors who are not signed in, junk caught before the AI (both only in the server logs), and rows a user deleted
// with "clear traces". Counts only: no user ids, IP addresses or text are read.

export const QUESTION_ORIGIN = 'Wizard.generateQuestions';
// "Continue anyway" after the AI refused (force: true). Kept out of the total: it is a second try of a refused request.
export const FORCED_ORIGIN = `${QUESTION_ORIGIN}.forced`;
export const REFUSED_WARN = { share: 0.2, minTraces: 50 };

// A status outside the known three is counted as "other" and never printed: POST /api/traces accepts any node name.
export const windowSql = (days) => `
  SELECT count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}') AS total,
    count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}' AND status = 'success') AS success,
    count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}' AND status = 'error') AS error,
    count(*) FILTER (WHERE node_origin = '${QUESTION_ORIGIN}' AND status = 'not_a_request') AS not_a_request,
    count(*) FILTER (WHERE node_origin = '${FORCED_ORIGIN}') AS forced
  FROM "Trace"
  WHERE created_at >= (now() AT TIME ZONE 'UTC') - interval '${Number(days)} days' AND node_origin IN ('${QUESTION_ORIGIN}', '${FORCED_ORIGIN}')`;

export async function collectQuestionReport(sql) {
  const out = { windows: [], warnings: [] };
  if (!(await sql.query(`SELECT to_regclass('public."Trace"') IS NOT NULL AS ok`))[0].ok) return out;

  for (const days of [7, 30]) { // one query each, so the 7-day one only reads 7 days of the created_at index
    const [r] = await sql.query(windowSql(days));
    const [total, success, error, refused, forced] = [r.total, r.success, r.error, r.not_a_request, r.forced].map(Number);
    out.windows.push({ days, total, success, error, notARequest: refused, other: total - success - error - refused,
      forced, refusedShare: total ? refused / total : null });
  }

  const high = out.windows.filter((w) => w.total >= REFUSED_WARN.minTraces && w.refusedShare > REFUSED_WARN.share);
  if (high.length) {
    out.warnings.push(`The AI answered "not a request" for ${high.map((w) => `${w.notARequest} of ${w.total} question requests (${percent(w)}) in ${w.days} days, and "Continue anyway" was pressed ${w.forced} time(s)`).join(' and ')}. `
      + 'Either someone is sending junk, or the check refuses real ideas: many "Continue anyway" presses point to the second.');
  }
  return out;
}

const percent = (w) => (w.refusedShare === null ? '-' : `${(w.refusedShare * 100).toFixed(1)}%`);

export function questionReportLines(report) {
  if (!report.windows.length) return [];
  return ['Question requests (signed-in users, answered by the AI):',
    ...report.windows.map((w) => `  last ${String(w.days).padStart(2)} days: ${w.total} total, success ${w.success}, error ${w.error}, `
      + `not_a_request ${w.notARequest}${w.other ? `, other ${w.other}` : ''}  -> not a request: ${percent(w)}, "Continue anyway" pressed ${w.forced} time(s)`)];
}
