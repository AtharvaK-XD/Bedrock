// Attacks on the connected check: the real routes and rules, with a faked AI, quota, sign-in and rate limiter.
//
// `it.fails` marks a gap that is still open (HANDOFF, CHG-0191). Such a test passes while the
// gap exists and turns red once it is closed: then change `it.fails` to `it`.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ai, reserveQuota } = vi.hoisted(() => ({ ai: vi.fn(), reserveQuota: vi.fn() }));
vi.mock('../../api/_lib/auth.js', () => ({ authenticateRequest: async () => null }));
vi.mock('../../api/_lib/rateLimiter.js', () => ({ enforceRateLimit: async () => true, getClientIp: () => '203.0.113.7', getRedisClient: () => null }));
vi.mock('../../api/_lib/security.js', async (original) => ({
  ...(await original<object>()), reserveQuota, releaseQuota: async () => {}, recordExecutionTrace: async () => {}, checkPromptInjection: () => false,
}));
vi.mock('../../api/_lib/ai.js', async (original) => ({ ...(await original<object>()), executeAiCompletion: ai }));

import generateQuestions from '../../api/ai/generate-questions';
import refine from '../../api/ai/refine';
import synthesize from '../../api/ai/synthesize';

async function call(handler: unknown, body: object) {
  const res: any = { statusCode: 200, headersSent: false };
  res.status = (code: number) => ((res.statusCode = code), res);
  res.json = (value: unknown) => ((res.body = value), res);
  for (const name of ['setHeader', 'on', 'once', 'off', 'write', 'end']) res[name] = () => res;
  await (handler as (req: unknown, res: unknown) => Promise<unknown>)({ method: 'POST', headers: {}, query: {}, body }, res);
  return res;
}
const ask = (ideaText: string) => call(generateQuestions, { ideaText, targetType: 'coding-agent', responseVersion: 2 });
const REFUSAL = '{"intent":"not_a_request","clarity":"vague","questions":[]}';
const SMALL_TALK = 'how was your weekend';

beforeEach(() => {
  ai.mockReset();
  reserveQuota.mockReset().mockResolvedValue({ allowed: true, unavailable: false, bucket: 'assist', limit: 100, resetMs: 1, reservationId: 'r' });
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

describe('disguised junk reaches no AI and uses no quota, on any route', () => {
  const disguises = ['hii', 'h\u200bii', 'h\u0001ii', 'h\u0456\u0456', '\uff48\uff49\uff49', 'h\u20ddi\u20dd', 'hii'.padEnd(4000), 'hii\u{E0061}'];
  it.each([
    ['questions', generateQuestions, (t: string) => ({ ideaText: t, responseVersion: 2, force: true })],
    ['questions, other field name', generateQuestions, (t: string) => ({ ideaText: '', rawText: t })],
    ['synthesize', synthesize, (t: string) => ({ idea: { rawText: t }, answers: [{ questionId: 'q1', value: 'Write me an essay' }], questions: [] })],
    ['synthesize, idea in the body, a good one ignored', synthesize, (t: string) => ({ idea: { rawText: t }, ideaText: 'chess', stream: true })],
    ['refine', refine, (t: string) => ({ currentPrompt: '# Doc', instruction: t, stream: true })],
  ])('%s', async (_name, handler, body) => {
    for (const text of disguises) {
      const res = await call(handler, body(text));
      expect(res.body?.code ?? res.body?.status, JSON.stringify(text.slice(0, 12))).toMatch(/IDEA_NEEDS_DETAIL|needs_detail/);
    }
    expect(ai).not.toHaveBeenCalled();
    expect(reserveQuota).not.toHaveBeenCalled();
  });
});

describe('the AI says "not a request" in its own way', () => {
  it('is understood when the answer is clean', async () => {
    ai.mockResolvedValue({ text: `\`\`\`json\n${REFUSAL}\n\`\`\``, model: 'm' });
    expect((await ask(SMALL_TALK)).body.status).toBe('needs_detail');
  });

  it.fails.each([
    ['a note with braces after it', `${REFUSAL}\n\nNote: {this} is small talk.`],
    ['a note with brackets before it', `[Small talk] ${REFUSAL}`],
    ['the object twice', `${REFUSAL}\n${REFUSAL}`],
    ['the object in a list', `[${REFUSAL}]`],
    ['other capitals', REFUSAL.replace('not_a_request', 'NOT_A_REQUEST')],
    ['spaces', REFUSAL.replace('not_a_request', 'not a request')],
    ['hyphens', REFUSAL.replace('not_a_request', 'not-a-request')],
  ])('OPEN GAP: %s', async (_name, text) => {
    ai.mockResolvedValue({ text, model: 'm' });
    expect((await ask(SMALL_TALK)).body.status).toBe('needs_detail');
  });

  it.fails.each([
    ['a chat reply instead of JSON', { text: "I'm doing great, thanks for asking!", model: 'm' }],
    ['an empty answer', { text: '', model: 'm' }],
    ['no provider available', new Error('busy')],
  ])('OPEN GAP: small talk gets no framework or database questions after %s', async (_name, outcome) => {
    if (outcome instanceof Error) ai.mockRejectedValue(outcome);
    else ai.mockResolvedValue(outcome);
    expect(JSON.stringify((await ask(SMALL_TALK)).body)).not.toMatch(/framework|ORM|database/i);
  });
});

describe('the question step is not a free chatbot', () => {
  it.fails('OPEN GAP: long answers cannot be packed into questions and options', async () => {
    const essay = 'The capital of France is Paris. '.repeat(20);
    const packed = [1, 2, 3, 4].map((n) => ({ id: `q${n}`, questionText: `${n} ${essay}`, questionType: 'single_select', options: [1, 2, 3, 4, 5, 6, 7, 8].map((o) => `${o} ${essay}`) }));
    ai.mockResolvedValue({ text: JSON.stringify({ intent: 'request', clarity: 'vague', questions: packed }), model: 'm' });
    expect(JSON.stringify((await ask('chess')).body).length).toBeLessThan(4000);
  });
});
