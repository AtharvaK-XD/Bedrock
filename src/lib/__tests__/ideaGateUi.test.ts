import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generateQuestions,
  synthesizePrompt,
  refinePrompt,
  resolveSuggestedTarget,
} from '../api';

const jsonRes = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

function stubEnvironment(options: { desktop?: boolean; withKey?: boolean } = {}) {
  const store = new Map<string, string>();
  if (options.withKey) {
    store.set('bedrock_api_keys', JSON.stringify({ geminiKey: 'desktop-test-placeholder' }));
  }
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', {
    localStorage: storage,
    ...(options.desktop ? { IS_ELECTRON: true, isDesktopApp: true } : {}),
    location: { origin: 'https://bedrockxai.com' },
  });
  vi.stubGlobal('navigator', {
    userAgent: options.desktop ? 'Mozilla/5.0 Electron/43' : 'Mozilla/5.0 Chrome/140',
  });
}

describe('generateQuestions (v2 contract & idea gate)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    stubEnvironment({ desktop: false });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends responseVersion: 2 and includes force: true only when overriding', async () => {
    const fetchSpy = vi.fn().mockImplementation(async () =>
      jsonRes(200, {
        status: 'questions',
        clarity: 'vague',
        questions: [{ id: 'q1', questionText: 'Who uses this app?', questionType: 'free_text' }],
      })
    );
    globalThis.fetch = fetchSpy as any;

    await generateQuestions({ ideaText: 'a booking site', targetType: 'coding_agent' });
    const firstBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(firstBody.responseVersion).toBe(2);
    expect(firstBody).not.toHaveProperty('force');

    await generateQuestions({ ideaText: 'good morning', targetType: 'coding_agent' }, { force: true });
    const secondBody = JSON.parse(fetchSpy.mock.calls[1][1].body);
    expect(secondBody.responseVersion).toBe(2);
    expect(secondBody.force).toBe(true);
    expect(typeof secondBody.force).toBe('boolean');
  });

  it('returns needs_detail as-is with canOverride true or false and no built-in fallback questions', async () => {
    const nonOverridable = {
      status: 'needs_detail',
      reason: 'greeting',
      message: 'Tell Bedrock what you want to make, and it will ask the right questions.',
      examples: ['A booking site for my salon', 'A to-do app for my team', 'A photo renamer'],
      canOverride: false,
    };
    const overridable = {
      status: 'needs_detail',
      reason: 'not_a_request',
      message: 'Tell Bedrock what you want to make, and it will ask the right questions.',
      examples: ['A booking site for my salon'],
      canOverride: true,
    };

    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(jsonRes(200, nonOverridable))
      .mockResolvedValueOnce(jsonRes(200, overridable));
    globalThis.fetch = fetchSpy as any;

    const first = await generateQuestions({ ideaText: 'hii', targetType: 'coding_agent' });
    expect(first).toEqual(nonOverridable);

    const second = await generateQuestions({ ideaText: 'my cat slept on the keyboard', targetType: 'coding_agent' });
    expect(second).toEqual(overridable);
  });

  it('makes no provider call on desktop with own keys when server returns needs_detail or 422 IDEA_NEEDS_DETAIL', async () => {
    stubEnvironment({ desktop: true, withKey: true });

    const refusal = {
      status: 'needs_detail',
      reason: 'greeting',
      message: 'Tell Bedrock what you want to make, and it will ask the right questions.',
      examples: ['A booking site for my salon'],
      canOverride: false,
    };
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(jsonRes(200, refusal))
      .mockResolvedValueOnce(
        jsonRes(422, { error: 'Tell Bedrock what you want to make.', code: 'IDEA_NEEDS_DETAIL' })
      );
    globalThis.fetch = fetchSpy as any;

    const res1 = await generateQuestions({ ideaText: 'hii', targetType: 'coding_agent' });
    expect(res1).toEqual(refusal);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await expect(generateQuestions({ ideaText: 'hii', targetType: 'coding_agent' })).rejects.toMatchObject({
      code: 'IDEA_NEEDS_DETAIL',
      statusCode: 422,
      message: 'Tell Bedrock what you want to make.',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[0][0])).toBe('/api/ai/generate-questions');
    expect(String(fetchSpy.mock.calls[1][0])).toBe('/api/ai/generate-questions');
  });

  it('keeps clear idea with an empty question list empty instead of falling back to built-in questions', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      jsonRes(200, {
        status: 'questions',
        clarity: 'clear',
        questions: [],
        suggestedProfile: 'image-prompt',
      })
    );
    globalThis.fetch = fetchSpy as any;

    const res = await generateQuestions({ ideaText: 'Portrait of an astronaut on Mars, 85mm f/1.4', targetType: 'coding_agent' });
    expect(res).toEqual({
      status: 'questions',
      clarity: 'clear',
      questions: [],
      suggestedProfile: 'image-prompt',
    });
  });

  it('supports both v2 vague questions and legacy plain arrays as vague', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes(200, {
          status: 'questions',
          clarity: 'vague',
          questions: [
            { id: 'q1', question: 'What tech stack do you prefer?', type: 'radio', choices: ['React', 'Vue'] },
          ],
        })
      )
      .mockResolvedValueOnce(
        jsonRes(200, [
          { id: 'q1', questionText: 'Who is the target audience?', questionType: 'free_text' },
        ])
      );
    globalThis.fetch = fetchSpy as any;

    const v2 = await generateQuestions({ ideaText: 'a calendar app', targetType: 'coding_agent' });
    expect(v2).toEqual({
      status: 'questions',
      clarity: 'vague',
      questions: [
        {
          id: 'q1',
          questionText: 'What tech stack do you prefer?',
          questionType: 'single_select',
          options: ['React', 'Vue'],
        },
      ],
    });

    const legacy = await generateQuestions({ ideaText: 'a calendar app', targetType: 'coding_agent' });
    expect(legacy).toEqual({
      status: 'questions',
      clarity: 'vague',
      questions: [
        {
          id: 'q1',
          questionText: 'Who is the target audience?',
          questionType: 'free_text',
          options: undefined,
        },
      ],
    });
  });

  it('keeps 429 and 503 error behavior unchanged for generateQuestions', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes(429, { message: 'Usage limit reached for now.', code: 'FREE_TIER_QUOTA_EXCEEDED' })
      )
      .mockResolvedValueOnce(
        jsonRes(503, { code: 'AI_ALL_PROVIDERS_FAILED', retryAfterSeconds: 20 })
      );
    globalThis.fetch = fetchSpy as any;

    await expect(
      generateQuestions({ ideaText: 'a calendar app', targetType: 'coding_agent' })
    ).rejects.toMatchObject({
      code: 'FREE_TIER_QUOTA_EXCEEDED',
      statusCode: 429,
      message: 'Usage limit reached for now.',
    });

    await expect(
      generateQuestions({ ideaText: 'a calendar app', targetType: 'coding_agent' })
    ).rejects.toMatchObject({
      code: 'AI_BUSY',
      statusCode: 503,
      retryAfterSeconds: 20,
    });
  });
});

describe('synthesizePrompt & refinePrompt 422 / 429 / 503 handling', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('throws 422 IDEA_NEEDS_DETAIL message on website and on desktop with no provider fallback', async () => {
    const msg = 'Tell Bedrock what you want to make, and it will ask the right questions.';

    stubEnvironment({ desktop: false });
    const webFetch = vi.fn().mockResolvedValue(jsonRes(422, { error: msg, code: 'IDEA_NEEDS_DETAIL' }));
    globalThis.fetch = webFetch as any;

    await expect(
      synthesizePrompt({ ideaText: 'hii', targetType: 'coding_agent' }, [], [])
    ).rejects.toMatchObject({
      code: 'IDEA_NEEDS_DETAIL',
      statusCode: 422,
      message: msg,
    });
    expect(webFetch).toHaveBeenCalledTimes(1);

    stubEnvironment({ desktop: true, withKey: true });
    const desktopFetch = vi.fn().mockResolvedValue(jsonRes(422, { error: msg, code: 'IDEA_NEEDS_DETAIL' }));
    globalThis.fetch = desktopFetch as any;

    await expect(
      synthesizePrompt({ ideaText: 'hii', targetType: 'coding_agent' }, [], [])
    ).rejects.toMatchObject({
      code: 'IDEA_NEEDS_DETAIL',
      statusCode: 422,
      message: msg,
    });
    expect(desktopFetch).toHaveBeenCalledTimes(1);
    expect(String(desktopFetch.mock.calls[0][0])).toBe('/api/ai/synthesize');
  });

  it('throws 422 IDEA_NEEDS_DETAIL message from refinePrompt on the website', async () => {
    stubEnvironment({ desktop: false });
    const msg = 'Tell Bedrock what to change in the prompt, for example "make it shorter".';
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(jsonRes(422, { error: msg, code: 'IDEA_NEEDS_DETAIL' })) as any;

    await expect(
      refinePrompt('# Existing Prompt', 'hii')
    ).rejects.toMatchObject({
      code: 'IDEA_NEEDS_DETAIL',
      statusCode: 422,
      message: msg,
    });
  });

  it('preserves 429 and 503 behavior on synthesizePrompt and refinePrompt', async () => {
    stubEnvironment({ desktop: false });
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(jsonRes(429, { error: 'Quota exceeded.', code: 'PLAN_QUOTA_EXCEEDED' }))
      .mockResolvedValueOnce(jsonRes(503, { code: 'RATE_LIMITER_UNAVAILABLE', retryAfterSeconds: 30 }))
      .mockResolvedValueOnce(jsonRes(429, { error: 'Quota exceeded.', code: 'FREE_TIER_QUOTA_EXCEEDED' }))
      .mockResolvedValueOnce(jsonRes(503, { code: 'AI_ALL_PROVIDERS_FAILED', retryAfterSeconds: 15 }));
    globalThis.fetch = fetchSpy as any;

    await expect(synthesizePrompt({ ideaText: 'app', targetType: 'coding_agent' }, [], [])).rejects.toMatchObject({
      code: 'PLAN_QUOTA_EXCEEDED',
      statusCode: 429,
    });
    await expect(synthesizePrompt({ ideaText: 'app', targetType: 'coding_agent' }, [], [])).rejects.toMatchObject({
      code: 'RATE_LIMITER_UNAVAILABLE',
      statusCode: 503,
      retryAfterSeconds: 30,
    });
    await expect(refinePrompt('# Prompt', 'make it shorter')).rejects.toMatchObject({
      code: 'FREE_TIER_QUOTA_EXCEEDED',
      statusCode: 429,
    });
    await expect(refinePrompt('# Prompt', 'make it shorter')).rejects.toMatchObject({
      code: 'AI_BUSY',
      statusCode: 503,
      retryAfterSeconds: 15,
    });
  });
});

describe('resolveSuggestedTarget profile mapping', () => {
  it('maps every backend suggestedProfile to the matching UI target type and omits writing', () => {
    expect(resolveSuggestedTarget('coding-agent')).toEqual({
      targetType: 'coding_agent',
      label: 'Coding Agent',
    });
    expect(resolveSuggestedTarget('image-prompt')).toEqual({
      targetType: 'image_generation',
      label: 'Image Generation',
    });
    expect(resolveSuggestedTarget('video-generation')).toEqual({
      targetType: 'video_generation',
      label: 'Video Generation',
    });
    expect(resolveSuggestedTarget('freelance-brief')).toEqual({
      targetType: 'freelancer_brief',
      label: 'Freelancer',
    });
    expect(resolveSuggestedTarget('pitch')).toEqual({
      targetType: 'hackathon_pitch',
      label: 'Hackathon',
    });
    expect(resolveSuggestedTarget('no-code')).toEqual({
      targetType: 'no_code',
      label: 'No-Code',
    });
    // Picker does not offer a Writing option today, so never suggest switching to it.
    expect(resolveSuggestedTarget('writing')).toBeNull();
    expect(resolveSuggestedTarget('unknown-profile')).toBeNull();
    expect(resolveSuggestedTarget(undefined)).toBeNull();
  });
});

describe('Part 2 & 3: built-in neutral fallback, desktop own-key parity & validation', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('website offline: "hii" returns needs_detail with no questions, and "how was your weekend" returns NEUTRAL_QUESTIONS', async () => {
    stubEnvironment({ desktop: false });
    const fetchSpy = vi.fn().mockRejectedValue(new Error('offline'));
    globalThis.fetch = fetchSpy as any;

    const hiiRes = await generateQuestions({ ideaText: 'hii', targetType: 'coding_agent' });
    expect(hiiRes).toMatchObject({ status: 'needs_detail', reason: 'greeting', canOverride: false });

    const chatRes = await generateQuestions({ ideaText: 'how was your weekend', targetType: 'coding_agent' });
    expect(chatRes.status).toBe('questions');
    if (chatRes.status === 'questions') {
      expect(chatRes.questions.map((q) => q.id)).toEqual(['what', 'who', 'must_have']);
      expect(JSON.stringify(chatRes.questions)).not.toMatch(/framework|ORM|database|runtime/i);
    }
  });

  it('fallbackQuestionsFor uses hasWord and NEUTRAL_QUESTIONS on specialised profiles only', async () => {
    const { fallbackQuestionsFor, getUseCaseProfile, NEUTRAL_QUESTIONS } = await import('../useCaseProfiles');
    const codingProfile = getUseCaseProfile('coding_agent');
    const pitchProfile = getUseCaseProfile('hackathon_pitch');
    const imageProfile = getUseCaseProfile('image_generation');

    expect(fallbackQuestionsFor('how was your weekend', codingProfile)).toEqual(NEUTRAL_QUESTIONS);
    expect(fallbackQuestionsFor('something nice', pitchProfile)).toEqual(NEUTRAL_QUESTIONS);
    expect(fallbackQuestionsFor('build a react typescript dashboard', codingProfile)).toEqual(
      codingProfile.fallbackQuestions
    );
    expect(fallbackQuestionsFor('how was your weekend', imageProfile)).toEqual(imageProfile.fallbackQuestions);
  });

  it('desktop with own keys when server is down: stops "hii" even with force: true, and makes 0 provider calls', async () => {
    stubEnvironment({ desktop: true, withKey: true });
    const providerCalls: string[] = [];
    globalThis.fetch = vi.fn(async (url: string) => {
      if (String(url).includes('/api/ai/')) throw new Error('offline');
      providerCalls.push(String(url));
      return jsonRes(200, {});
    }) as any;

    const res1 = await generateQuestions({ ideaText: 'hii', targetType: 'coding_agent' });
    expect(res1).toMatchObject({ status: 'needs_detail', reason: 'greeting', canOverride: false });
    expect(providerCalls).toEqual([]);

    const resForced = await generateQuestions({ ideaText: 'hii', targetType: 'coding_agent' }, { force: true });
    expect(resForced).toMatchObject({ status: 'needs_detail', reason: 'greeting', canOverride: false });
    expect(providerCalls).toEqual([]);

    await expect(
      synthesizePrompt({ ideaText: 'hii', targetType: 'coding_agent' }, [], [])
    ).rejects.toMatchObject({ code: 'IDEA_NEEDS_DETAIL', statusCode: 422 });
    expect(providerCalls).toEqual([]);

    await expect(refinePrompt('# Prompt', 'hii')).rejects.toMatchObject({
      code: 'IDEA_NEEDS_DETAIL',
      statusCode: 422,
    });
    expect(providerCalls).toEqual([]);
  });

  it('desktop own-key path: "not_a_request" sets canOverride: true, "Continue anyway" adds FORCED_REQUEST_RULE, and clear returns []', async () => {
    stubEnvironment({ desktop: true, withKey: true });
    const bodies: any[] = [];
    let callIdx = 0;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/api/ai/')) throw new Error('offline');
      bodies.push(JSON.parse(String(init?.body || '{}')));
      callIdx++;
      const payload =
        callIdx === 1
          ? { intent: 'not_a_request', clarity: 'vague', questions: [] }
          : callIdx === 2
            ? {
                intent: 'request',
                clarity: 'vague',
                questions: [
                  { id: 'q1', questionText: 'What should this project accomplish?', questionType: 'free_text' },
                  { id: 'q2', questionText: 'Who is going to use it?', questionType: 'free_text' },
                ],
              }
            : { intent: 'request', clarity: 'clear', questions: [] };
      return jsonRes(200, {
        candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
      });
    }) as any;

    const refused = await generateQuestions({ ideaText: 'why is the sky blue', targetType: 'coding_agent' });
    expect(refused).toMatchObject({ status: 'needs_detail', reason: 'not_a_request', canOverride: true });

    const forced = await generateQuestions(
      { ideaText: 'why is the sky blue', targetType: 'coding_agent' },
      { force: true }
    );
    expect(forced.status).toBe('questions');
    if (forced.status === 'questions') {
      expect(forced.questions).toHaveLength(2);
    }
    const systemText1 = String(bodies[0]?.systemInstruction?.parts?.[0]?.text || '');
    const userText1 = String(bodies[0]?.contents?.[0]?.parts?.[0]?.text || '');
    const systemText2 = String(bodies[1]?.systemInstruction?.parts?.[0]?.text || '');
    expect(userText1).not.toContain('Generate exactly 3 to 4');
    expect(systemText1).not.toContain('the user confirmed that this is an idea');
    expect(systemText2).toContain('the user confirmed that this is an idea');

    const cleared = await generateQuestions({
      ideaText: 'Build a small CLI in Rust that converts CSV to JSON',
      targetType: 'coding_agent',
    });
    expect(cleared).toEqual({
      status: 'questions',
      clarity: 'clear',
      questions: [],
    });
  });

  it('validateQuestionsOutput & normalizeQuestions enforce clarity mins/maxes and 250/5/100 caps', async () => {
    const { validateQuestionsOutput, buildRepairMessage } = await import('../validation');
    const { normalizeQuestions } = await import('../useCaseProfiles');
    const aiPromptsMod = await import('../aiPrompts');

    expect((aiPromptsMod as Record<string, unknown>).buildQuestionsSystemPrompt).toBeUndefined();
    expect(aiPromptsMod.FINAL_INTEGRITY_CHECK).toContain('FINAL INTEGRITY CHECK');

    const repair = buildRepairMessage({
      previousOutput: 'bad',
      validation: { isValid: false, issues: [{ type: 'schema', message: 'bad' }], forbiddenTermsFound: [], missingSections: [] },
      targetType: 'coding_agent',
      userIdea: 'chess',
      mode: 'questions',
    });
    expect(repair.repairUserPrompt).not.toContain('3 to 4');
    expect(repair.repairSystemPrompt).not.toContain('3 to 4');

    const clearValid = validateQuestionsOutput(
      JSON.stringify({ intent: 'request', clarity: 'clear', questions: [] }),
      'coding_agent',
      'chess'
    );
    expect(clearValid.isValid).toBe(true);
    expect(clearValid.data).toEqual([]);

    const partialValid = validateQuestionsOutput(
      JSON.stringify({
        intent: 'request',
        clarity: 'partial',
        questions: [{ id: 'q1', questionText: 'Which platforms must it run on?', questionType: 'free_text' }],
      }),
      'coding_agent',
      'chess'
    );
    expect(partialValid.isValid).toBe(true);
    expect(partialValid.data).toHaveLength(1);

    const capped = normalizeQuestions([
      {
        id: 'q1',
        questionText: 'A'.repeat(300),
        questionType: 'single_select',
        options: ['1', '2', '3', '4', '5', '6', '7'].map((n) => `${n}-${'B'.repeat(120)}`),
      },
    ]);
    expect(capped[0].questionText).toHaveLength(250);
    expect(capped[0].options).toHaveLength(5);
    expect(capped[0].options?.[0]).toHaveLength(100);
  });
});
