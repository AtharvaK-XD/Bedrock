// The plan text on the pricing page, in the upgrade window and on the billing and profile pages comes from TIER_LIMITS.
import { describe, expect, it } from 'vitest';
import { TIER_LIMITS } from '../src/lib/subscriptionTiers';
import { QUOTA_LIMITS } from '../api/_lib/security';

describe('Plan text people see before they pay', () => {
  it('names the limits the server enforces', () => {
    for (const [plan, kind] of [['free', 'free'], ['pro', 'paid'], ['advanced', 'paid'], ['ultimate', 'paid']] as const) {
      const text = TIER_LIMITS[plan].features.join('\n');
      expect(text, plan).toContain(`${QUOTA_LIMITS.generation[kind].toLocaleString('en-US')} prompt generations per 5 hours`);
      expect(text, plan).toContain(`${QUOTA_LIMITS.assist[kind].toLocaleString('en-US')} AI assists per 5 hours`);
    }
  });

  it('promises no model, queue or evals that the server does not give to that plan', () => {
    for (const plan of Object.values(TIER_LIMITS)) {
      const text = plan.features.join('\n');
      expect(text, plan.name).not.toMatch(/claude|opus|sonnet|gpt-[456](?!o mini)|grok|deepseek|llama|perplexity|sonar|\bo[13]\b/i);
      expect(text, plan.name).not.toMatch(/VIP|priority|queue|evals?\b|lifetime|unlimited .*generations/i);
    }
  });
});
