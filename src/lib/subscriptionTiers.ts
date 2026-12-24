/**
 * Bedrock Subscription Tiers and Feature Access Guard
 *
 * Prices: api/_lib/billing.ts and src/lib/pricing. Usage limits: QUOTA_LIMITS in api/_lib/security.ts.
 * The plans differ in limits only. The server picks the AI model itself and it is the same pool on every plan, so
 * never promise a model, a faster queue or evals here before the server really gives them to that plan.
 */

import { isDesktopApp } from './platform';

export type SubscriptionTier = 'free' | 'advanced' | 'pro' | 'ultimate';

export interface PlanLimits {
  name: string;
  tier: SubscriptionTier;
  dailyGenerationsLimit: number;
  dagNodeLimit: number;
  libraryPromptLimit: number;
  allowedExportFormats: ('txt' | 'md' | 'cursor' | 'windsurf' | 'json')[];
  hasLiveTelemetry: boolean;
  hasAutomatedEvals: boolean;
  hasPriorityQueue: boolean;
  features: string[];
}

const PRO_FEATURES = [
  '500 prompt generations per 5 hours',
  '1,000 AI assists per 5 hours',
  '10 DAG canvas pipeline nodes with branching logic',
  'Up to 100 library prompt templates with tags',
  '2.5x more AI requests per minute than Free',
  'Same AI models and export formats as Free',
];

/** `features` is the text on the pricing page, in the upgrade window and on the billing and profile pages. */
export const TIER_LIMITS: Record<SubscriptionTier, PlanLimits> = {
  free: {
    name: 'Free Plan',
    tier: 'free',
    dailyGenerationsLimit: 10,
    dagNodeLimit: 5,
    libraryPromptLimit: 5,
    allowedExportFormats: ['txt'],
    hasLiveTelemetry: true,
    hasAutomatedEvals: false,
    hasPriorityQueue: false,
    features: [
      '10 prompt generations per 5 hours, up to 50 per week',
      '100 AI assists per 5 hours (questions, refining, Arena, workflows)',
      '5 DAG canvas pipeline nodes',
      'Up to 5 custom prompt library slots',
      'All 15 export formats',
      'AI models picked by Bedrock: GPT-OSS, Gemini Flash & GPT-4o Mini',
    ],
  },
  advanced: {
    name: 'Pro Plan',
    tier: 'pro',
    dailyGenerationsLimit: Infinity,
    dagNodeLimit: 10,
    libraryPromptLimit: 100,
    allowedExportFormats: ['txt', 'md', 'cursor', 'windsurf'],
    hasLiveTelemetry: true,
    hasAutomatedEvals: false,
    hasPriorityQueue: true,
    features: PRO_FEATURES,
  },
  pro: {
    name: 'Pro Plan',
    tier: 'pro',
    dailyGenerationsLimit: Infinity,
    dagNodeLimit: 10,
    libraryPromptLimit: 100,
    allowedExportFormats: ['txt', 'md', 'cursor', 'windsurf'],
    hasLiveTelemetry: true,
    hasAutomatedEvals: false,
    hasPriorityQueue: true,
    features: PRO_FEATURES,
  },
  ultimate: {
    name: 'Ultimate Plan',
    tier: 'ultimate',
    dailyGenerationsLimit: Infinity,
    dagNodeLimit: 20,
    libraryPromptLimit: Infinity,
    allowedExportFormats: ['txt', 'md', 'cursor', 'windsurf', 'json'],
    hasLiveTelemetry: true,
    hasAutomatedEvals: true,
    hasPriorityQueue: true,
    features: [
      '20 DAG canvas pipeline nodes',
      'Unlimited library prompt templates',
      '500 prompt generations per 5 hours',
      '1,000 AI assists per 5 hours',
      '2.5x more AI requests per minute than Free',
      'Same AI models and export formats as Free',
    ],
  },
};

/**
 * Normalizes user plan strings from database or profile to a standard SubscriptionTier.
 */
export function normalizeTier(plan?: string | null): SubscriptionTier {
  if (!plan) return 'free';
  const p = plan.toLowerCase().trim();
  if (p.includes('ultimate')) return 'ultimate';
  if (p.includes('advanced') || p.includes('pro')) return 'pro';
  return 'free';
}

/**
 * Returns the plan limits object for a given plan string.
 */
export function getPlanLimits(plan?: string | null): PlanLimits {
  const tier = normalizeTier(plan);
  if (isDesktopApp()) {
    const baseLimits = TIER_LIMITS[tier] || TIER_LIMITS.free;
    return {
      ...baseLimits,
      dailyGenerationsLimit: Infinity,
      dagNodeLimit: Infinity,
      libraryPromptLimit: Infinity,
      allowedExportFormats: ['txt', 'md', 'cursor', 'windsurf', 'json'],
      hasLiveTelemetry: true,
      hasAutomatedEvals: true,
      hasPriorityQueue: true,
      name: tier === 'ultimate' ? 'Ultimate Plan' : tier === 'pro' ? 'Pro Plan' : 'Workstation Edition (BYOK)',
    };
  }

  return TIER_LIMITS[tier] || TIER_LIMITS.free;
}

/**
 * Determines which tier is strictly required to execute a specific model.
 */
export function getModelRequiredTier(modelId: string): 'free' | 'pro' | 'ultimate' {
  if (!modelId) return 'free';
  const m = modelId.toLowerCase().trim();

  // 1. Ultimate Tier Models (Flagship frontier reasoning, 405B giants, and apex models)
  if (
    m.includes('opus') ||
    m.includes('gpt-6-astra') ||
    m.includes('gemini-4-argon') ||
    m.includes('405b') ||
    (m.includes('o1') && !m.includes('mini')) ||
    m.includes('sonar-reasoning-pro') ||
    m.includes('command-r-plus') ||
    m.includes('copilot-pro')
  ) {
    return 'ultimate';
  }

  // 2. Pro Tier Models (Fast frontier, coding specialists, reasoning workhorses)
  if (
    m.includes('claude') ||
    m.includes('anthropic') ||
    m.includes('haiku') ||
    m.includes('sonnet') ||
    m.includes('gpt-6.1-sol') ||
    m.includes('gpt-6-sol') ||
    m.includes('gpt-6-luna') ||
    m.includes('gpt-5.6-luna') ||
    m.includes('gpt-4o') ||
    m.includes('gpt-4-turbo') ||
    m.includes('o3-mini') ||
    m.includes('o1-mini') ||
    m.includes('gemini-2.5-pro') ||
    m.includes('gemini-3.6-flash') ||
    m.includes('gemini-2.5-flash') ||
    m.includes('deepseek-r1') ||
    m.includes('deepseek-chat') ||
    m.includes('deepseek-coder') ||
    m.includes('grok') ||
    m.includes('llama-3.3') ||
    m.includes('llama-3.1-8b') ||
    m.includes('nemotron-70b') ||
    m.includes('mistral-large') ||
    m.includes('mixtral-8x22b') ||
    m.includes('codestral') ||
    m.includes('sonar-pro') ||
    m.includes('sonar') ||
    m.includes('command-r')
  ) {
    return 'pro';
  }

  // 3. Free Tier Models ($0.00 zero-cost models)
  // Gemini 3.5 Flash Lite, Groq GPT-OSS 120B/20B, OpenRouter Free, Ollama
  return 'free';
}

/**
 * Evaluates whether a model is permitted under the user's active subscription plan.
 */
export function isModelAllowedForTier(
  modelId: string,
  userPlan?: string | null,
  declaredTier?: 'free' | 'pro' | 'ultimate'
): boolean {
  if (isDesktopApp()) return true;

  const userTier = normalizeTier(userPlan);
  const required = declaredTier || getModelRequiredTier(modelId);

  if (userTier === 'ultimate') return true;
  if (userTier === 'pro') return required !== 'ultimate';
  return required === 'free';
}

/**
 * Daily prompt usage tracking for Free plan enforcement in localStorage.
 */
const DAILY_USAGE_STORAGE_KEY = 'bedrock_daily_prompt_usage';

interface DailyUsageRecord {
  date: string;
  count: number;
}

export function getDailyPromptUsage(): { count: number; limit: number; remaining: number } {
  if (isDesktopApp()) {
    return { count: 0, limit: Infinity, remaining: Infinity };
  }

  try {
    const today = new Date().toISOString().slice(0, 10);
    const raw = localStorage.getItem(DAILY_USAGE_STORAGE_KEY);
    if (raw) {
      const record: DailyUsageRecord = JSON.parse(raw);
      if (record.date === today) {
        return {
          count: record.count,
          limit: 10,
          remaining: Math.max(0, 10 - record.count),
        };
      }
    }
    return { count: 0, limit: 10, remaining: 10 };
  } catch {
    return { count: 0, limit: 10, remaining: 10 };
  }
}

export function recordPromptGeneration(userPlan?: string | null): { allowed: boolean; remaining: number } {
  if (isDesktopApp()) {
    return { allowed: true, remaining: Infinity };
  }

  const tier = normalizeTier(userPlan);
  if (tier !== 'free') {
    return { allowed: true, remaining: Infinity };
  }

  const today = new Date().toISOString().slice(0, 10);
  const current = getDailyPromptUsage();

  if (current.count >= current.limit) {
    return { allowed: false, remaining: 0 };
  }

  try {
    const nextCount = current.count + 1;
    localStorage.setItem(
      DAILY_USAGE_STORAGE_KEY,
      JSON.stringify({ date: today, count: nextCount })
    );
    return { allowed: true, remaining: Math.max(0, current.limit - nextCount) };
  } catch {
    return { allowed: true, remaining: current.remaining };
  }
}
