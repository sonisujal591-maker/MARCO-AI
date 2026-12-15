export type PlanId = 'free' | 'basic' | 'pro' | 'ultra';
export type PaidPlanId = 'basic' | 'pro' | 'ultra';
export type BillingCycle = 'monthly' | 'yearly';
export type SubscriptionStatus =
  | 'free'
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'incomplete'
  | 'expired'
  | 'halted';

export interface PlanFeatures {
  byokOnly: boolean;
  imageGen: boolean;
  webSearch: boolean;
  videoGen: boolean;
  priorityQueue: boolean;
  commercialRights: boolean;
  sharedKeysWhenAdminEnabled: boolean;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  nameGu: string;
  tagline: string;
  priceLabel: string;
  priceLabelGu: string;
  priceYearlyLabel: string;
  priceYearlyLabelGu: string;
  monthlyPriceInrPaise: number;
  yearlyPriceInrPaise: number;
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  monthlyCredits: number;
  currency: 'INR' | 'USD';
  dailyMessageLimit: number;
  maxUploadBytes: number;
  imageLimitMonthly: number;
  videoLimitMonthly: number;
  maxImageResolution: string;
  maxVideoDurationSec: number;
  storageLimitMb: number;
  supportLevel: string;
  modelCategories: string[];
  features: PlanFeatures;
  featureList: string[];
  featureListGu: string[];
}

export const FREE_MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
export const PRO_MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

export const STARTER_FREE_CREDITS = 100;

export function formatInrFromPaise(paise: number): string {
  const inr = Math.round(paise) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: inr % 1 === 0 ? 0 : 2,
  }).format(inr);
}

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    nameGu: 'ફ્રી',
    tagline: 'Starter workspace with your own connected API keys',
    priceLabel: '₹0 / month',
    priceLabelGu: '₹0 / મહિનો',
    priceYearlyLabel: '₹0 / year',
    priceYearlyLabelGu: '₹0 / વર્ષ',
    monthlyPriceInrPaise: 0,
    yearlyPriceInrPaise: 0,
    monthlyPriceCents: 0,
    yearlyPriceCents: 0,
    monthlyCredits: STARTER_FREE_CREDITS,
    currency: 'INR',
    dailyMessageLimit: 50,
    maxUploadBytes: FREE_MAX_UPLOAD_BYTES,
    imageLimitMonthly: 0,
    videoLimitMonthly: 0,
    maxImageResolution: 'Standard (BYOK)',
    maxVideoDurationSec: 0,
    storageLimitMb: 250,
    supportLevel: 'Community',
    modelCategories: ['basic_chat'],
    features: {
      byokOnly: true,
      imageGen: false,
      webSearch: false,
      videoGen: false,
      priorityQueue: false,
      commercialRights: false,
      sharedKeysWhenAdminEnabled: false,
    },
    featureList: [
      '100 starter AI credits',
      'Up to 50 chat messages per day (UTC)',
      'Connect your own encrypted API keys (BYOK)',
      'File uploads up to 5 MB',
    ],
    featureListGu: [
      '100 સ્ટાર્ટર AI ક્રેડિટ્સ',
      'દરરોજ 50 ચેટ સંદેશા (UTC)',
      'તમારી પોતાની એન્ક્રિપ્ટેડ API કી ઉમેરો (BYOK)',
      '5 MB સુધી ફાઇલ અપલોડ',
    ],
  },
  basic: {
    id: 'basic',
    name: 'Basic',
    nameGu: 'બેસિક',
    tagline: 'For solo creators building daily chats and AI visuals',
    priceLabel: '₹499 / month',
    priceLabelGu: '₹499 / મહિનો',
    priceYearlyLabel: '₹4,790 / year',
    priceYearlyLabelGu: '₹4,790 / વર્ષ',
    monthlyPriceInrPaise: 49900,
    yearlyPriceInrPaise: 479000,
    monthlyPriceCents: 600,
    yearlyPriceCents: 5760,
    monthlyCredits: 1000,
    currency: 'INR',
    dailyMessageLimit: 400,
    maxUploadBytes: 10 * 1024 * 1024,
    imageLimitMonthly: 120,
    videoLimitMonthly: 15,
    maxImageResolution: '1024x1024 HD',
    maxVideoDurationSec: 5,
    storageLimitMb: 2048,
    supportLevel: 'Email Support',
    modelCategories: ['basic_chat', 'image'],
    features: {
      byokOnly: false,
      imageGen: true,
      webSearch: true,
      videoGen: true,
      priorityQueue: false,
      commercialRights: false,
      sharedKeysWhenAdminEnabled: true,
    },
    featureList: [
      '1,000 AI Credits per month',
      'Standard Chat + Live Web Grounding',
      'Up to 120 AI Images (1024x1024) or 15 Short Videos (5s)',
      '10 MB file uploads & 2 GB workspace history',
      'Email Support',
    ],
    featureListGu: [
      'દર મહિને 1,000 AI ક્રેડિટ્સ',
      'સ્ટાન્ડર્ડ ચેટ અને લાઇવ વેબ શોધ',
      '120 AI ઇમેજ અથવા 15 શોર્ટ વિડિયો (5s)',
      '10 MB ફાઇલ અપલોડ અને 2 GB સ્ટોરેજ',
      'ઇમેઇલ સપોર્ટ',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    nameGu: 'પ્રો',
    tagline: 'For power creators scaling AI video, images & reasoning',
    priceLabel: '₹1,499 / month',
    priceLabelGu: '₹1,499 / મહિનો',
    priceYearlyLabel: '₹14,390 / year',
    priceYearlyLabelGu: '₹14,390 / વર્ષ',
    monthlyPriceInrPaise: 149900,
    yearlyPriceInrPaise: 1439000,
    monthlyPriceCents: 1900,
    yearlyPriceCents: 18000,
    monthlyCredits: 5000,
    currency: 'INR',
    dailyMessageLimit: 1500,
    maxUploadBytes: PRO_MAX_UPLOAD_BYTES,
    imageLimitMonthly: 600,
    videoLimitMonthly: 80,
    maxImageResolution: '1792x1024 2K',
    maxVideoDurationSec: 10,
    storageLimitMb: 10240,
    supportLevel: 'Priority Support',
    modelCategories: ['basic_chat', 'advanced_chat', 'image', 'video'],
    features: {
      byokOnly: false,
      imageGen: true,
      webSearch: true,
      videoGen: true,
      priorityQueue: true,
      commercialRights: true,
      sharedKeysWhenAdminEnabled: true,
    },
    featureList: [
      '5,000 AI Credits per month',
      'Premium Reasoning & Vision Models + Web Search',
      'Up to 600 AI Images (2K) & 80 AI Videos (up to 10s)',
      'Priority Queue, Commercial Rights & 10 GB storage',
      'Priority Chat & Email Support',
    ],
    featureListGu: [
      'દર મહિને 5,000 AI ક્રેડિટ્સ',
      'પ્રીમિયમ રીઝનિંગ, વિઝન અને વેબ શોધ',
      '600 AI ઇમેજ (2K) અને 80 AI વિડિયો (10s સુધી)',
      'પ્રાથમિકતા ક્યુ, કોમર્શિયલ અધિકારો અને 10 GB સ્ટોરેજ',
      'પ્રાયોરિટી સપોર્ટ',
    ],
  },
  ultra: {
    id: 'ultra',
    name: 'Ultra',
    nameGu: 'અલ્ટ્રા',
    tagline: 'High-volume production credits for studios and agencies',
    priceLabel: '₹3,499 / month',
    priceLabelGu: '₹3,499 / મહિનો',
    priceYearlyLabel: '₹33,590 / year',
    priceYearlyLabelGu: '₹33,590 / વર્ષ',
    monthlyPriceInrPaise: 349900,
    yearlyPriceInrPaise: 3359000,
    monthlyPriceCents: 4200,
    yearlyPriceCents: 40320,
    monthlyCredits: 15000,
    currency: 'INR',
    dailyMessageLimit: 5000,
    maxUploadBytes: PRO_MAX_UPLOAD_BYTES,
    imageLimitMonthly: 1800,
    videoLimitMonthly: 250,
    maxImageResolution: '4K / Max Provider Res',
    maxVideoDurationSec: 10,
    storageLimitMb: 51200,
    supportLevel: 'Dedicated Concierge',
    modelCategories: ['basic_chat', 'advanced_chat', 'image', 'video'],
    features: {
      byokOnly: false,
      imageGen: true,
      webSearch: true,
      videoGen: true,
      priorityQueue: true,
      commercialRights: true,
      sharedKeysWhenAdminEnabled: true,
    },
    featureList: [
      '15,000 AI Credits per month',
      'Full access to all Chat, Image & Video Studio models',
      'Up to 1,800 AI Images & 250 AI Videos (10s HD)',
      'Fastest Priority Processing & 50 GB workspace storage',
      'Full Commercial Rights & Dedicated Concierge Support',
    ],
    featureListGu: [
      'દર મહિને 15,000 AI ક્રેડિટ્સ',
      'તમામ ચેટ, ઇમેજ અને વિડિયો સ્ટુડિયો મોડેલ્સ',
      '1,800 AI ઇમેજ અને 250 AI વિડિયો (10s HD)',
      'સૌથી ઝડપી પ્રોસેસિંગ અને 50 GB સ્ટોરેજ',
      'કોમર્શિયલ અધિકારો અને ડેડિકેટેડ સપોર્ટ',
    ],
  },
};

export function getPlanAmountCents(planId: PlanId, cycle: BillingCycle): number {
  const def = PLANS[planId] || PLANS.free;
  return cycle === 'yearly' ? def.yearlyPriceCents : def.monthlyPriceCents;
}

export function getPlanAmountPaise(planId: PlanId, cycle: BillingCycle): number {
  const def = PLANS[planId] || PLANS.free;
  return cycle === 'yearly' ? def.yearlyPriceInrPaise : def.monthlyPriceInrPaise;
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
  if (plan === 'ultra') {
    return PLANS.ultra.dailyMessageLimit;
  }
  if (plan === 'basic') {
    return PLANS.basic.dailyMessageLimit;
  }
  return parseDailyLimitEnv(env.FREE_DAILY_LIMIT, PLANS.free.dailyMessageLimit);
}

export function getServerPlanDefinition(plan: PlanId): PlanDefinition {
  const base = PLANS[plan] || PLANS.free;
  return {
    ...base,
    dailyMessageLimit: getServerPlanLimit(plan),
  };
}
