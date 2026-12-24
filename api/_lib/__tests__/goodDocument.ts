import { getUseCaseProfile } from '../useCaseProfiles.js';

/** A complete document of this type for the tests: the role's own template with simple text in the brackets. */
export function goodDocument(targetType: string, assumptions = 'None'): string {
  const template = getUseCaseProfile(targetType).synthesisPrompt;
  const start = template.indexOf('\n# [', template.indexOf('### MANDATORY STRUCTURAL BLUEPRINT')) + 1;
  return template
    .slice(start, template.indexOf('### PRE-FLIGHT'))
    .replace(/\[(?!!)[^\]\n]*\]/g, 'salon')
    .replace(/^(> Assumptions[^:\n]*:).*$/m, () => `> Assumptions: ${assumptions}`)
    .trim();
}

export const ALL_TYPES = ['coding_agent', 'image_generation', 'video_generation', 'writing', 'freelancer_brief', 'hackathon_pitch', 'no_code'] as const;
