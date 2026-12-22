// The whole question step: what the page's own code (src/lib/api.ts) hands to the page, talking to the real server
// route. Only the AI, sign-in, quota and rate limiter are faked.
//
// `it.fails` marks what the page still does wrong (HANDOFF, OPEN-0132 to OPEN-0142). It turns red once fixed: change it to `it`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { ai } = vi.hoisted(() => ({ ai: vi.fn() }));
vi.mock('../../api/_lib/auth.js', () => ({ authenticateRequest: async () => null }));
vi.mock('../../api/_lib/rateLimiter.js', () => ({ enforceRateLimit: async () => true, getClientIp: () => '203.0.113.7', getRedisClient: () => null }));
vi.mock('../../api/_lib/security.js', async (original) => ({
  ...(await original<object>()), reserveQuota: async () => ({ allowed: true, reservationId: 'r' }), releaseQuota: async () => {}, recordExecutionTrace: async () => {}, checkPromptInjection: () => false,
}));
vi.mock('../../api/_lib/ai.js', async (original) => ({ ...(await original<object>()), executeAiCompletion: ai }));

import route from '../../api/ai/generate-questions';

let server: 'up' | 'down';
let direct: string[]; // AI providers the desktop app called itself

/** Everything the page gets for this text: the returned value, or the error it has to show. */
async function pageGets(ideaText: string, desktop = false): Promise<string> {
  const store = new Map(desktop ? [['bedrock_api_keys', JSON.stringify({ geminiKey: 'fake-key-for-tests' })]] : []);
  const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), key: () => null, length: 0 };
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('sessionStorage', localStorage);
  vi.stubGlobal('navigator', { userAgent: desktop ? 'Electron/43' : 'Chrome/140', onLine: true });
  vi.stubGlobal('window', { localStorage, location: { origin: 'http://localhost', search: '', protocol: 'http:', hash: '' }, dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {}, ...(desktop ? { IS_ELECTRON: true } : {}) });
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    if (!String(url).includes('/api/ai/generate-questions')) {
      direct.push(new URL(String(url), 'http://localhost').hostname);
      throw new Error('blocked in tests');
    }
    if (server === 'down') throw new Error('offline');
    let status = 200;
    let sent: unknown;
    const res: any = { headersSent: false, status: (code: number) => ((status = code), res), json: (value: unknown) => ((sent = value), res) };
    for (const name of ['setHeader', 'on', 'once', 'off']) res[name] = () => res;
    await route({ method: 'POST', headers: {}, query: {}, body: JSON.parse(init.body) } as any, res);
    return new Response(JSON.stringify(sent), { status, headers: { 'content-type': 'application/json' } });
  });
  const { generateQuestions } = await import('../../src/lib/api');
  return JSON.stringify(await generateQuestions({ ideaText, targetType: 'coding-agent' } as any).catch((err: any) => ({ shownError: err?.message, code: err?.code })));
}
const CODING = /framework|ORM\b|database|runtime/i;

beforeEach(() => {
  vi.resetModules();
  server = 'up';
  direct = [];
  ai.mockReset().mockResolvedValue({ text: '{"intent":"not_a_request","clarity":"vague","questions":[]}', model: 'm' });
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => vi.unstubAllGlobals());

describe('website and desktop app: no coding questions for text that is no idea', () => {
  it('a real idea gets the AI\'s questions', async () => {
    const questions = ['Who plays?', 'Online or on one screen?', 'Which time limits?'].map((questionText, i) => ({ id: `q${i + 1}`, questionText, questionType: 'free_text' }));
    ai.mockResolvedValue({ text: JSON.stringify({ intent: 'request', clarity: 'vague', questions }), model: 'm' });
    expect(await pageGets('chess')).toContain('Online or on one screen?');
  });

  it('website: "hii"', async () => expect(await pageGets('hii')).not.toMatch(CODING));
  it('website: small talk the AI refuses', async () => expect(await pageGets('how was your weekend')).not.toMatch(CODING));
  it.fails('website: "hii" while the server cannot be reached', async () => {
    server = 'down';
    expect(await pageGets('hii')).not.toMatch(CODING);
  });
  it('desktop app: "hii" is not sent to an AI provider with the user\'s own key', async () => {
    await pageGets('hii', true);
    expect(direct).toEqual([]);
  });
  it.fails('desktop app: "hii" while the server cannot be reached is not sent to an AI provider either', async () => {
    server = 'down';
    await pageGets('hii', true);
    expect(direct).toEqual([]);
  });
});
