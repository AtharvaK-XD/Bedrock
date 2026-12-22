// The desktop app with its own keys uses the src/lib copies of the prompts, the server uses api/_lib. They must say the same.
import { describe, expect, it } from 'vitest';
import * as serverProfiles from '../api/_lib/useCaseProfiles';
import * as serverRoles from '../api/_lib/masterRolePrompts';
import * as serverPrompts from '../api/_lib/aiPrompts';
import * as appProfiles from '../src/lib/useCaseProfiles';
import * as appRoles from '../src/lib/masterRolePrompts';
import * as appPrompts from '../src/lib/aiPrompts';

const PROFILES = Object.values(serverProfiles.USE_CASE_PROFILES);
const IDEAS = ['how was your weekend', 'chess', 'a recipe for lemon cake', 'build me a react todo app', 'a logo for a cafe'];

describe('the desktop copy of the prompts matches the server', () => {
  it.each(PROFILES.map((p) => [p.id, p] as const))('%s', (id, server) => {
    const app = appProfiles.getUseCaseProfile(id);
    expect(app.questionPrompt).toBe(server.questionPrompt);
    for (const idea of IDEAS) {
      expect(appProfiles.fallbackQuestionsFor(idea, app), idea).toEqual(serverProfiles.fallbackQuestionsFor(idea, server));
    }
    expect(appRoles.getMasterRolePrompt(id)).toBe(serverRoles.getMasterRolePrompt(id));
    expect(appPrompts.buildSynthesisSystemPrompt(id)).toBe(serverPrompts.buildSynthesisSystemPrompt(id));
    expect(appPrompts.buildRefineSystemPrompt(id)).toBe(serverPrompts.buildRefineSystemPrompt(id));
  });
});

describe('the page reads odd AI answers without freezing', () => {
  it.each([
    ['open brackets', '['.repeat(20_000)],
    ['square bracket pairs around broken text', '['.repeat(9_999) + 'x' + ']'.repeat(10_000)],
    ['curly bracket pairs around broken text', '{'.repeat(9_999) + 'x' + '}'.repeat(10_000)],
  ])('%s', (_name, answer) => {
    const started = Date.now();
    expect(() => appProfiles.parseQuestionReply(answer)).toThrow('no usable JSON');
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('still reads a normal answer after a few broken bracket pairs', () => {
    const answer = '[note] {this} [that] {"intent":"not_a_request","clarity":"vague","questions":[]}';
    expect(appProfiles.parseQuestionReply(answer).intent).toBe('not_a_request');
  });
});
