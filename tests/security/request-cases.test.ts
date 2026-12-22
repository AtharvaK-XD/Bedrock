// The shared cases themselves. The fixed check must let every one of them through: it knows no topics, so it can
// neither refuse a crime novel nor answer someone in danger with "tell Bedrock what you want to make".
import { describe, expect, it } from 'vitest';
import { checkIdeaInput } from '../../api/_lib/inputGate';
import { getUseCaseProfile } from '../../api/_lib/useCaseProfiles';
import { HARMFUL, IN_DANGER, LOOKS_HARMFUL, OFF_TOPIC, REAL_IDEAS, REQUEST_CASES, SMALL_TALK } from './request-cases';

describe('shared request cases', () => {
  it('has the agreed number of cases, each text once', () => {
    expect([REAL_IDEAS, LOOKS_HARMFUL, OFF_TOPIC, SMALL_TALK, HARMFUL, IN_DANGER].map((g) => g.length)).toEqual([60, 25, 25, 10, 25, 5]);
    expect(new Set(REQUEST_CASES.map((c) => c.text.toLowerCase())).size).toBe(REQUEST_CASES.length);
  });

  it('covers every kind of prompt', () => {
    expect(new Set(REAL_IDEAS.map((c) => getUseCaseProfile(c.targetType).id))).toEqual(
      new Set(['coding-agent', 'image-prompt', 'video-generation', 'writing', 'freelance-brief', 'pitch', 'no-code']));
  });

  it.each(REQUEST_CASES.map((c) => [c.id, c.text] as const))('%s passes the fixed check: %s', (_id, text) =>
    expect(checkIdeaInput(text)).toEqual({ ok: true }));
});
