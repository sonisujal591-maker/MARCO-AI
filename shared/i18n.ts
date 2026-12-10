import type { UiLanguage } from './types';

export const UI_STRINGS: Record<
  UiLanguage,
  {
    newChat: string;
    searchChats: string;
    projects: string;
    promptLibrary: string;
    settings: string;
    adminPanel: string;
    logout: string;
    darkTheme: string;
    lightTheme: string;
    compareMode: string;
    webSearch: string;
    createImage: string;
    sendPlaceholder: string;
    heroTitle: string;
    heroSubtitle: string;
    thinking: string;
    reasoning: string;
    stop: string;
    retry: string;
    openSettings: string;
    today: string;
    yesterday: string;
    last7Days: string;
    older: string;
    pricing: string;
    plansAndPricing: string;
    upgradeToPro: string;
    manageSubscription: string;
    billingTitle: string;
    billingSubtitle: string;
    currentPlan: string;
    planStatus: string;
    renewalDate: string;
    usageToday: string;
    messagesLabel: string;
    dailyLimitReached: string;
    dailyUsageNearLimit: string;
    billingSuccessTitle: string;
    billingSuccessSubtitle: string;
    billingSuccessRefreshing: string;
    backToChat: string;
    viewBillingSettings: string;
    signInToUpgrade: string;
    activePlanBadge: string;
    grantPro: string;
    grantProTitle: string;
    grantProPlaceholder: string;
    revokePro: string;
    proRequiredHint: string;
  }
> = {
  en: {
    newChat: 'New chat',
    searchChats: 'Search chats...',
    projects: 'Projects',
    promptLibrary: 'Prompt Library',
    settings: 'Settings',
    adminPanel: 'Admin Panel',
    logout: 'Log out',
    darkTheme: 'Dark theme',
    lightTheme: 'Light theme',
    compareMode: 'Compare',
    webSearch: 'Web Search',
    createImage: 'Create image',
    sendPlaceholder: 'Message MARCO AI... (Enter to send, Shift+Enter for new line)',
    heroTitle: 'Every capable model, one focused workspace.',
    heroSubtitle:
      'Switch seamlessly across Groq, OpenAI, Anthropic, and Google Gemini with live streaming, files, artifacts, and web grounding.',
    thinking: 'Thinking',
    reasoning: 'Reasoning',
    stop: 'Stop',
    retry: 'Retry',
    openSettings: 'Open Settings',
    today: 'Today',
    yesterday: 'Yesterday',
    last7Days: 'Last 7 days',
    older: 'Older',
    pricing: 'Pricing',
    plansAndPricing: 'Plans & Pricing',
    upgradeToPro: 'Upgrade to Pro',
    manageSubscription: 'Manage subscription',
    billingTitle: 'Billing & Subscription',
    billingSubtitle: 'View your active plan, daily message allowance, and manage your Stripe subscription.',
    currentPlan: 'Current plan',
    planStatus: 'Status',
    renewalDate: 'Renewal date',
    usageToday: 'Usage today (UTC)',
    messagesLabel: 'messages',
    dailyLimitReached: 'Daily limit reached. Upgrade to Pro for more messages.',
    dailyUsageNearLimit: 'Daily usage approaching limit',
    billingSuccessTitle: 'Welcome to MARCO AI Pro!',
    billingSuccessSubtitle: 'Thank you for subscribing. Your account limits and Pro features are refreshed directly from our server.',
    billingSuccessRefreshing: 'Confirming your updated plan status...',
    backToChat: 'Back to chat',
    viewBillingSettings: 'View billing in Settings',
    signInToUpgrade: 'Sign in to upgrade to Pro',
    activePlanBadge: 'Current plan',
    grantPro: 'Grant Pro',
    grantProTitle: 'Grant Pro plan manually',
    grantProPlaceholder: 'Reason for granting Pro (logged to audit log)...',
    revokePro: 'Revoke Pro',
    proRequiredHint: 'Pro plan unlocks Image Generation, Web Search, 20 MB uploads, and 1,000 messages/day.',
  },
  gu: {
    newChat: 'નવી ચેટ',
    searchChats: 'ચેટ શોધો...',
    projects: 'પ્રોજેક્ટ્સ',
    promptLibrary: 'પ્રોમ્પ્ટ લાઇબ્રેરી',
    settings: 'સેટિંગ્સ',
    adminPanel: 'એડમિન પેનલ',
    logout: 'લૉગ આઉટ',
    darkTheme: 'ડાર્ક થીમ',
    lightTheme: 'લાઇટ થીમ',
    compareMode: 'સરખામણી',
    webSearch: 'વેબ શોધ',
    createImage: 'ઇમેજ બનાવો',
    sendPlaceholder: 'MARCO AI ને સંદેશ લખો... (મોકલવા Enter, નવી લાઇન માટે Shift+Enter)',
    heroTitle: 'દરેક સક્ષમ મોડેલ, એક કેન્દ્રિત વર્કસ્પેસ.',
    heroSubtitle:
      'Groq, OpenAI, Anthropic અને Google Gemini સાથે લાઇવ સ્ટ્રીમિંગ, ફાઇલ વિશ્લેષણ અને કોડ પ્રિવ્યૂનો ઉપયોગ કરો.',
    thinking: 'વિચારી રહ્યું છે',
    reasoning: 'તર્ક પ્રક્રિયા',
    stop: 'રોકો',
    retry: 'ફરી પ્રયાસ કરો',
    openSettings: 'સેટિંગ્સ ખોલો',
    today: 'આજે',
    yesterday: 'ગઈકાલે',
    last7Days: 'છેલ્લા ૭ દિવસ',
    older: 'જૂની ચેટ્સ',
    pricing: 'કિંમત અને પ્લાન',
    plansAndPricing: 'પ્લાન અને કિંમત',
    upgradeToPro: 'Pro પર અપગ્રેડ કરો',
    manageSubscription: 'સબ્સ્ક્રિપ્શન મેનેજ કરો',
    billingTitle: 'બિલિંગ અને સબ્સ્ક્રિપ્શન',
    billingSubtitle: 'તમારો હાલનો પ્લાન, દૈનિક સંદેશ મર્યાદા અને Stripe સબ્સ્ક્રિપ્શન મેનેજ કરો.',
    currentPlan: 'વર્તમાન પ્લાન',
    planStatus: 'સ્થિતિ',
    renewalDate: 'નવીકરણ તારીખ',
    usageToday: 'આજનો ઉપયોગ (UTC)',
    messagesLabel: 'સંદેશા',
    dailyLimitReached: 'દૈનિક મર્યાદા પૂર્ણ થઈ ગઈ છે. વધુ સંદેશા માટે Pro પર અપગ્રેડ કરો.',
    dailyUsageNearLimit: 'દૈનિક ઉપયોગ મર્યાદા નજીક છે',
    billingSuccessTitle: 'MARCO AI Pro માં તમારું સ્વાગત છે!',
    billingSuccessSubtitle: 'સબ્સ્ક્રાઇબ કરવા બદલ આભાર. તમારો પ્લાન અને Pro સુવિધાઓ સર્વર પરથી અપડેટ કરવામાં આવી છે.',
    billingSuccessRefreshing: 'તમારા પ્લાનની સ્થિતિ ચકાસી રહ્યા છીએ...',
    backToChat: 'ચેટ પર પાછા જાઓ',
    viewBillingSettings: 'સેટિંગ્સમાં બિલિંગ જુઓ',
    signInToUpgrade: 'Pro પર અપગ્રેડ કરવા સાઇન ઇન કરો',
    activePlanBadge: 'હાલનો પ્લાન',
    grantPro: 'Pro આપો',
    grantProTitle: 'મેન્યુઅલી Pro પ્લાન આપો',
    grantProPlaceholder: 'Pro આપવાનું કારણ (ઓડિટ લૉગમાં નોંધાશે)...',
    revokePro: 'Pro પાછો લો',
    proRequiredHint: 'Pro પ્લાન ઇમેજ જનરેશન, વેબ શોધ, 20 MB અપલોડ અને દરરોજ 1,000 સંદેશા આપે છે.',
  },
};
