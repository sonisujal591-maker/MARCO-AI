export type PlanId = 'free' | 'pro';
export type BillingCycle = 'monthly' | 'yearly';
export type SubscriptionStatus =
  | 'free'
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'incomplete';

export interface PlanFeatures {
  byokOnly: boolean;
  imageGen: boolean;
  webSearch: boolean;
  sharedKeysWhenAdminEnabled: boolean;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  nameGu: string;
  priceLabel: string;
  priceLabelGu: string;
  priceYearlyLabel: string;
  priceYearlyLabelGu: string;
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  currency: 'USD';
  dailyMessageLimit: number;
  maxUploadBytes: number;
  features: PlanFeatures;
  featureList: string[];
  featureListGu: string[];
}

export const FREE_MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const PRO_MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    nameGu: 'ફ્રી',
    priceLabel: '$0 / month',
    priceLabelGu: '$0 / મહિનો',
    priceYearlyLabel: '$0 / year',
    priceYearlyLabelGu: '$0 / વર્ષ',
    monthlyPriceCents: 0,
    yearlyPriceCents: 0,
    currency: 'USD',
    dailyMessageLimit: 50,
    maxUploadBytes: FREE_MAX_UPLOAD_BYTES,
    features: {
      byokOnly: true,
      imageGen: false,
      webSearch: false,
      sharedKeysWhenAdminEnabled: false,
    },
    featureList: [
      'Up to 50 chat messages per day (UTC)',
      'BYOK (use your own encrypted API keys)',
      'File uploads up to 5 MB (PDF, DOCX, XLSX, CSV, images)',
      'Saved chats, Projects, Prompt Library & Exports',
    ],
    featureListGu: [
      'દરરોજ 50 ચેટ સંદેશા (UTC)',
      'BYOK (તમારી પોતાની એન્ક્રિપ્ટેડ API કી)',
      '5 MB સુધી ફાઇલ અપલોડ (PDF, DOCX, XLSX, CSV, ઇમેજ)',
      'સેવ કરેલ ચેટ્સ, પ્રોજેક્ટ્સ, પ્રોમ્પ્ટ લાઇબ્રેરી અને એક્સપોર્ટ',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    nameGu: 'પ્રો',
    priceLabel: '$19 / month',
    priceLabelGu: '$19 / મહિનો',
    priceYearlyLabel: '$180 / year',
    priceYearlyLabelGu: '$180 / વર્ષ',
    monthlyPriceCents: 1900,
    yearlyPriceCents: 18000,
    currency: 'USD',
    dailyMessageLimit: 1000,
    maxUploadBytes: PRO_MAX_UPLOAD_BYTES,
    features: {
      byokOnly: false,
      imageGen: true,
      webSearch: true,
      sharedKeysWhenAdminEnabled: true,
    },
    featureList: [
      'Up to 1,000 chat messages per day (UTC)',
      'AI image generation & variations enabled',
      'Live cited Web Search grounding enabled',
      'Large file uploads up to 20 MB',
      'Uses shared server keys when enabled by admin (or BYOK)',
    ],
    featureListGu: [
      'દરરોજ 1,000 ચેટ સંદેશા (UTC)',
      'AI ઇમેજ જનરેશન અને વેરિએશન સક્રિય',
      'લાઇવ વેબ શોધ ગ્રાઉન્ડિંગ સક્રિય',
      '20 MB સુધી મોટી ફાઇલ અપલોડ',
      'એડમિન દ્વારા સક્રિય હોય ત્યારે શેર કરેલ સર્વર કી (અથવા BYOK)',
    ],
  },
};

export function getPlanAmountCents(planId: PlanId, cycle: BillingCycle): number {
  const def = PLANS[planId];
  return cycle === 'yearly' ? def.yearlyPriceCents : def.monthlyPriceCents;
}

export function parseDailyLimitEnv(raw: string | undefined, fallback: number): number {
  const num = Number(raw);
  if (Number.isFinite(num) && num >= 1) {
    return Math.floor(num);
  }
  return fallback;
}

export function getServerPlanLimit(plan: PlanId): number {
  const env = typeof process !== 'undefined' ? process.env : {};
  if (plan === 'pro') {
    return parseDailyLimitEnv(env.PRO_DAILY_LIMIT, PLANS.pro.dailyMessageLimit);
  }
  return parseDailyLimitEnv(env.FREE_DAILY_LIMIT, PLANS.free.dailyMessageLimit);
}

export function getServerPlanDefinition(plan: PlanId): PlanDefinition {
  const base = PLANS[plan];
  return {
    ...base,
    dailyMessageLimit: getServerPlanLimit(plan),
  };
}
