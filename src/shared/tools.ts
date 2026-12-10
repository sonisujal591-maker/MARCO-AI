import type { AiToolConfig, ToolCategoryId, ToolFieldConfig } from './types';

export const CATEGORY_META: Record<
  ToolCategoryId,
  { id: ToolCategoryId; label: string; description: string }
> = {
  writing: {
    id: 'writing',
    label: 'AI Writing',
    description: 'Draft articles, refine tone, proofread grammar, and condense or expand prose.',
  },
  social: {
    id: 'social',
    label: 'Social Media',
    description: 'Create platform-native captions, hooks, scripts, ad copy, and content calendars.',
  },
  productivity: {
    id: 'productivity',
    label: 'Productivity',
    description: 'Write executive emails, resumes, meeting briefs, and structured slide outlines.',
  },
  utilities: {
    id: 'utilities',
    label: 'AI Utilities',
    description: 'Translate languages, converse with streaming chat, write code, and summarize PDFs.',
  },
  image: {
    id: 'image',
    label: 'Image Generator',
    description: 'Generate visual concepts from text prompts when an image-capable model is enabled.',
  },
};

const TONE_OPTIONS = [
  { label: 'Professional', value: 'Professional' },
  { label: 'Friendly', value: 'Friendly' },
  { label: 'Conversational', value: 'Conversational' },
  { label: 'Formal', value: 'Formal' },
  { label: 'Persuasive', value: 'Persuasive' },
];

const LANGUAGE_OPTIONS = [
  { label: 'English', value: 'English' },
  { label: 'Spanish', value: 'Spanish' },
  { label: 'French', value: 'French' },
  { label: 'German', value: 'German' },
  { label: 'Portuguese', value: 'Portuguese' },
  { label: 'Japanese', value: 'Japanese' },
];

const LENGTH_OPTIONS = [
  { label: 'Short (~150 words)', value: 'Short (~150 words)' },
  { label: 'Medium (~400 words)', value: 'Medium (~400 words)' },
  { label: 'Long (~800 words)', value: 'Long (~800 words)' },
];

function toneField(defaultValue = 'Professional'): ToolFieldConfig {
  return {
    id: 'tone',
    label: 'Tone',
    type: 'select',
    defaultValue,
    options: TONE_OPTIONS,
  };
}

function languageField(defaultValue = 'English'): ToolFieldConfig {
  return {
    id: 'language',
    label: 'Language',
    type: 'select',
    defaultValue,
    options: LANGUAGE_OPTIONS,
  };
}

function lengthField(defaultValue = 'Medium (~400 words)'): ToolFieldConfig {
  return {
    id: 'length',
    label: 'Output Length',
    type: 'select',
    defaultValue,
    options: LENGTH_OPTIONS,
  };
}

export const AI_TOOLS: AiToolConfig[] = [
  // A. AI Writing Tools (1-9)
  {
    id: 'ai-writer',
    name: 'AI Writer',
    category: 'writing',
    shortDescription: 'Generate well-structured written content tailored to any format and audience.',
    featured: true,
    apiRoute: '/api/ai/generate',
    iconName: 'PenLine',
    systemInstruction:
      'You are an accomplished editorial writer. Produce clear, original, well-organized writing following the requested format, tone, language, and length without filler.',
    outputLabel: 'Generated Draft',
    fields: [
      {
        id: 'prompt',
        label: 'What would you like to write?',
        type: 'textarea',
        placeholder: 'Describe your topic, key points, and target reader...',
        required: true,
        defaultValue: '',
        rows: 5,
      },
      {
        id: 'format',
        label: 'Content Format',
        type: 'select',
        defaultValue: 'Editorial Guide',
        options: [
          { label: 'Editorial Guide', value: 'Editorial Guide' },
          { label: 'Essay', value: 'Essay' },
          { label: 'Executive Memo', value: 'Executive Memo' },
          { label: 'Case Study', value: 'Case Study' },
        ],
      },
      toneField(),
      languageField(),
      lengthField(),
    ],
  },
  {
    id: 'blog-generator',
    name: 'Blog Generator',
    category: 'writing',
    shortDescription: 'Create SEO-structured blog posts with headings, intro hooks, and takeaways.',
    featured: true,
    apiRoute: '/api/ai/generate',
    iconName: 'BookOpen',
    systemInstruction:
      'You are a senior SEO content strategist. Write an engaging, scannable blog post in Markdown with an H1 title, crisp H2 sections, natural keyword integration, and a practical conclusion.',
    outputLabel: 'Blog Article',
    fields: [
      {
        id: 'prompt',
        label: 'Blog Topic & Angle',
        type: 'textarea',
        placeholder: 'e.g., How distributed engineering teams run asynchronous design reviews...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'keywords',
        label: 'Target Keywords',
        type: 'text',
        placeholder: 'async engineering, design review, remote teams',
        defaultValue: '',
      },
      toneField('Conversational'),
      {
        id: 'writingStyle',
        label: 'Writing Style',
        type: 'select',
        defaultValue: 'How-To Playbook',
        options: [
          { label: 'How-To Playbook', value: 'How-To Playbook' },
          { label: 'Thought Leadership', value: 'Thought Leadership' },
          { label: 'Listicle Breakdown', value: 'Listicle Breakdown' },
          { label: 'Technical Deep Dive', value: 'Technical Deep Dive' },
        ],
      },
      languageField(),
      lengthField('Long (~800 words)'),
    ],
  },
  {
    id: 'article-writer',
    name: 'Article Writer',
    category: 'writing',
    shortDescription: 'Draft structured long-form articles with clear sections and thesis flow.',
    apiRoute: '/api/ai/generate',
    iconName: 'Newspaper',
    systemInstruction:
      'You are a staff feature journalist. Write a cohesive, analytical article with clear section headings and substantiated reasoning.',
    outputLabel: 'Article Draft',
    fields: [
      {
        id: 'prompt',
        label: 'Article Premise & Outline Notes',
        type: 'textarea',
        placeholder: 'Enter your main thesis, facts to include, and intended publication...',
        required: true,
        defaultValue: '',
        rows: 5,
      },
      {
        id: 'style',
        label: 'Publication Style',
        type: 'select',
        defaultValue: 'Analytical Feature',
        options: [
          { label: 'Analytical Feature', value: 'Analytical Feature' },
          { label: 'Industry Brief', value: 'Industry Brief' },
          { label: 'Opinion / Op-Ed', value: 'Opinion / Op-Ed' },
        ],
      },
      toneField('Formal'),
      languageField(),
      lengthField('Long (~800 words)'),
    ],
  },
  {
    id: 'paragraph-generator',
    name: 'Paragraph Generator',
    category: 'writing',
    shortDescription: 'Generate focused, cohesive paragraphs from short instructions.',
    apiRoute: '/api/ai/generate',
    iconName: 'AlignLeft',
    systemInstruction:
      'You are a concise copy editor. Generate tightly focused paragraphs matching the exact paragraph count requested.',
    outputLabel: 'Generated Paragraphs',
    fields: [
      {
        id: 'prompt',
        label: 'Core Point or Instruction',
        type: 'textarea',
        placeholder: 'What idea should these paragraphs explain or argue?',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'paragraphCount',
        label: 'Paragraph Count',
        type: 'select',
        defaultValue: '2 paragraphs',
        options: [
          { label: '1 paragraph', value: '1 paragraph' },
          { label: '2 paragraphs', value: '2 paragraphs' },
          { label: '3 paragraphs', value: '3 paragraphs' },
        ],
      },
      toneField(),
      languageField(),
    ],
  },
  {
    id: 'content-rewriter',
    name: 'Content Rewriter',
    category: 'writing',
    shortDescription: 'Rewrite drafts to improve clarity, flow, and impact while keeping your intent.',
    apiRoute: '/api/ai/rewrite',
    iconName: 'RefreshCw',
    systemInstruction:
      'You are a senior line editor. Rewrite the provided text according to the user goal while preserving factual accuracy.',
    outputLabel: 'Rewritten Content',
    fields: [
      {
        id: 'prompt',
        label: 'Original Content to Rewrite',
        type: 'textarea',
        placeholder: 'Paste the paragraph or section you want rewritten...',
        required: true,
        defaultValue: '',
        rows: 6,
      },
      {
        id: 'rewriteGoal',
        label: 'Rewrite Goal',
        type: 'select',
        defaultValue: 'Improve Clarity & Flow',
        options: [
          { label: 'Improve Clarity & Flow', value: 'Improve Clarity & Flow' },
          { label: 'Make More Concise', value: 'Make More Concise' },
          { label: 'Simplify Jargon', value: 'Simplify Jargon' },
          { label: 'Elevate Polish', value: 'Elevate Polish' },
        ],
      },
      toneField(),
      {
        id: 'preserveFacts',
        label: 'Strictly preserve all numbers and technical terms',
        type: 'toggle',
        defaultValue: true,
      },
    ],
  },
  {
    id: 'grammar-checker',
    name: 'Grammar Checker',
    category: 'writing',
    shortDescription: 'Correct grammar, punctuation, and spelling mistakes with optional edit notes.',
    apiRoute: '/api/ai/rewrite',
    iconName: 'SpellCheck',
    systemInstruction:
      'You are a meticulous copy editor. Fix grammar, spelling, and punctuation errors cleanly. Output the corrected text first, followed by a brief bulleted list of corrections if requested.',
    outputLabel: 'Corrected Text',
    fields: [
      {
        id: 'prompt',
        label: 'Text to Proofread',
        type: 'textarea',
        placeholder: 'Paste text to check for grammar, spelling, and punctuation...',
        required: true,
        defaultValue: '',
        rows: 6,
      },
      {
        id: 'dialect',
        label: 'English Variant',
        type: 'select',
        defaultValue: 'US English',
        options: [
          { label: 'US English', value: 'US English' },
          { label: 'UK English', value: 'UK English' },
          { label: 'Canadian English', value: 'Canadian English' },
        ],
      },
      {
        id: 'includeNotes',
        label: 'Include a brief summary of corrections',
        type: 'toggle',
        defaultValue: true,
      },
    ],
  },
  {
    id: 'text-summarizer',
    name: 'Text Summarizer',
    category: 'writing',
    shortDescription: 'Condense long articles, docs, or reports into crisp key takeaways.',
    featured: true,
    apiRoute: '/api/ai/summarize',
    iconName: 'FileMinus',
    systemInstruction:
      'You are an executive analyst. Summarize the provided text accurately without inventing facts not present in the source.',
    outputLabel: 'Summary',
    fields: [
      {
        id: 'prompt',
        label: 'Source Text to Summarize',
        type: 'textarea',
        placeholder: 'Paste the article, memo, or report you want condensed...',
        required: true,
        defaultValue: '',
        rows: 6,
      },
      {
        id: 'summaryFormat',
        label: 'Summary Format',
        type: 'select',
        defaultValue: 'Bullet Takeaways',
        options: [
          { label: 'Bullet Takeaways', value: 'Bullet Takeaways' },
          { label: 'Executive Paragraph', value: 'Executive Paragraph' },
          { label: 'TL;DR + Key Insights', value: 'TL;DR + Key Insights' },
        ],
      },
      {
        id: 'compression',
        label: 'Detail Level',
        type: 'select',
        defaultValue: 'Balanced',
        options: [
          { label: 'Very Brief', value: 'Very Brief' },
          { label: 'Balanced', value: 'Balanced' },
          { label: 'Detailed', value: 'Detailed' },
        ],
      },
    ],
  },
  {
    id: 'text-expander',
    name: 'Text Expander',
    category: 'writing',
    shortDescription: 'Turn brief bullet points or rough outlines into rich, detailed prose.',
    apiRoute: '/api/ai/generate',
    iconName: 'Maximize2',
    systemInstruction:
      'You are an editorial writer. Expand the user notes into clear, well-developed prose while keeping the original intent intact.',
    outputLabel: 'Expanded Text',
    fields: [
      {
        id: 'prompt',
        label: 'Short Notes or Draft',
        type: 'textarea',
        placeholder: 'Enter short sentences or bullet notes to expand...',
        required: true,
        defaultValue: '',
        rows: 5,
      },
      {
        id: 'expansionLevel',
        label: 'Expansion Depth',
        type: 'select',
        defaultValue: 'Moderate Expansion (2x)',
        options: [
          { label: 'Moderate Expansion (2x)', value: 'Moderate Expansion (2x)' },
          { label: 'Comprehensive Detail (3x)', value: 'Comprehensive Detail (3x)' },
        ],
      },
      toneField(),
      {
        id: 'includeExamples',
        label: 'Include practical supporting examples',
        type: 'toggle',
        defaultValue: true,
      },
    ],
  },
  {
    id: 'tone-changer',
    name: 'Tone Changer',
    category: 'writing',
    shortDescription: 'Adapt any message into professional, friendly, casual, or formal voices.',
    apiRoute: '/api/ai/rewrite',
    iconName: 'Sliders',
    systemInstruction:
      'You are a communications specialist. Rewrite the source text cleanly in the exact target tone requested without altering the core message.',
    outputLabel: 'Tone-Adapted Text',
    fields: [
      {
        id: 'prompt',
        label: 'Original Message',
        type: 'textarea',
        placeholder: 'Paste the message whose tone you want to transform...',
        required: true,
        defaultValue: '',
        rows: 5,
      },
      {
        id: 'targetTone',
        label: 'Target Tone',
        type: 'select',
        defaultValue: 'Professional',
        options: [
          { label: 'Professional', value: 'Professional' },
          { label: 'Friendly', value: 'Friendly' },
          { label: 'Casual', value: 'Casual' },
          { label: 'Formal', value: 'Formal' },
          { label: 'Empathetic', value: 'Empathetic' },
        ],
      },
      {
        id: 'keepConcise',
        label: 'Keep output roughly the same length',
        type: 'toggle',
        defaultValue: true,
      },
    ],
  },

  // B. Social Media AI Tools (10-17)
  {
    id: 'instagram-caption',
    name: 'Instagram Caption Generator',
    category: 'social',
    shortDescription: 'Craft engaging Instagram captions with hooks, CTAs, and optional hashtags.',
    apiRoute: '/api/ai/generate',
    iconName: 'Camera',
    systemInstruction:
      'You are a social media copywriter. Produce 3 distinct Instagram caption options with strong opening hooks and clean formatting.',
    outputLabel: 'Caption Options',
    fields: [
      {
        id: 'prompt',
        label: 'What is the post or photo about?',
        type: 'textarea',
        placeholder: 'Describe the visual, announcement, or story behind the post...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'cta',
        label: 'Call to Action',
        type: 'text',
        placeholder: 'e.g., Save this post for later or comment your favorite tip',
        defaultValue: '',
      },
      toneField('Friendly'),
      {
        id: 'includeHashtags',
        label: 'Include curated hashtags at the end',
        type: 'toggle',
        defaultValue: true,
      },
    ],
  },
  {
    id: 'social-post',
    name: 'Social Media Post Generator',
    category: 'social',
    shortDescription: 'Write platform-optimized posts for LinkedIn, X, Threads, or Facebook.',
    featured: true,
    apiRoute: '/api/ai/generate',
    iconName: 'Share2',
    systemInstruction:
      'You are a social strategist. Write platform-native posts tailored to the exact network conventions, character norms, and goal.',
    outputLabel: 'Social Post Variations',
    fields: [
      {
        id: 'prompt',
        label: 'Post Topic or Key Message',
        type: 'textarea',
        placeholder: 'Share the announcement, lesson, or insight you want to publish...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'platform',
        label: 'Platform',
        type: 'select',
        defaultValue: 'LinkedIn',
        options: [
          { label: 'LinkedIn', value: 'LinkedIn' },
          { label: 'X / Twitter', value: 'X / Twitter' },
          { label: 'Threads', value: 'Threads' },
          { label: 'Facebook', value: 'Facebook' },
        ],
      },
      {
        id: 'goal',
        label: 'Post Objective',
        type: 'select',
        defaultValue: 'Thought Leadership',
        options: [
          { label: 'Thought Leadership', value: 'Thought Leadership' },
          { label: 'Product Launch', value: 'Product Launch' },
          { label: 'Community Discussion', value: 'Community Discussion' },
        ],
      },
      toneField('Conversational'),
    ],
  },
  {
    id: 'youtube-description',
    name: 'YouTube Description Generator',
    category: 'social',
    shortDescription: 'Generate structured, search-ready YouTube video descriptions and chapter blocks.',
    apiRoute: '/api/ai/generate',
    iconName: 'PlaySquare',
    systemInstruction:
      'You are a YouTube growth editor. Write a high-retention video description with an above-the-fold summary, chapter placeholder timestamps, and search keywords.',
    outputLabel: 'YouTube Description',
    fields: [
      {
        id: 'prompt',
        label: 'Video Summary & Key Topics Covered',
        type: 'textarea',
        placeholder: 'Outline what viewers learn in the video and any tools/links to mention...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'videoTitle',
        label: 'Working Video Title',
        type: 'text',
        placeholder: 'e.g., Building a Full-Stack TypeScript API in 20 Minutes',
        defaultValue: '',
      },
      {
        id: 'keywords',
        label: 'SEO Keywords',
        type: 'text',
        placeholder: 'typescript, node api, full stack tutorial',
        defaultValue: '',
      },
      {
        id: 'includeChapters',
        label: 'Include timestamp chapter outline',
        type: 'toggle',
        defaultValue: true,
      },
    ],
  },
  {
    id: 'youtube-title',
    name: 'YouTube Title Generator',
    category: 'social',
    shortDescription: 'Generate clickable, accurate YouTube titles without cheap clickbait.',
    apiRoute: '/api/ai/generate',
    iconName: 'Type',
    systemInstruction:
      'You are a YouTube packaging specialist. Generate crisp, high-CTR yet honest video titles under 65 characters each.',
    outputLabel: 'Title Ideas',
    fields: [
      {
        id: 'prompt',
        label: 'Video Concept & Core Payoff',
        type: 'textarea',
        placeholder: 'What is the video about and why will viewers click?',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'style',
        label: 'Title Framing',
        type: 'select',
        defaultValue: 'How-To / Educational',
        options: [
          { label: 'How-To / Educational', value: 'How-To / Educational' },
          { label: 'Curiosity Gap', value: 'Curiosity Gap' },
          { label: 'Breakdown / Case Study', value: 'Breakdown / Case Study' },
        ],
      },
      {
        id: 'count',
        label: 'Variations',
        type: 'select',
        defaultValue: '8 titles',
        options: [
          { label: '5 titles', value: '5 titles' },
          { label: '8 titles', value: '8 titles' },
          { label: '12 titles', value: '12 titles' },
        ],
      },
    ],
  },
  {
    id: 'hashtag-generator',
    name: 'Hashtag Generator',
    category: 'social',
    shortDescription: 'Curate balanced niche and discovery hashtags for social posts.',
    apiRoute: '/api/ai/generate',
    iconName: 'Hash',
    systemInstruction:
      'You are a social discovery specialist. Group relevant hashtags cleanly into Broad, Niche, and Community buckets with zero spam tags.',
    outputLabel: 'Hashtag Sets',
    fields: [
      {
        id: 'prompt',
        label: 'Post Topic or Niche',
        type: 'textarea',
        placeholder: 'Describe your post topic, industry, and target audience...',
        required: true,
        defaultValue: '',
        rows: 3,
      },
      {
        id: 'platform',
        label: 'Platform',
        type: 'select',
        defaultValue: 'Instagram',
        options: [
          { label: 'Instagram', value: 'Instagram' },
          { label: 'LinkedIn', value: 'LinkedIn' },
          { label: 'TikTok', value: 'TikTok' },
          { label: 'YouTube', value: 'YouTube' },
        ],
      },
      {
        id: 'count',
        label: 'Hashtag Count',
        type: 'select',
        defaultValue: '15 hashtags',
        options: [
          { label: '10 hashtags', value: '10 hashtags' },
          { label: '15 hashtags', value: '15 hashtags' },
          { label: '25 hashtags', value: '25 hashtags' },
        ],
      },
    ],
  },
  {
    id: 'video-script',
    name: 'Video Script Generator',
    category: 'social',
    shortDescription: 'Draft spoken scripts with hook, pacing beats, visual cues, and outro CTA.',
    apiRoute: '/api/ai/generate',
    iconName: 'Clapperboard',
    systemInstruction:
      'You are a video scriptwriter. Format the script cleanly with [VISUAL] cues and natural spoken narration timed to the target length.',
    outputLabel: 'Video Script',
    fields: [
      {
        id: 'prompt',
        label: 'Video Topic & Key Beats',
        type: 'textarea',
        placeholder: 'What should the speaker cover from opening hook to closing CTA?',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'duration',
        label: 'Target Duration',
        type: 'select',
        defaultValue: '60 seconds (Short / Reel)',
        options: [
          { label: '30 seconds', value: '30 seconds' },
          { label: '60 seconds (Short / Reel)', value: '60 seconds (Short / Reel)' },
          { label: '3 minutes (Explainer)', value: '3 minutes (Explainer)' },
          { label: '8 minutes (YouTube Deep Dive)', value: '8 minutes (YouTube Deep Dive)' },
        ],
      },
      toneField('Conversational'),
    ],
  },
  {
    id: 'ad-copy',
    name: 'Advertisement Copy Generator',
    category: 'social',
    shortDescription: 'Produce high-converting ad headlines and primary copy using proven frameworks.',
    apiRoute: '/api/ai/generate',
    iconName: 'Megaphone',
    systemInstruction:
      'You are a direct-response performance copywriter. Deliver 3 structured ad variations matching the selected platform and copywriting framework.',
    outputLabel: 'Ad Copy Variations',
    fields: [
      {
        id: 'prompt',
        label: 'Product, Offer & Target Audience',
        type: 'textarea',
        placeholder: 'Describe your product, main benefit, offer, and ideal buyer...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'adPlatform',
        label: 'Ad Channel',
        type: 'select',
        defaultValue: 'Meta / Instagram',
        options: [
          { label: 'Meta / Instagram', value: 'Meta / Instagram' },
          { label: 'Google Search Ads', value: 'Google Search Ads' },
          { label: 'LinkedIn Sponsored', value: 'LinkedIn Sponsored' },
        ],
      },
      {
        id: 'framework',
        label: 'Copy Framework',
        type: 'select',
        defaultValue: 'PAS (Problem-Agitate-Solve)',
        options: [
          { label: 'PAS (Problem-Agitate-Solve)', value: 'PAS (Problem-Agitate-Solve)' },
          { label: 'AIDA (Attention-Interest-Desire-Action)', value: 'AIDA' },
          { label: 'Direct Benefit', value: 'Direct Benefit' },
        ],
      },
      toneField('Persuasive'),
    ],
  },
  {
    id: 'content-ideas',
    name: 'Content Ideas Generator',
    category: 'social',
    shortDescription: 'Brainstorm actionable content angles, hooks, and formats for your niche.',
    apiRoute: '/api/ai/generate',
    iconName: 'Lightbulb',
    systemInstruction:
      'You are an editorial strategist. Return concrete content concepts with working titles, format suggestions, and why each resonates with the target audience.',
    outputLabel: 'Content Ideas',
    fields: [
      {
        id: 'prompt',
        label: 'Niche, Audience & Content Goals',
        type: 'textarea',
        placeholder: 'Describe your domain, audience pain points, and themes...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'channelFocus',
        label: 'Channel Focus',
        type: 'select',
        defaultValue: 'Multi-Channel Mix',
        options: [
          { label: 'Multi-Channel Mix', value: 'Multi-Channel Mix' },
          { label: 'Short-Form Video', value: 'Short-Form Video' },
          { label: 'Blog & Newsletter', value: 'Blog & Newsletter' },
          { label: 'LinkedIn & X', value: 'LinkedIn & X' },
        ],
      },
      {
        id: 'ideaCount',
        label: 'Number of Ideas',
        type: 'select',
        defaultValue: '8 ideas',
        options: [
          { label: '5 ideas', value: '5 ideas' },
          { label: '8 ideas', value: '8 ideas' },
          { label: '12 ideas', value: '12 ideas' },
        ],
      },
    ],
  },

  // C. Business & Productivity Tools (18-25)
  {
    id: 'email-writer',
    name: 'Professional Email Writer',
    category: 'productivity',
    shortDescription: 'Compose crisp, clear business emails with subject lines and clear asks.',
    featured: true,
    apiRoute: '/api/ai/generate',
    iconName: 'Mail',
    systemInstruction:
      'You are an executive communications advisor. Write a polite, direct business email including 2 subject line options and a clear closing call to action.',
    outputLabel: 'Email Draft',
    fields: [
      {
        id: 'prompt',
        label: 'Email Purpose & Key Points',
        type: 'textarea',
        placeholder: 'Explain what you are requesting, proposing, or updating...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'recipient',
        label: 'Recipient Role',
        type: 'text',
        placeholder: 'e.g., VP of Engineering, Enterprise Client, Hiring Manager',
        defaultValue: '',
      },
      toneField('Professional'),
      languageField(),
    ],
  },
  {
    id: 'email-reply',
    name: 'Email Reply Generator',
    category: 'productivity',
    shortDescription: 'Draft thoughtful replies to incoming emails based on your desired outcome.',
    apiRoute: '/api/ai/generate',
    iconName: 'Reply',
    systemInstruction:
      'You are an executive assistant. Draft a clear, context-aware email reply directly addressing the sender’s points and reflecting the requested stance.',
    outputLabel: 'Email Reply',
    fields: [
      {
        id: 'prompt',
        label: 'Received Email Content',
        type: 'textarea',
        placeholder: 'Paste the email you received...',
        required: true,
        defaultValue: '',
        rows: 5,
      },
      {
        id: 'stance',
        label: 'Response Stance',
        type: 'select',
        defaultValue: 'Agree & Confirm Next Steps',
        options: [
          { label: 'Agree & Confirm Next Steps', value: 'Agree & Confirm Next Steps' },
          { label: 'Propose Alternative Timeline', value: 'Propose Alternative Timeline' },
          { label: 'Request Clarification', value: 'Request Clarification' },
          { label: 'Decline Politely', value: 'Decline Politely' },
        ],
      },
      {
        id: 'extraNotes',
        label: 'Specific Details to Mention',
        type: 'text',
        placeholder: 'e.g., Available Thursday after 2pm PST',
        defaultValue: '',
      },
      toneField('Professional'),
    ],
  },
  {
    id: 'resume-writer',
    name: 'Resume Writer',
    category: 'productivity',
    shortDescription: 'Transform raw experience notes into measurable, ATS-ready resume bullets.',
    apiRoute: '/api/ai/generate',
    iconName: 'FileUser',
    systemInstruction:
      'You are a technical career coach. Write crisp, impact-focused resume sections with strong action verbs and clear outcome structure without fabricating metrics.',
    outputLabel: 'Resume Section',
    fields: [
      {
        id: 'prompt',
        label: 'Experience Notes & Responsibilities',
        type: 'textarea',
        placeholder: 'Describe projects led, technologies used, and outcomes achieved...',
        required: true,
        defaultValue: '',
        rows: 5,
      },
      {
        id: 'targetRole',
        label: 'Target Job Title',
        type: 'text',
        placeholder: 'e.g., Senior Product Engineer',
        defaultValue: '',
      },
      {
        id: 'sectionType',
        label: 'Output Format',
        type: 'select',
        defaultValue: 'Experience Bullet Points',
        options: [
          { label: 'Experience Bullet Points', value: 'Experience Bullet Points' },
          { label: 'Professional Summary', value: 'Professional Summary' },
          { label: 'Summary + Experience Draft', value: 'Summary + Experience Draft' },
        ],
      },
    ],
  },
  {
    id: 'cover-letter',
    name: 'Cover Letter Generator',
    category: 'productivity',
    shortDescription: 'Draft tailored, authentic cover letters aligned to role requirements.',
    apiRoute: '/api/ai/generate',
    iconName: 'FileCheck',
    systemInstruction:
      'You are a career communications editor. Write a concise, authentic 3-to-4 paragraph cover letter linking the candidate background directly to the role.',
    outputLabel: 'Cover Letter',
    fields: [
      {
        id: 'prompt',
        label: 'Candidate Background & Role Requirements',
        type: 'textarea',
        placeholder: 'Summarize your relevant background and key points from the job description...',
        required: true,
        defaultValue: '',
        rows: 5,
      },
      {
        id: 'companyRole',
        label: 'Company & Role',
        type: 'text',
        placeholder: 'e.g., Staff Frontend Engineer at Northwind',
        defaultValue: '',
      },
      toneField('Professional'),
    ],
  },
  {
    id: 'meeting-summarizer',
    name: 'Meeting Notes Summarizer',
    category: 'productivity',
    shortDescription: 'Extract decisions, owners, open questions, and action items from transcripts.',
    apiRoute: '/api/ai/summarize',
    iconName: 'ClipboardList',
    systemInstruction:
      'You are an operations chief of staff. Convert raw meeting notes into structured Decisions Made, Action Items (with owners if named), and Open Questions.',
    outputLabel: 'Structured Meeting Brief',
    fields: [
      {
        id: 'prompt',
        label: 'Meeting Transcript or Rough Notes',
        type: 'textarea',
        placeholder: 'Paste raw meeting notes or transcript excerpts...',
        required: true,
        defaultValue: '',
        rows: 6,
      },
      {
        id: 'meetingType',
        label: 'Meeting Context',
        type: 'select',
        defaultValue: 'Product & Engineering Sync',
        options: [
          { label: 'Product & Engineering Sync', value: 'Product & Engineering Sync' },
          { label: 'Client Discovery Call', value: 'Client Discovery Call' },
          { label: 'Sprint Retrospective', value: 'Sprint Retrospective' },
          { label: 'Incident Postmortem', value: 'Incident Postmortem' },
        ],
      },
      {
        id: 'includeActionTable',
        label: 'Highlight action items and owners separately',
        type: 'toggle',
        defaultValue: true,
      },
    ],
  },
  {
    id: 'product-description',
    name: 'Product Description Generator',
    category: 'productivity',
    shortDescription: 'Write clear capability sheets and benefit-driven SaaS or technical descriptions.',
    apiRoute: '/api/ai/generate',
    iconName: 'Layers',
    systemInstruction:
      'You are a product marketing writer. Write clear, concrete product copy highlighting capabilities, ideal users, and measurable value without hype.',
    outputLabel: 'Product Copy',
    fields: [
      {
        id: 'prompt',
        label: 'Product Capabilities & Audience',
        type: 'textarea',
        placeholder: 'Describe what the product does, core specs, and who uses it...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'format',
        label: 'Copy Format',
        type: 'select',
        defaultValue: 'Feature Overview + Bullets',
        options: [
          { label: 'Feature Overview + Bullets', value: 'Feature Overview + Bullets' },
          { label: 'Landing Page Hero + Subcopy', value: 'Landing Page Hero + Subcopy' },
          { label: 'Technical Spec Sheet', value: 'Technical Spec Sheet' },
        ],
      },
      toneField('Professional'),
    ],
  },
  {
    id: 'business-name',
    name: 'Business Name Generator',
    category: 'productivity',
    shortDescription: 'Generate memorable company and product names with positioning rationale.',
    apiRoute: '/api/ai/generate',
    iconName: 'Briefcase',
    systemInstruction:
      'You are a brand naming strategist. Propose distinct, pronounceable business names grouped by naming angle with a one-line rationale for each.',
    outputLabel: 'Name Candidates',
    fields: [
      {
        id: 'prompt',
        label: 'What the Business Does & Brand Values',
        type: 'textarea',
        placeholder: 'Describe your product, customers, and personality...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'namingStyle',
        label: 'Naming Direction',
        type: 'select',
        defaultValue: 'Modern & Minimal',
        options: [
          { label: 'Modern & Minimal', value: 'Modern & Minimal' },
          { label: 'Descriptive & Clear', value: 'Descriptive & Clear' },
          { label: 'Metaphorical / Editorial', value: 'Metaphorical / Editorial' },
        ],
      },
      {
        id: 'count',
        label: 'Candidates',
        type: 'select',
        defaultValue: '10 names',
        options: [
          { label: '8 names', value: '8 names' },
          { label: '10 names', value: '10 names' },
          { label: '15 names', value: '15 names' },
        ],
      },
    ],
  },
  {
    id: 'presentation-outline',
    name: 'Presentation Outline Generator',
    category: 'productivity',
    shortDescription: 'Build slide-by-slide presentation decks with key talking points and visuals.',
    apiRoute: '/api/ai/generate',
    iconName: 'Presentation',
    systemInstruction:
      'You are a strategy consultant. Produce a slide-by-slide outline with clear slide titles, bullet takeaways, and suggested visual/chart cues.',
    outputLabel: 'Slide Deck Outline',
    fields: [
      {
        id: 'prompt',
        label: 'Presentation Topic & Key Objective',
        type: 'textarea',
        placeholder: 'What is the core narrative, audience, and decision you want?',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'slideCount',
        label: 'Target Slide Count',
        type: 'select',
        defaultValue: '10 slides',
        options: [
          { label: '6 slides (Lightning)', value: '6 slides' },
          { label: '10 slides (Standard)', value: '10 slides' },
          { label: '15 slides (Deep Dive)', value: '15 slides' },
        ],
      },
      toneField('Executive'),
    ],
  },

  // D. AI Utility Tools (26-30)
  {
    id: 'ai-translator',
    name: 'AI Translator',
    category: 'utilities',
    shortDescription: 'Translate text accurately across languages while preserving formatting and nuance.',
    featured: true,
    apiRoute: '/api/ai/translate',
    iconName: 'Languages',
    systemInstruction:
      'You are a professional native translator. Translate the user text accurately into the target language matching the requested register, preserving formatting.',
    outputLabel: 'Translation',
    fields: [
      {
        id: 'prompt',
        label: 'Source Text',
        type: 'textarea',
        placeholder: 'Enter text to translate...',
        required: true,
        defaultValue: '',
        rows: 5,
      },
      {
        id: 'sourceLanguage',
        label: 'Source Language',
        type: 'select',
        defaultValue: 'Auto-Detect',
        options: [
          { label: 'Auto-Detect', value: 'Auto-Detect' },
          ...LANGUAGE_OPTIONS,
        ],
      },
      {
        id: 'targetLanguage',
        label: 'Target Language',
        type: 'select',
        defaultValue: 'Spanish',
        options: [
          ...LANGUAGE_OPTIONS,
          { label: 'Korean', value: 'Korean' },
          { label: 'Mandarin Chinese', value: 'Mandarin Chinese' },
        ],
      },
      {
        id: 'register',
        label: 'Register',
        type: 'select',
        defaultValue: 'Natural / Idiomatic',
        options: [
          { label: 'Natural / Idiomatic', value: 'Natural / Idiomatic' },
          { label: 'Formal / Business', value: 'Formal / Business' },
          { label: 'Technical Documentation', value: 'Technical Documentation' },
        ],
      },
    ],
  },
  {
    id: 'ai-chat',
    name: 'AI Chat Assistant',
    category: 'utilities',
    shortDescription: 'Multi-turn conversational workspace with streaming Gemini responses and code formatting.',
    featured: true,
    apiRoute: '/api/ai/chat',
    isChatWorkspace: true,
    iconName: 'MessageSquare',
    systemInstruction:
      'You are Cairn AI Assistant, a clear, accurate engineering and writing partner.',
    outputLabel: 'Conversation',
    fields: [],
  },
  {
    id: 'ai-code',
    name: 'AI Code Assistant',
    category: 'utilities',
    shortDescription: 'Generate, explain, refactor, or write tests for code in major languages.',
    featured: true,
    apiRoute: '/api/ai/generate',
    iconName: 'Code2',
    systemInstruction:
      'You are a principal software engineer. Provide clean, idiomatic, production-safe code in Markdown code blocks along with concise technical explanation.',
    outputLabel: 'Code & Explanation',
    fields: [
      {
        id: 'prompt',
        label: 'Describe the Task or Paste Code',
        type: 'textarea',
        placeholder: 'Describe what to build, debug, refactor, or explain...',
        required: true,
        defaultValue: '',
        rows: 6,
      },
      {
        id: 'taskMode',
        label: 'Task Mode',
        type: 'select',
        defaultValue: 'Generate Code',
        options: [
          { label: 'Generate Code', value: 'Generate Code' },
          { label: 'Explain Code', value: 'Explain Code' },
          { label: 'Refactor & Optimize', value: 'Refactor & Optimize' },
          { label: 'Debug Issue', value: 'Debug Issue' },
          { label: 'Write Unit Tests', value: 'Write Unit Tests' },
        ],
      },
      {
        id: 'codeLanguage',
        label: 'Language / Stack',
        type: 'select',
        defaultValue: 'TypeScript',
        options: [
          { label: 'TypeScript', value: 'TypeScript' },
          { label: 'Python', value: 'Python' },
          { label: 'SQL', value: 'SQL' },
          { label: 'Go', value: 'Go' },
          { label: 'React / TSX', value: 'React / TSX' },
          { label: 'Bash', value: 'Bash' },
        ],
      },
    ],
  },
  {
    id: 'ai-prompt',
    name: 'AI Prompt Generator',
    category: 'utilities',
    shortDescription: 'Design structured, reusable AI system and user prompts for specific workflows.',
    apiRoute: '/api/ai/generate',
    iconName: 'Terminal',
    systemInstruction:
      'You are a prompt engineering architect. Output an optimized, structured prompt template (Role, Context, Constraints, Output Schema) ready to copy and reuse.',
    outputLabel: 'Optimized Prompt',
    fields: [
      {
        id: 'prompt',
        label: 'What should the AI prompt accomplish?',
        type: 'textarea',
        placeholder: 'Describe the desired task, inputs, edge cases, and output format...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'targetType',
        label: 'Prompt Category',
        type: 'select',
        defaultValue: 'Structured Analysis & Extraction',
        options: [
          { label: 'Structured Analysis & Extraction', value: 'Structured Analysis & Extraction' },
          { label: 'Coding & Technical Review', value: 'Coding & Technical Review' },
          { label: 'Editorial Writing', value: 'Editorial Writing' },
          { label: 'Visual Image Generation', value: 'Visual Image Generation' },
        ],
      },
      {
        id: 'includeSystem',
        label: 'Separate System Instruction and User Template',
        type: 'toggle',
        defaultValue: true,
      },
    ],
  },
  {
    id: 'pdf-summarizer',
    name: 'PDF Summarizer',
    category: 'utilities',
    shortDescription: 'Upload a PDF document and extract a structured summary via Gemini multimodal parsing.',
    apiRoute: '/api/ai/summarize',
    isPdfUpload: true,
    iconName: 'FileUp',
    systemInstruction:
      'You are a technical document analyst. Summarize the uploaded PDF document accurately into Executive Overview, Key Findings, and Notable Data Points or Action Items.',
    outputLabel: 'Document Summary',
    fields: [
      {
        id: 'file',
        label: 'PDF Document',
        type: 'file',
        required: true,
        defaultValue: '',
        helperText: 'Supports .pdf files up to 6 MB. Processed transiently in memory.',
      },
      {
        id: 'focus',
        label: 'Focus Instructions (Optional)',
        type: 'textarea',
        placeholder: 'e.g., Focus on financial risks, timeline commitments, or technical requirements...',
        defaultValue: '',
        rows: 3,
      },
      {
        id: 'summaryFormat',
        label: 'Summary Format',
        type: 'select',
        defaultValue: 'Structured Brief',
        options: [
          { label: 'Structured Brief', value: 'Structured Brief' },
          { label: 'Bullet Takeaways', value: 'Bullet Takeaways' },
          { label: 'Executive Abstract', value: 'Executive Abstract' },
        ],
      },
    ],
  },

  // E. AI Image Generation (31)
  {
    id: 'ai-image',
    name: 'AI Image Generator',
    category: 'image',
    shortDescription: 'Generate high-resolution visual concepts when an image-capable model is enabled.',
    featured: true,
    apiRoute: '/api/ai/image',
    requiresPaidImageKey: true,
    isImageTool: true,
    iconName: 'Image',
    systemInstruction: 'Generate an image matching the user prompt and aspect ratio.',
    outputLabel: 'Generated Image',
    fields: [
      {
        id: 'prompt',
        label: 'Image Prompt',
        type: 'textarea',
        placeholder: 'Describe the subject, lighting, composition, and visual style...',
        required: true,
        defaultValue: '',
        rows: 4,
      },
      {
        id: 'model',
        label: 'Model Selection',
        type: 'select',
        defaultValue: 'gemini-3.1-flash-lite-image',
        options: [
          {
            label: 'gemini-3.1-flash-lite-image (Image Output · Paid Key Required)',
            value: 'gemini-3.1-flash-lite-image',
          },
          {
            label: 'gemini-2.5-flash (Text Only — No Image Output)',
            value: 'gemini-2.5-flash',
          },
        ],
      },
      {
        id: 'aspectRatio',
        label: 'Aspect Ratio',
        type: 'select',
        defaultValue: '1:1',
        options: [
          { label: '1:1 (Square)', value: '1:1' },
          { label: '16:9 (Landscape)', value: '16:9' },
          { label: '4:3 (Standard)', value: '4:3' },
          { label: '3:4 (Portrait)', value: '3:4' },
          { label: '9:16 (Vertical)', value: '9:16' },
        ],
      },
      {
        id: 'stylePreset',
        label: 'Visual Style',
        type: 'select',
        defaultValue: 'Editorial Photography',
        options: [
          { label: 'Editorial Photography', value: 'Editorial Photography' },
          { label: 'Minimal Studio Product', value: 'Minimal Studio Product' },
          { label: 'Architectural Render', value: 'Architectural Render' },
          { label: 'Clean Isometric Illustration', value: 'Clean Isometric Illustration' },
        ],
      },
    ],
  },
];

export function getToolById(toolId: string): AiToolConfig | undefined {
  return AI_TOOLS.find((t) => t.id === toolId);
}

export function filterTools(
  category: 'all' | ToolCategoryId,
  searchQuery: string
): AiToolConfig[] {
  const q = searchQuery.trim().toLowerCase();
  return AI_TOOLS.filter((tool) => {
    if (category !== 'all' && tool.category !== category) return false;
    if (!q) return true;
    return (
      tool.name.toLowerCase().includes(q) ||
      tool.shortDescription.toLowerCase().includes(q) ||
      tool.category.toLowerCase().includes(q)
    );
  });
}

export function buildPromptFromToolInputs(
  tool: AiToolConfig,
  inputs: Record<string, string | boolean>
): string {
  const lines: string[] = [`Tool: ${tool.name}`];
  for (const field of tool.fields) {
    if (field.type === 'file') continue;
    const raw = inputs[field.id];
    if (raw === undefined || raw === '') continue;
    if (typeof raw === 'boolean') {
      lines.push(`${field.label}: ${raw ? 'Yes' : 'No'}`);
    } else {
      lines.push(`${field.label}:\n${String(raw).trim()}`);
    }
  }
  return lines.join('\n\n');
}

export const IMAGE_CAPABLE_MODELS = new Set<string>([
  'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-2.1',
  'gemini-3-pro-image',
]);

export function modelSupportsImageOutput(model: string): boolean {
  return IMAGE_CAPABLE_MODELS.has(model);
}
