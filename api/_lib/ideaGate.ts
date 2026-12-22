import type { VercelResponse } from '@vercel/node';
import { checkIdeaInput, type InputGateReason } from './inputGate.js';
import { logAiRequest } from './aiHttp.js';
import type { UseCaseProfileId } from './useCaseProfiles.js';

/**
 * What a user gets when their text is not a request ("hii", "test", "what is 2+2"). Every text here is fixed: the
 * user's own words are never repeated, in the answer or in the log.
 */
export const IDEA_NEEDS_DETAIL = 'IDEA_NEEDS_DETAIL';
export type NeedsDetailReason = InputGateReason | 'not_a_request';

export const IDEA_MESSAGE = 'Tell Bedrock what you want to make, and it will ask the right questions.';
export const INSTRUCTION_MESSAGE = 'Tell Bedrock what to change in the prompt, for example "make it shorter" or "add a section about testing".';

const EXAMPLES: Record<UseCaseProfileId, [string, string, string]> = {
  'coding-agent': ['A booking site for my hair salon', 'A to-do app with reminders for my team', 'A script that renames my photos by date'],
  'image-prompt': ['A logo for my cafe', 'A poster of a lighthouse in a storm', 'A product photo of a leather bag'],
  'video-generation': ['A 10-second clip of rain on a neon street', 'A product video for my running shoes', 'A drone flight over a mountain lake'],
  writing: ['A blog post about working from home', 'A speech for my sister\'s wedding', 'A newsletter about local food'],
  'freelance-brief': ['A contract for designing a restaurant logo', 'A brief for a 5-page company website', 'An agreement for writing 10 blog articles'],
  pitch: ['A pitch for an app that reduces food waste', 'A hackathon demo that helps nurses plan shifts', 'An investor pitch for my bike repair service'],
  'no-code': ['A membership app for my gym in Bubble', 'A client portal without writing code', 'An app to track orders for my bakery'],
};

export function needsDetailAnswer(reason: NeedsDetailReason, profileId: UseCaseProfileId) {
  return {
    status: 'needs_detail' as const,
    reason,
    message: IDEA_MESSAGE,
    examples: EXAMPLES[profileId],
    // Only the model's opinion can be overruled; the fixed check catches text that is certainly not an idea
    canOverride: reason === 'not_a_request',
  };
}

/** Same answer for clients without responseVersion 2, and for the routes that have no question step. */
export function sendNeedsDetailError(res: VercelResponse, message: string = IDEA_MESSAGE) {
  return res.status(422).json({ error: message, code: IDEA_NEEDS_DETAIL });
}

/**
 * The check that needs no AI. Call it after the rate limit and the length check and BEFORE reserveQuota, so junk costs
 * no AI call and no quota but still counts for the rate limit. Returns the reason (already logged) or null to go on.
 */
export function rejectedIdea(text: string, ctx: { route: string; requestId: string; startTime: number }): InputGateReason | null {
  const gate = checkIdeaInput(text);
  if (gate.ok) return null;
  logAiRequest({ route: ctx.route, requestId: ctx.requestId, outcome: 'rejected_input', latencyMs: Date.now() - ctx.startTime, code: gate.reason });
  return gate.reason;
}
