import { beforeEach, describe, expect, it, vi } from 'vitest';

// Check and repair of finished documents through the real route, with faked AI answers. How often a real model writes a
// usable section is NOT tested here.
const h = vi.hoisted(() => ({ ai: vi.fn(), reserveQuota: vi.fn(), releaseQuota: vi.fn(), trace: vi.fn(), user: null as unknown }));
vi.mock('../../_lib/auth.js', () => ({ authenticateRequest: async () => h.user }));
vi.mock('../../_lib/rateLimiter.js', () => ({ enforceRateLimit: async () => true, getClientIp: () => '203.0.113.7', getRedisClient: () => null }));
vi.mock('../../_lib/db.js', () => ({ getDb: () => async () => [], logSecurityEvent: async () => undefined }));
vi.mock('../../_lib/security.js', async (original) => ({
  ...(await original<object>()), reserveQuota: h.reserveQuota, releaseQuota: h.releaseQuota, recordExecutionTrace: async (t: unknown) => h.trace(t), checkPromptInjection: () => false,
}));
vi.mock('../../_lib/ai.js', async (original) => ({ ...(await original<object>()), executeAiCompletion: h.ai }));

import synthesize from '../synthesize.js';
import { findSection } from '../../_lib/documentSections.js';
import { getUseCaseProfile } from '../../_lib/useCaseProfiles.js';
import { ALL_TYPES, goodDocument } from '../../_lib/__tests__/goodDocument.js';

const IDEA = 'secret zebra salon app';
type Reply = string | Error | { text: string; truncated?: boolean };

/** Runs the route; `body` is the JSON answer. */
async function run(targetType: string, more: object = {}) {
  const closers: Array<() => void> = [];
  const r: any = { statusCode: 200, body: undefined, headersSent: false, written: '', writableEnded: false };
  r.status = (code: number) => ((r.statusCode = code), r);
  r.json = (value: unknown) => ((r.body = value), (r.headersSent = true), r);
  r.writeHead = (code: number) => ((r.statusCode = code), (r.headersSent = true), r);
  r.write = (text: string) => ((r.written += text), true);
  r.end = () => ((r.writableEnded = true), r);
  r.setHeader = () => r;
  r.on = (event: string, fn: () => void) => (event === 'close' && closers.push(fn), r);
  r.leave = () => closers.forEach((fn) => fn());
  await (synthesize as any)({ method: 'POST', body: { idea: { rawText: IDEA, targetType }, ...more }, query: {}, headers: {} }, r);
  return r;
}

const replies = (...list: Reply[]) => {
  for (const reply of list) {
    h.ai.mockImplementationOnce(async (_p: string, _s: string, _u: unknown, onToken?: (t: string) => void) => {
      if (reply instanceof Error) throw reply;
      const { text, truncated } = typeof reply === 'string' ? { text: reply, truncated: undefined } : reply;
      for (let i = 0; onToken && i < text.length; i += 7) onToken(text.slice(i, i + 7));
      return { text, model: `model-${h.ai.mock.calls.length}`, truncated, usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 } };
    });
  }
};

let logs: string[] = [];
beforeEach(() => {
  h.user = { id: 'user_A', email: 'a@x.test', name: 'A', role: 'r', plan: 'Free', subscriptionTier: 'free', isGuest: false };
  h.ai.mockReset().mockRejectedValue(new Error('one AI call too many'));
  h.trace.mockReset();
  h.releaseQuota.mockReset();
  h.reserveQuota.mockReset().mockResolvedValue({ allowed: true, unavailable: false, bucket: 'generation', limit: 5, resetMs: 1, reservationId: 'r' });
  logs = [];
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
});

/** An answer whose name stands nowhere in the good documents */
const ANSWERED = { questions: [{ id: 'pay', questionText: 'How do people pay?' }], answers: [{ questionId: 'pay', value: 'Razorpay' }] };
const cleanOf = (type: string) => goodDocument(type).replace(/razorpay/gi, 'salon');
/** The section the first call was asked to repair */
const askedSection = () => /SECTION TO WRITE:\n(.*)/.exec(h.ai.mock.calls[1][0])![1].trim();

describe.each(ALL_TYPES)('%s', (type) => {
  it('a good document is not repaired', async () => {
    const doc = `${cleanOf(type)}\n\nPayment: Razorpay.`;
    replies(doc);
    const r = await run(type, ANSWERED);
    expect(h.ai).toHaveBeenCalledTimes(1);
    expect(r.body.promptText).toBe(doc);
  });

  it('a missing answer is written in one call, and every other section stays identical', async () => {
    const doc = cleanOf(type);
    h.ai.mockImplementationOnce(async () => ({ text: doc, model: 'model-1', usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 } }));
    h.ai.mockImplementationOnce(async () => {
      const s = findSection(doc, askedSection())!;
      return { text: `${doc.slice(s.start, s.end).trim()}\n- Payment runs through Razorpay.`, model: 'model-2', usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 } };
    });
    const r = await run(type, ANSWERED);
    expect(h.ai).toHaveBeenCalledTimes(2);
    expect(h.ai.mock.calls[1][0]).toContain('Razorpay');
    expect(r.body.promptText.replace(/\n- Payment runs through Razorpay\./, '')).toBe(doc);
    expect(r.body.promptText).toContain('Razorpay');
    // One quota unit, both calls in one trace
    expect(h.reserveQuota).toHaveBeenCalledTimes(1);
    expect(h.trace).toHaveBeenCalledTimes(1);
    expect(h.trace.mock.calls[0][0].tokensUsed).toBe(20);
  });
});

describe('the first document stays', () => {
  const doc = cleanOf('coding_agent');
  it.each<[string, Reply]>([
    ['it says the same in other words', 'BEDROCK_SECTION_OK'],
    ['the repair fails', new Error('zebra provider text')],
    ['the repair is refused', 'BEDROCK_NOT_ALLOWED'],
    ['the repair is blocked', Object.assign(new Error('x'), { code: 'AI_CONTENT_BLOCKED' })],
    ['the answer is still missing', '## 1. System Topology & Execution Stack\nA new text without the answer, long enough to count as a section of the document.'],
    ['the repair is cut off', { text: '## 1. x\nRazorpay', truncated: true }],
  ])('%s', async (_name, second) => {
    replies(doc, second);
    const r = await run('coding_agent', ANSWERED);
    expect(r.statusCode).toBe(200);
    expect(r.body.promptText).toBe(doc);
    expect(h.ai).toHaveBeenCalledTimes(2);
    expect(h.releaseQuota).not.toHaveBeenCalled();
    expect(logs.join('\n')).not.toMatch(/zebra|Razorpay/i);
  });
});

it('odd options are left out and never an error', async () => {
  for (const options of [undefined, null, 'x', 7, [null, {}, 3, '', 'y'.repeat(500), 'Prisma ORM'], { a: 1 }]) {
    h.ai.mockReset();
    replies(goodDocument('writing'));
    expect((await run('writing', { questions: [{ id: 'q', questionText: 'Which?', options }], answers: [{ questionId: 'q', value: 'my own words' }] })).statusCode).toBe(200);
  }
});

it('an option that was not chosen and is recommended is corrected', async () => {
  const doc = goodDocument('coding_agent').replace(/drizzle|prisma/gi, 'salon').replace(/^## 1\..*$/m, (l) => `${l}\n- Data: PostgreSQL with Prisma.`);
  const questions = [{ id: 'orm', questionText: 'Which ORM?', options: ['Drizzle ORM', 'Prisma ORM'] }];
  h.ai.mockImplementationOnce(async () => ({ text: doc, model: 'm1' }));
  h.ai.mockImplementationOnce(async () => {
    const s = findSection(doc, askedSection())!;
    return { text: doc.slice(s.start, s.end).replace('Prisma', 'Drizzle'), model: 'm2' };
  });
  const r = await run('coding_agent', { questions, answers: [{ questionId: 'orm', value: 'Drizzle ORM' }] });
  expect(r.body.promptText).toBe(doc.replace('Prisma', 'Drizzle'));
  expect(getUseCaseProfile('coding_agent').id).toBe('coding-agent');
});
