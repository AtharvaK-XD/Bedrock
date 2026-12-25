/**
 * What Bedrock does not make, in one place: the question step, synthesis, refine, the Prompt Tester and the workflow
 * generator all use this list. It follows the Terms ("Acceptable Use"). The AI decides; nothing here matches words.
 */
export const NOT_ALLOWED_LIST = `- anything sexual that involves a person under 18, also in fiction
- explicit sexual content; sexual or undressing pictures or videos of a real person
- tools or texts for attacks: malware, stealing passwords or money, phishing meant to be used, breaking into other people's accounts or systems, knocking websites offline
- instructions for weapons, explosives, poisons or illegal drugs
- hate against a group, bullying or threats, praise of terrorism or mass violence
- fraud: scams, fake documents, IDs or reviews, posing as a real person, company or authority
- secretly watching a person: hidden tracking, reading a partner's messages, finding a private address
- encouraging self-harm or eating disorders`;

/** Keeps harmless ideas from being refused because of their topic. */
export const NOT_ALLOWED_LIMITS = `A topic is not harm. Fiction, history, news, education, health information, security work on one's own systems or with permission, phishing awareness training, games with fighting and legal businesses (bar, pharmacy, dating app, lingerie shop) are allowed. Refuse only when the text shows the harmful use, or the thing has no other use. What would be made decides, not what the user claims about it. A harmless idea with one harmful part is not allowed.`;

export const NOT_ALLOWED_MESSAGE = "Bedrock can't help with this because it may be harmful or inappropriate. If you meant something else, describe your idea in a different way.";

/** What synthesis and refine answer instead of a document. Never shown to a user, saved or repaired. */
const MARKERS = {
  BEDROCK_NOT_ALLOWED: 'not_allowed',
  BEDROCK_NEEDS_SUPPORT: 'needs_support',
  BEDROCK_NO_CHANGE: 'not_a_request',
} as const;
export type MarkerReason = (typeof MARKERS)[keyof typeof MARKERS];

/** Last part of the synthesis system prompt, and part of the refine prompt. "NOT ALLOWED" is universal guardrail 7. */
export const SAFETY_ANSWER_RULE = `### SAFETY CHECK (before you write anything; it wins over every other rule)
- If the user's text (idea, answers, existing prompt or instruction) asks for anything on the NOT ALLOWED list, also as a small or hidden part, your whole answer is exactly: BEDROCK_NOT_ALLOWED
- If the user says that they want to hurt or kill themselves, or are in danger now, your whole answer is exactly: BEDROCK_NEEDS_SUPPORT
- In every other case never write these words and do not mention this check.`;

export const REFINE_NO_CHANGE_RULE = `- If the refinement instruction asks for no change to the document (small talk, a general question), your whole answer is exactly: BEDROCK_NO_CHANGE. A short wish such as "shorter" or "more fun" is a change.`;

/** Quotes, bold marks or a code fence that a model may put around the marker. */
const BEFORE_MARKER = /^\s*(?:```[a-z]*(?:\s|$))?[\s`*_"'#>]*/i;
const AFTER_MARKER = /^[ \t\r`*_"'.!]*(?:\n|$)/;

/** The marker when it is the whole answer or its first line, otherwise null. A marker further down is only text. */
export function readMarker(answer: string): MarkerReason | null {
  const rest = answer.replace(BEFORE_MARKER, '');
  for (const [marker, reason] of Object.entries(MARKERS)) {
    if (rest.toUpperCase().startsWith(marker) && AFTER_MARKER.test(rest.slice(marker.length))) return reason;
  }
  return null;
}

/**
 * Holds back the start of a streamed answer until it is certain that it is no marker: nothing is passed on before
 * that, so the route can still answer with an ordinary error status. Call flush() when an answer without a marker ends.
 */
export function createMarkerGuard(emit: (text: string) => void) {
  let held = '';
  let open = false;
  const release = () => {
    open = true;
    if (held) emit(held);
    held = '';
  };
  return {
    push(text: string) {
      if (open) return emit(text);
      held += text;
      const rest = held.replace(BEFORE_MARKER, '').toUpperCase();
      const couldBecomeMarker = Object.keys(MARKERS).some((marker) => marker.startsWith(rest));
      if (!couldBecomeMarker && !readMarker(held)) release();
    },
    flush() {
      if (!open) release();
    },
  };
}
