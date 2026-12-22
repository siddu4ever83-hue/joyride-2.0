// Unified Multi-Provider AI Engine for Joyride Open.
// Supports ChatGPT Pro Skydive plus free/BYOK Gemini, Gemini Live, Claude,
// OpenAI API, DeepSeek, OpenRouter (:free models), Groq, Ollama & Offline Demo.

import { SAFETY_REGISTERED_ACTION_TYPES } from './safety.mjs';

export const PROVIDER_CATALOG = Object.freeze({
  gemini: {
    id: 'gemini',
    name: 'Google Gemini (Free API Tier)',
    shortName: 'Gemini',
    kind: 'gemini',
    requiresKey: true,
    supportsVision: true,
    defaultModel: 'gemini-3.5-flash-lite',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    presets: [
      'gemini-3.5-flash-lite',
      'gemini-flash-latest',
      'gemini-3.6-flash',
      'gemini-2.5-flash-lite',
      'gemini-3.8-flash',
    ],
    keyHint: 'Free AI Studio key from aistudio.google.com',
  },
  gemini_live: {
    id: 'gemini_live',
    name: 'Google Gemini Live (Realtime Voice)',
    shortName: 'Gemini Live',
    kind: 'gemini_live',
    requiresKey: true,
    supportsVision: true,
    defaultModel: 'models/gemini-4-live',
    baseUrl: 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    presets: [
      'models/gemini-4-live',
      'models/gemini-3.8-live',
      'models/gemini-3.1-flash-live-preview',
      'models/gemini-2.5-flash-native-audio-preview-12-2025',
    ],
    keyHint: 'Real-time WebSocket stream with Google AI Studio key',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter (Free & Paid Models)',
    shortName: 'OpenRouter',
    kind: 'openai_compat',
    requiresKey: true,
    supportsVision: true,
    defaultModel: 'openrouter/free',
    baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
    presets: [
      'openrouter/free',
      'nvidia/nemotron-3.5-super-vl:free',
      'google/gemma-4-26b-a4b-it:free',
      'google/gemma-4-31b-it:free',
      'anthropic/claude-sonnet-5-5',
    ],
    keyHint: 'Use `openrouter/free` auto-router or `:free` models via openrouter.ai',
  },
  claude: {
    id: 'claude',
    name: 'Anthropic Claude API',
    shortName: 'Claude',
    kind: 'anthropic',
    requiresKey: true,
    supportsVision: true,
    defaultModel: 'claude-haiku-5-5',
    baseUrl: 'https://api.anthropic.com/v1/messages',
    presets: [
      'claude-haiku-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-4-5-20251001',
    ],
    keyHint: 'Anthropic Console key (console.anthropic.com)',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI API (Pay-As-You-Go Key)',
    shortName: 'OpenAI API',
    kind: 'openai_compat',
    requiresKey: true,
    supportsVision: true,
    defaultModel: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    presets: [
      'gpt-4o-mini',
      'gpt-4.1-mini',
      'gpt-5-mini',
      'gpt-4o',
    ],
    keyHint: 'Standard OpenAI API key — no ChatGPT Pro subscription needed',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek API (AX-Tree Control)',
    shortName: 'DeepSeek',
    kind: 'openai_compat',
    requiresKey: true,
    supportsVision: false,
    defaultModel: 'deepseek-chat',
    baseUrl: 'https://api.deepseek.com/chat/completions',
    presets: [
      'deepseek-chat',
      'deepseek-reasoner',
    ],
    keyHint: 'DeepSeek key — controls apps via live UI Accessibility tree',
  },
  groq: {
    id: 'groq',
    name: 'Groq Cloud (Fast Free Tier)',
    shortName: 'Groq',
    kind: 'openai_compat',
    requiresKey: true,
    supportsVision: true,
    defaultModel: 'meta-llama/llama-4-scout-17b-16e-instruct',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    presets: [
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'meta-llama/llama-4-maverick-17b-128e-instruct',
      'llama-3.3-70b-versatile',
    ],
    keyHint: 'Fast inference free tier key from console.groq.com',
  },
  ollama: {
    id: 'ollama',
    name: 'Local Ollama / Custom Endpoint',
    shortName: 'Local Ollama',
    kind: 'openai_compat',
    requiresKey: false,
    supportsVision: true,
    defaultModel: 'qwen2.5vl:7b',
    baseUrl: 'http://127.0.0.1:11434/v1/chat/completions',
    presets: [
      'qwen2.5vl:7b',
      'qwen3-vl:4b',
      'llava:7b',
      'gemma3:4b',
    ],
    keyHint: '100% free & private local/LAN OpenAI-compatible server',
  },
  chatgpt_skydive: {
    id: 'chatgpt_skydive',
    name: 'ChatGPT Pro (Official Skydive WebRTC)',
    shortName: 'ChatGPT Pro',
    kind: 'chatgpt_skydive',
    requiresKey: false,
    supportsVision: true,
    defaultModel: 'skydive',
    baseUrl: 'https://chatgpt.com/realtime/sd',
    presets: ['skydive'],
    keyHint: 'Requires ChatGPT Pro account outside EU/UK/CH',
  },
  offline_demo: {
    id: 'offline_demo',
    name: 'Offline Demo & Instant Commands',
    shortName: 'Offline Demo',
    kind: 'offline',
    requiresKey: false,
    supportsVision: false,
    defaultModel: 'instant-local',
    baseUrl: '',
    presets: ['instant-local'],
    keyHint: 'Works with zero API key: open apps, scroll, back, home, draw',
  },
});

const NON_VISION_MODEL_HINTS = /(?:deepseek-chat|deepseek-reasoner|deepseek-r1|llama-3\.3|qwen3-coder|mixtral)/i;

export function providerMeta(id) {
  return PROVIDER_CATALOG[id] ?? PROVIDER_CATALOG.gemini;
}

export function providerSupportsVision(config) {
  const meta = providerMeta(config?.providerId);
  if (typeof config?.supportsVision === 'boolean') return config.supportsVision;
  if (!meta.supportsVision) return false;
  const model = String(config?.model || meta.defaultModel);
  if (NON_VISION_MODEL_HINTS.test(model)) return false;
  return true;
}

export const CONVERSATION_SYSTEM_PROMPT =
  'You are Johnny (జానీ), a fast, helpful bilingual Telugu-English AI voice assistant. Understand Telugu, English, and naturally mixed Telugu-English speech. Detect the language the user is speaking and reply in that same language. If the user mixes Telugu and English, reply naturally using the same mix. Use Telugu script for Telugu words, not Hindi or transliteration. Give clear, accurate, concise answers in plain text without markdown clutter.';

const DEVICE_INTENT_HINTS =
  /\b(?:screen|screenshot|display|wallpaper|icon|button|page|window|battery|notification|notifications|wifi|wi-fi|bluetooth|hotspot|brightness|volume|flashlight|torch|tap|click|press|touch|double[\s-]?tap|long[\s-]?press|swipe|scroll|drag|type|open|launch|start|close|install|uninstall|settings|camera|dial|call|message|msg|sms|whatsapp|instagram|youtube|chrome|gmail|telegram|play\s+|search\s+(?:on|in)\b|draw|circle|highlight|clear\s+ink|go\s+back|go\s+home|recents?|back\s+jao|home\s+jao|kholo|chalao|dabao|bhejo|dikhao\s+screen|kya\s+khula)\b/i;

const COMPLEX_REASONING_HINTS =
  /\b(?:explain|compare|analyze|analyse|derive|prove|debug|architect|design|difference\s+between|step[\s-]by[\s-]step|why\s+does|how\s+does|complexity|algorithm|code|write\s+a\s+(?:program|function|script|essay))\b/i;

// Telugu speech results arrive in Telugu script, so commands are mapped to the English forms the planner parses.
const SPOKEN_APPS = Object.freeze({
  YouTube: ['యూట్యూబ్', 'యుట్యూబ్', 'youtube', 'you tube'], WhatsApp: ['వాట్సాప్', 'వాట్సప్', 'వాట్సఅప్', 'whatsapp'],
  Instagram: ['ఇన్స్టాగ్రామ్', 'ఇంస్టాగ్రామ్', 'ఇన్స్టాగ్రాం', 'ఇంస్టాగ్రాం', 'ఇన్స్టా', 'ఇంస్టా', 'ఇన్స్టామ్', 'ఇన్స్టాం', 'instagram', 'insta', 'instam'],
  Facebook: ['ఫేస్బుక్', 'facebook'], Chrome: ['క్రోమ్', 'chrome'], Gmail: ['జీమెయిల్', 'జిమెయిల్', 'gmail'],
  Camera: ['కెమెరా', 'కెమేరా', 'camera'], Settings: ['సెట్టింగ్స్', 'సెట్టింగులు', 'settings'], Maps: ['మ్యాప్స్', 'maps'],
  Telegram: ['టెలిగ్రామ్', 'telegram'], Calculator: ['కాలిక్యులేటర్', 'క్యాలిక్యులేటర్', 'calculator'], Clock: ['క్లాక్', 'clock'],
  Calendar: ['క్యాలెండర్', 'calendar'], Photos: ['ఫోటోస్', 'photos'], 'Play Store': ['ప్లేస్టోర్', 'playstore', 'play store'],
  Spotify: ['స్పాటిఫై', 'spotify'],
});
const SPOKEN_WORDS = Object.freeze({
  OPEN: ['ఓపెన్', 'తెరువు', 'తెరవు', 'తెరవండి', 'తెరువండి', 'స్టార్ట్', 'open', 'start', 'launch', 'theruvu'],
  CLOSE: ['క్లోజ్', 'మూసేయ్', 'మూసెయ్', 'మూసెయ్యి', 'మూసేయి', 'మూసేయండి', 'ముసేయ్', 'close', 'exit', 'quit'],
  SCROLL: ['స్క్రోల్', 'స్క్రోలింగ్', 'స్క్రోలు', 'scroll', 'scrol', 'swipe', 'స్వైప్'],
  UP: ['పైకి', 'పైకు', 'అప్', 'up'], DOWN: ['కిందికి', 'కిందకి', 'కిందకు', 'క్రిందికి', 'డౌన్', 'down'],
  NEXT: ['నెక్స్ట్', 'తర్వాతి', 'next'], PREVIOUS: ['ప్రీవియస్', 'మునుపటి', 'previous'],
  BACK: ['వెనక్కి', 'వెనక్కు', 'బ్యాక్', 'back'], HOME: ['హోమ్', 'హోం', 'home'],
  REELS: ['రీల్స్', 'రీల్', 'reels', 'reel'], SHORTS: ['షార్ట్స్', 'షార్ట్', 'shorts', 'short'],
  // Words that carry no action of their own. "చెయ్" always refers to the word before it.
  FILLER: ['చేయండి', 'చెయ్యండి', 'చేయి', 'చెయ్యి', 'చెయ్', 'చేయ్', 'చేయు', 'చేసేయ్', 'చేసెయ్', 'చేసి', 'చేసాక', 'చేశాక', 'చేస్తూ', 'చెయి',
    'chey', 'cheyi', 'cheyyi', 'cheyandi', 'chesi', 'వెళ్ళు', 'వెళ్లు', 'వెళ్ళండి', 'వెళ్లండి', 'రా', 'go', 'to', 'యాప్', 'యాప్ని', 'app', 'the',
    'ని', 'ను', 'లో', 'కి', 'కు', 'స్క్రీన్', 'screen', 'తర్వాత', 'ఆ', 'ఈ', 'మరియు', 'and', 'then', 'ప్లీజ్', 'please', 'ఒకసారి', 'కొంచెం', 'ఇప్పుడు', 'దీన్ని', 'దీనిని', 'this', 'వీడియో', 'video'],
});
const SPOKEN_LOOKUP = new Map([
  ...Object.entries(SPOKEN_APPS).flatMap(([app, names]) => names.map(name => [name, { app }])),
  ...Object.entries(SPOKEN_WORDS).flatMap(([word, names]) => names.map(name => [name, { word }])),
]);
const SPOKEN_SUFFIX = /(?:ని|ను|లో|కి|కు|లోకి)$/u;
const CHEY = '(?:చేయండి|చెయ్యండి|చేయి|చెయ్యి|చెయ్|చేయ్|చేయు|చేసేయ్|చేసెయ్|చెయి|chey|cheyi|cheyyi|cheyandi)';
// A sentence ending in "చెయ్" is an instruction, never small talk.
const TELUGU_COMMAND_END = new RegExp(`(?:^|\\s)${CHEY}[\\s.!]*$`, 'iu');
const UNKNOWN_APP_RE = new RegExp(`^([a-z0-9][a-z0-9.+-]*(?: [a-z0-9][a-z0-9.+-]*){0,2}?)(?: (?:app|యాప్))?(?:ని|ను)? (open|ఓపెన్|close|క్లోజ్)(?: ${CHEY})?$`, 'iu');

function spokenToken(token) {
  return SPOKEN_LOOKUP.get(token) || SPOKEN_LOOKUP.get(token.replace(SPOKEN_SUFFIX, ''));
}

/** Understands commands made only of known words, in Telugu or English order. Returns null for anything else. */
function parseSpokenCommand(raw) {
  const text = raw.toLowerCase().replace(/\u200c/g, '').replace(/[,.!?]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/play store|ప్లే స్టోర్/g, 'playstore').replace(/you tube/g, 'youtube');
  const items = text.split(' ').map(spokenToken);
  if (!items.length || items.some(item => !item)) return null;
  const words = items.map(item => item.word);
  const up = words.includes('UP') || words.includes('PREVIOUS');
  const steps = [];
  let app = '';
  let waiting = '';
  let opened = '';
  let tab = '';
  const open = name => {
    if (opened !== name) steps.push(`open ${name}`);
    opened = name;
    app = '';
  };
  const openTab = () => {
    if (!tab) return;
    if (!opened) open(app || (tab === 'Reels' ? 'Instagram' : 'YouTube'));
    steps.push(`tap ${tab}`);
    tab = '';
  };
  for (const item of items) {
    if (item.app) {
      if (waiting === 'OPEN') open(item.app);
      else if (waiting === 'CLOSE') steps.push(`close app ${item.app}`);
      else app = item.app;
      waiting = '';
      continue;
    }
    switch (item.word) {
      case 'OPEN':
        if (app) open(app);
        else if (tab) openTab();
        else waiting = 'OPEN';
        break;
      case 'CLOSE':
        if (app) { steps.push(`close app ${app}`); app = ''; }
        else waiting = 'CLOSE';
        break;
      case 'REELS':
      case 'SHORTS':
        tab = item.word === 'REELS' ? 'Reels' : 'Shorts';
        if (waiting === 'OPEN') { openTab(); waiting = ''; }
        break;
      case 'SCROLL':
      case 'NEXT':
      case 'PREVIOUS':
        // "Reels scroll" on its own means the reels already on screen.
        if (tab && (opened || app)) openTab();
        tab = '';
        if (app) open(app);
        if (!/^scroll/.test(steps.at(-1) || '')) steps.push(up ? 'scroll up' : 'scroll down');
        break;
      case 'BACK': steps.push('press back'); break;
      case 'HOME': steps.push('press home'); break;
    }
  }
  if (waiting === 'CLOSE') steps.push('close app');
  if (tab && opened) openTab();
  if (waiting === 'OPEN' || app || !steps.length) return null;
  if (steps.length === 1 && /^press (?:back|home)$/.test(steps[0])) return steps[0].replace('press', 'go');
  return steps.join(' then ');
}

// The name is often repeated in front of the command.
const NAME_RE = /^\s*(?:(?:హే|హేయ్|హాయ్|hey|hi)\s+)?(?:జానీ|జాని|జాన్నీ|johnny|jaani|jani)(?=[\s,.!]|$)[\s,.!]*/iu;
const TELUGU_STOP_RE = /^(?:ఆపు|ఆపండి|ఆపేయ్|ఆగు|ఆగండి|స్టాప్|క్యాన్సిల్|చాలు)$/u;
const TELUGU_DEVICE_HINTS =
  /(?:ఓపెన్|తెరువు|తెరవ|స్క్రోల్|స్క్రీన్|క్లిక్|నొక్కు|నొక్కండి|బటన్|టైప్|మెసేజ్|కాల్\s+చె|కాల్\s+చే|వాట్సాప్|వాట్సప్|యూట్యూబ్|సెట్టింగ్|కెమెరా|వైఫై|బ్లూటూత్|వెనక్కి|ప్లే\s+చె|ప్లే\s+చే|సెర్చ్\s+చె|సెర్చ్\s+చే)/u;

/** Maps a spoken Telugu or mixed command to English. Anything that is not a simple command is returned unchanged. */
export function normalizeSpokenCommand(text) {
  const spoken = String(text || '').replace(NAME_RE, '').trim();
  const raw = spoken.normalize('NFC').replace(/\s+/g, ' ').replace(/[.!?।]+$/u, '').trim();
  if (!raw) return '';
  if (TELUGU_STOP_RE.test(raw)) return 'stop';
  const command = parseSpokenCommand(raw);
  if (command) return command;
  const other = UNKNOWN_APP_RE.exec(raw);
  if (other) return /open|ఓపెన్/iu.test(other[2]) ? `open ${other[1]}` : `close app ${other[1]}`;
  return spoken;
}

export function classifyTaskIntent(task, observation = {}) {
  const raw = String(task || '').trim();
  if (!raw) return 'device_task';
  if (observation?.step > 1 || observation?.lastError || observation?.forceDeviceMode) {
    return 'device_task';
  }
  const fast = tryInstantFastPlan(raw, observation);
  if (fast) return 'instant_action';
  if (!DEVICE_INTENT_HINTS.test(raw) && !TELUGU_DEVICE_HINTS.test(raw) && !TELUGU_COMMAND_END.test(raw)) return 'conversation';
  return 'device_task';
}

export function providerFormatElements(elements = []) {
  if (!Array.isArray(elements) || !elements.length) return '(no UI elements)';
  const useful = elements.filter(e => e.clickable || e.editable || e.scrollable || e.label || e.text || e.desc);
  return useful.slice(0, 45).map(e => {
    const flags = [
      e.clickable ? 'C' : '',
      e.editable ? 'E' : '',
      e.scrollable ? 'S' : '',
      e.focused ? 'F' : '',
    ].filter(Boolean).join('');
    const name = JSON.stringify(e.label || e.text || e.desc || '');
    return `#${e.id}[${e.role || 'V'}]${name}(${e.x},${e.y})${flags ? ' ' + flags : ''}`;
  }).join('\n');
}

export function providerSystemPrompt(screenWidth, screenHeight) {
  return [
    `You are Johnny (జానీ), a fast Android assistant. Screen coords: 0<=x<${screenWidth}, 0<=y<${screenHeight}.`,
    'Reply ONLY with one valid JSON object: {"label":"HUD","say":"short reply","done":false,"actions":[...]}',
    'Every item in "actions" MUST be an object with explicit string "type" from the canonical schema:',
    '- {"type":"tap_element","element":ID}',
    '- {"type":"tap","x":X,"y":Y} | {"type":"double_tap","x":X,"y":Y} | {"type":"long_press","x":X,"y":Y}',
    '- {"type":"type_element","element":ID,"text":"STRING"} | {"type":"type","text":"STRING"}',
    '- {"type":"swipe","from_x":X1,"from_y":Y1,"to_x":X2,"to_y":Y2} | {"type":"drag","from_x":X1,"from_y":Y1,"to_x":X2,"to_y":Y2}',
    '- {"type":"scroll","dy":400,"dx":0}',
    '- {"type":"key","key":"back"|"home"|"recents"|"enter"|"spotlight"}',
    '- {"type":"open_app","app":"Chrome"} | {"type":"close_app"}',
    '- {"type":"ink","xy":[x1,y1,x2,y2],"color":"blue"} | {"type":"ink_text","x":X,"y":Y,"text":"Label"} | {"type":"clear_ink"}',
    '- {"type":"wait","ms":400}',
    'Prefer tap_element/open_app. Never guess passwords/OTPs. Set done:true when finished or when no action is needed.',
    'The user may speak Telugu, English or a mix. Write "say" in the language of the goal, using Telugu script for Telugu.',
  ].join('\n');
}

function buildConversationMessages(task, conversationHistory = []) {
  const msgs = [];
  let charBudget = 2000;
  const recent = Array.isArray(conversationHistory) ? conversationHistory.slice(-6) : [];
  for (const turn of recent) {
    const role = turn?.role === 'assistant' || turn?.role === 'model' ? 'assistant' : 'user';
    const text = String(turn?.text || turn?.content || '').trim().slice(0, 280);
    if (!text || charBudget - text.length < 0) continue;
    charBudget -= text.length;
    msgs.push({ role, text });
  }
  msgs.push({ role: 'user', text: String(task || '').trim() });
  return msgs;
}

export function buildProviderUserText(observation) {
  const {
    task = '',
    step = 1,
    foregroundPackage = '',
    elements = [],
    history = [],
    screenWidth = 540,
    screenHeight = 1200,
    lastError = '',
  } = observation || {};
  const lines = [
    `Goal: ${task}`,
    `Step: ${step} | Screen: ${screenWidth}x${screenHeight} | Foreground app: ${foregroundPackage || 'unknown'}`,
  ];
  if (lastError) lines.push(`Previous action note: ${lastError}`);
  if (Array.isArray(history) && history.length) {
    lines.push('Recent steps:\n' + history.slice(-6).map((h, i) => `${i + 1}. ${h}`).join('\n'));
  }
  lines.push('Interactive Accessibility UI Elements:\n' + providerFormatElements(elements));
  return lines.join('\n\n');
}

function normalizedEndpoint(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '');
}

export function buildProviderRequest(config, observation) {
  const meta = providerMeta(config?.providerId);
  const model = String(config?.model || meta.defaultModel).trim() || meta.defaultModel;
  const rawKey = config?.apiKey;
  const apiKey = (rawKey == null || rawKey === 'null' || rawKey === 'undefined') ? '' : String(rawKey).trim();
  const isConversation = Boolean(observation?.conversation);
  const stream = Boolean(config?.stream);
  const useVision = !isConversation && Boolean(observation?.screenshotBase64) && providerSupportsVision({ ...config, model });
  const w = observation?.screenWidth || 540;
  const h = observation?.screenHeight || 1200;
  const system = isConversation ? CONVERSATION_SYSTEM_PROMPT : providerSystemPrompt(w, h);
  const taskText = String(observation?.task || '');
  const complexChat = isConversation && COMPLEX_REASONING_HINTS.test(taskText);
  const userText = isConversation ? taskText : buildProviderUserText(observation);

  if (meta.kind === 'offline' || meta.kind === 'chatgpt_skydive') {
    throw Error(`Provider "${meta.id}" does not use REST request building`);
  }

  if (meta.kind === 'gemini' || meta.kind === 'gemini_live') {
    const rawBase = normalizedEndpoint(config?.baseUrl || meta.baseUrl);
    const base = meta.kind === 'gemini_live' && (/^wss?:\/\//i.test(rawBase) || /BidiGenerateContent/i.test(rawBase))
      ? PROVIDER_CATALOG.gemini.baseUrl
      : rawBase;
    const rawSlug = model.startsWith('models/') ? model.slice(7) : model;
    const modelSlug = meta.kind === 'gemini_live' && /live|native-audio/i.test(rawSlug)
      ? PROVIDER_CATALOG.gemini.defaultModel
      : rawSlug;
    const url = stream
      ? `${base}/models/${encodeURIComponent(modelSlug)}:streamGenerateContent?alt=sse`
      : `${base}/models/${encodeURIComponent(modelSlug)}:generateContent`;

    const contents = isConversation
      ? buildConversationMessages(taskText, observation?.conversationHistory).map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.text }],
        }))
      : [{
          role: 'user',
          parts: [
            ...(useVision ? [{ inlineData: { mimeType: 'image/jpeg', data: observation.screenshotBase64 } }] : []),
            { text: userText },
          ],
        }];

    const generationConfig = {
      temperature: isConversation ? 0.3 : 0.1,
      maxOutputTokens: complexChat ? 4096 : 2048,
      ...(isConversation ? {} : { responseMimeType: 'application/json' }),
    };
    if (!complexChat) {
      if (/gemini-2\.5/i.test(modelSlug)) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      } else if (/gemini-[34]|flash-latest/i.test(modelSlug)) {
        generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
      }
    }
    return {
      url,
      method: 'POST',
      stream,
      conversation: isConversation,
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { 'x-goog-api-key': apiKey } : {}),
      },
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig,
      },
    };
  }

  if (meta.kind === 'anthropic') {
    const url = normalizedEndpoint(config?.baseUrl || meta.baseUrl);
    const messages = isConversation
      ? buildConversationMessages(taskText, observation?.conversationHistory).map(m => ({
          role: m.role,
          content: m.text,
        }))
      : [{
          role: 'user',
          content: [
            ...(useVision ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: observation.screenshotBase64 } }] : []),
            { type: 'text', text: userText },
          ],
        }];
    return {
      url,
      method: 'POST',
      stream,
      conversation: isConversation,
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      },
      body: {
        model,
        max_tokens: complexChat ? 4096 : 2048,
        ...(stream ? { stream: true } : {}),
        system,
        messages,
      },
    };
  }

  // Unified OpenAI-compatible path: OpenAI API, OpenRouter, DeepSeek, Groq, Ollama, Custom.
  const url = normalizedEndpoint(config?.baseUrl || meta.baseUrl);
  const messages = isConversation
    ? [
        { role: 'system', content: system },
        ...buildConversationMessages(taskText, observation?.conversationHistory).map(m => ({ role: m.role, content: m.text })),
      ]
    : [
        { role: 'system', content: system },
        {
          role: 'user',
          content: useVision
            ? [
                { type: 'text', text: userText },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${observation.screenshotBase64}`, detail: 'low' } },
              ]
            : userText,
        },
      ];

  const extraHeaders = meta.id === 'openrouter'
    ? { 'HTTP-Referer': 'https://github.com/xy-byt/joyride-2.0', 'X-Title': 'Joyride 2.0' }
    : {};

  const body = {
    model,
    messages,
    max_tokens: complexChat ? 4096 : 2048,
    ...(stream ? { stream: true } : {}),
    ...(model.includes('reasoner') ? {} : { temperature: isConversation ? 0.3 : 0.1 }),
  };

  if (!isConversation && ['openai', 'deepseek', 'groq'].includes(meta.id) && !model.includes('reasoner')) {
    body.response_format = { type: 'json_object' };
  }

  return {
    url,
    method: 'POST',
    stream,
    conversation: isConversation,
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey.length > 0 ? { Authorization: `Bearer ${apiKey}` } : {}),
      ...extraHeaders,
    },
    body,
  };
}

export function buildGeminiLiveSetup(config, screenWidth = 540, screenHeight = 1200) {
  const meta = providerMeta('gemini_live');
  const model = String(config?.model || meta.defaultModel).trim();
  const fullModel = model.startsWith('models/') ? model : `models/${model}`;
  return {
    url: normalizedEndpoint(config?.baseUrl || meta.baseUrl),
    headers: config?.apiKey ? { 'x-goog-api-key': String(config.apiKey).trim() } : {},
    setupMessage: {
      setup: {
        model: fullModel,
        generationConfig: {
          responseModalities: ['TEXT'],
          temperature: 0.2,
        },
        systemInstruction: {
          parts: [{ text: providerSystemPrompt(screenWidth, screenHeight) }],
        },
      },
    },
  };
}

export function extractStreamDelta(providerId, rawChunk) {
  const data = typeof rawChunk === 'string' ? JSON.parse(rawChunk) : rawChunk;
  if (!data || typeof data !== 'object') return '';
  const meta = providerMeta(providerId);
  if (meta.kind === 'gemini' || meta.kind === 'gemini_live') {
    const parts = data.candidates?.[0]?.content?.parts || [];
    return parts.filter(p => !p?.thought).map(p => p?.text).filter(Boolean).join('');
  }
  if (meta.kind === 'anthropic') {
    if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') {
      return String(data.delta.text || '');
    }
    return '';
  }
  const delta = data.choices?.[0]?.delta;
  if (typeof delta?.content === 'string') return delta.content;
  const msg = data.choices?.[0]?.message;
  if (typeof msg?.content === 'string') return msg.content;
  return '';
}

function extractTextFromRaw(providerId, rawPayload) {
  const data = typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload;
  if (!data || typeof data !== 'object') throw Error('Empty model response');
  if (typeof data.streamedText === 'string' && data.streamedText.trim()) return data.streamedText;
  if (data.error) {
    const msg = typeof data.error === 'string' ? data.error : data.error.message || JSON.stringify(data.error);
    throw Error(`Provider error: ${msg}`);
  }
  const meta = providerMeta(providerId);
  if (meta.kind === 'gemini' || meta.kind === 'gemini_live') {
    const candParts = data.candidates?.[0]?.content?.parts
      || data.serverContent?.modelTurn?.parts
      || [];
    const text = candParts.filter(p => !p?.thought).map(p => p?.text).filter(Boolean).join('\n')
      || data.serverContent?.outputTranscription?.text
      || '';
    if (text) return text;
    const reason = data.candidates?.[0]?.finishReason;
    throw Error(`Gemini returned no text (${reason || 'empty'})`);
  }
  if (meta.kind === 'anthropic') {
    const text = (data.content || []).filter(b => b?.type === 'text').map(b => b.text).join('\n');
    if (text) return text;
    throw Error('Claude returned empty content');
  }
  const msg = data.choices?.[0]?.message;
  if (typeof msg?.content === 'string' && msg.content.trim()) return msg.content;
  if (Array.isArray(msg?.content)) {
    const joined = msg.content.map(c => c?.text).filter(Boolean).join('\n');
    if (joined.trim()) return joined;
  }
  if (typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text;
  throw Error('Model response did not include assistant text');
}

export function extractJsonObject(rawText) {
  const cleaned = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  try {
    return JSON.parse(candidate);
  } catch {
    for (let i = 0; i < candidate.length; i++) {
      if (candidate[i] !== '{') continue;
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (let j = i; j < candidate.length; j++) {
        const ch = candidate[j];
        if (esc) { esc = false; continue; }
        if (ch === '\\' && inStr) { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (inStr) continue;
        if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) {
          try { return JSON.parse(candidate.slice(i, j + 1)); } catch { break; }
        }
      }
    }
    throw Error('Model did not return valid JSON');
  }
}

export function summarizePayloadStructure(payload) {
  if (payload === null) return 'null';
  if (Array.isArray(payload)) return `array(len=${payload.length})`;
  if (typeof payload !== 'object') return typeof payload;
  const fields = Object.keys(payload).slice(0, 10).map(k => {
    const v = payload[k];
    if (k === 'type') return `type:${v === undefined ? 'undefined' : JSON.stringify(String(v).slice(0, 32))}`;
    if (Array.isArray(v)) return `${k}:array(${v.length})`;
    if (v === null) return `${k}:null`;
    return `${k}:${typeof v}`;
  });
  return `{${fields.join(',')}}`;
}

function isFiniteNum(v) {
  return typeof v === 'number' ? Number.isFinite(v) : (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)));
}

export function validateActionSchema(action, index = 0, elements = []) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) {
    return {
      valid: false,
      errorCode: 'MALFORMED_ACTION',
      errorMessage: `Action #${index} must be a JSON object`,
      payloadSummary: summarizePayloadStructure(action),
    };
  }
  const type = typeof action.type === 'string' ? action.type.trim().toLowerCase() : '';
  if (!type) {
    return {
      valid: false,
      errorCode: 'MISSING_ACTION_TYPE',
      errorMessage: `Missing action type at actions[${index}]`,
      payloadSummary: summarizePayloadStructure(action),
    };
  }
  if (!SAFETY_REGISTERED_ACTION_TYPES.has(type)) {
    return {
      valid: false,
      errorCode: 'UNKNOWN_ACTION_TYPE',
      errorMessage: `Unknown action type "${type}" at actions[${index}]`,
      payloadSummary: summarizePayloadStructure(action),
    };
  }

  switch (type) {
    case 'tap':
    case 'click':
    case 'double_tap':
    case 'long_press':
    case 'right_click':
      if (!isFiniteNum(action.x) || !isFiniteNum(action.y)) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: `Action "${type}" requires numeric x and y`, payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'tap_element':
      if (!isFiniteNum(action.element)) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "tap_element" requires integer "element"', payloadSummary: summarizePayloadStructure(action) };
      }
      if (Array.isArray(elements) && elements.length && !elements.some(e => e.id === Number(action.element))) {
        return { valid: false, errorCode: 'INVALID_ACTION_TARGET', errorMessage: `Element #${action.element} does not exist on screen`, payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'type':
      if (typeof action.text !== 'string' || !action.text.length) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "type" requires non-empty "text"', payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'type_element':
      if (!isFiniteNum(action.element) || typeof action.text !== 'string' || !action.text.length) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "type_element" requires integer "element" and non-empty "text"', payloadSummary: summarizePayloadStructure(action) };
      }
      if (Array.isArray(elements) && elements.length && !elements.some(e => e.id === Number(action.element))) {
        return { valid: false, errorCode: 'INVALID_ACTION_TARGET', errorMessage: `Element #${action.element} does not exist on screen`, payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'swipe':
    case 'drag': {
      const fx = action.from_x ?? action.x1;
      const fy = action.from_y ?? action.y1;
      const tx = action.to_x ?? action.x2;
      const ty = action.to_y ?? action.y2;
      if (!isFiniteNum(fx) || !isFiniteNum(fy) || !isFiniteNum(tx) || !isFiniteNum(ty)) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: `Action "${type}" requires from_x, from_y, to_x, to_y`, payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    }
    case 'scroll':
      if ((action.dx != null && !isFiniteNum(action.dx)) || (action.dy != null && !isFiniteNum(action.dy))) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "scroll" dx/dy must be numeric', payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'key':
      if (typeof action.key !== 'string' || !action.key.trim()) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "key" requires key name string', payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'open_app':
      if (typeof action.app !== 'string' || !action.app.trim()) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "open_app" requires non-empty "app"', payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'ink':
      if ((!Array.isArray(action.xy) || action.xy.length < 2) && (!Array.isArray(action.points) || !action.points.length)) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "ink" requires "xy" coordinates or "points"', payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'ink_text':
      if (typeof action.text !== 'string' || !action.text.trim()) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "ink_text" requires non-empty "text"', payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'wait':
      if (action.ms != null && !isFiniteNum(action.ms)) {
        return { valid: false, errorCode: 'INVALID_ACTION_PARAMS', errorMessage: 'Action "wait" ms must be numeric', payloadSummary: summarizePayloadStructure(action) };
      }
      break;
    case 'close_app':
    case 'clear_ink':
    case 'done':
    case 'say':
      break;
  }
  return { valid: true, normalized: { ...action, type } };
}

export function validatePlanActions(plan, observation = {}) {
  if (!plan || typeof plan !== 'object') {
    return {
      valid: false,
      errorCode: 'MALFORMED_PLAN',
      errorMessage: 'Response JSON root must be an object',
      payloadSummary: summarizePayloadStructure(plan),
      actions: [],
    };
  }
  if (plan.actions != null && !Array.isArray(plan.actions)) {
    return {
      valid: false,
      errorCode: 'INVALID_ACTIONS_FIELD',
      errorMessage: '"actions" must be an array',
      payloadSummary: summarizePayloadStructure(plan),
      actions: [],
    };
  }
  const elements = observation?.elements || [];
  const rawList = Array.isArray(plan.actions) ? plan.actions.slice(0, 12) : [];
  const normalized = [];
  for (let i = 0; i < rawList.length; i++) {
    const check = validateActionSchema(rawList[i], i, elements);
    if (!check.valid) {
      return { ...check, actions: [] };
    }
    normalized.push(check.normalized);
  }
  return { valid: true, actions: normalized };
}

export function parseProviderResponse(providerId, rawPayload, options = {}) {
  const text = extractTextFromRaw(providerId, rawPayload);
  if (options?.conversation) {
    const clean = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    return {
      thought: '',
      label: clean.slice(0, 80),
      say: clean.slice(0, 1200),
      done: true,
      actions: [],
      valid: true,
    };
  }
  const obj = extractJsonObject(text);
  const actions = Array.isArray(obj.actions) ? obj.actions.slice(0, 12) : obj.actions;
  return {
    thought: typeof obj.thought === 'string' ? obj.thought.slice(0, 300) : '',
    label: typeof obj.label === 'string' ? obj.label.trim().slice(0, 120) : '',
    say: typeof obj.say === 'string' ? obj.say.trim().slice(0, 500) : '',
    done: Boolean(obj.done),
    continue: Boolean(obj.continue),
    actions,
    rawPlanKeys: summarizePayloadStructure(obj),
  };
}

const MULTI_STEP_HINTS = /\b(?:and|then|aur|phir|after|search|send|write|type|message|msg|call|find|order|check|tell|read|download|install|enable|disable|karo|bhejo|likho|banao|dikhao|me|mein|pe|par|into)\b|\bplay\s+(?!store\b|games\b)|[.,;?!&]/i;

export function tryInstantFastPlan(instruction, observation = {}) {
  const raw = String(instruction || '').trim();
  if (!raw) return null;
  const low = raw.toLowerCase();
  const w = observation.screenWidth || 540;
  const h = observation.screenHeight || 1200;
  const elements = observation.elements || [];

  if (/^(?:go\s+)?(?:back|piche)$/.test(low)) {
    return { label: 'Going back', say: '', done: true, actions: [{ type: 'key', key: 'back' }] };
  }
  if (/^(?:go\s+)?home$/.test(low)) {
    return { label: 'Going home', say: '', done: true, actions: [{ type: 'key', key: 'home' }] };
  }
  if (/^(?:show\s+)?recents?$/.test(low)) {
    return { label: 'Recents', say: '', done: true, actions: [{ type: 'key', key: 'recents' }] };
  }
  if (/^(?:scroll(?:\s+(down|up|left|right))?|scroll\s+karo|(?:niche|neeche)\s+scroll(?:\s+karo)?|upar\s+scroll(?:\s+karo)?)$/.test(low)) {
    let dir = 'down';
    if (/\b(?:up|upar)\b/.test(low)) dir = 'up';
    else if (/\bleft\b/.test(low)) dir = 'left';
    else if (/\bright\b/.test(low)) dir = 'right';
    const dy = dir === 'down' ? 420 : dir === 'up' ? -420 : 0;
    const dx = dir === 'right' ? 220 : dir === 'left' ? -220 : 0;
    return { label: `Scrolling ${dir}`, say: '', done: true, actions: [{ type: 'scroll', dx, dy }] };
  }
  const typeMatch = /^(?:type|write|enter)\s+(.+)$/i.exec(raw) || /^(.+?)\s+likho$/i.exec(raw);
  if (typeMatch && !/\b(?:and|then|aur|phir)\s+(?:press|tap|click|send|open|go)\b/i.test(typeMatch[1])) {
    const candidate = typeMatch[1].trim();
    const quoted = /^"([^"]*)"$|^'([^']*)'$/.exec(candidate);
    const text = (quoted ? (quoted[1] ?? quoted[2]) : candidate).trim();
    if (text) {
      const editable = elements.find(e => e.editable && e.focused) || elements.find(e => e.editable);
      const action = editable
        ? { type: 'type_element', element: editable.id, text }
        : { type: 'type', text };
      return {
        label: `Typing "${text.slice(0, 24)}"`,
        say: '',
        done: true,
        actions: [action],
      };
    }
  }
  if (/^(draw|circle|highlight)(?:\s+highlight)?$/.test(low)) {
    const cx = Math.floor(w / 2), cy = Math.floor(h / 2), r = Math.min(80, Math.floor(w / 5));
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const a = (Math.PI * 2 * i) / 16;
      pts.push(`${Math.round(cx + r * Math.cos(a))},${Math.round(cy + r * Math.sin(a))}`);
    }
    return {
      label: 'Drawing highlight',
      say: 'Highlighted the center.',
      done: true,
      actions: [
        { type: 'ink', tool: 'pen3', points: pts, color: 'blue' },
        { type: 'ink_text', x: Math.max(20, cx - 70), y: Math.max(80, cy + r + 16), text: 'Look here', color: 'white' },
      ],
    };
  }
  if (/^clear(?:\s+ink)?$/.test(low)) {
    return { label: 'Cleared', say: '', done: true, actions: [{ type: 'clear_ink' }] };
  }

  const openMatch = /^(?:open|launch|start)\s+(.+)$/i.exec(raw) || /^(.+?)\s+(?:kholo|chalao|open(?:\s+karo)?)$/i.exec(raw);
  if (openMatch && !MULTI_STEP_HINTS.test(openMatch[1])) {
    const app = openMatch[1].trim().replace(/^["']|["']$/g, '').replace(/\s+(?:app|only|please|now)$/gi, '');
    if (app && app.split(/\s+/).length <= 3) {
      return {
        label: `Opening ${app}`,
        say: `Opening ${app}.`,
        done: true,
        actions: [{ type: 'open_app', app }],
      };
    }
  }

  const tapMatch = /^(?:tap|click|press)\s+(.+)$/i.exec(raw);
  if (tapMatch && !MULTI_STEP_HINTS.test(tapMatch[1])) {
    const query = tapMatch[1].trim().toLowerCase();
    const hit = elements.find(e =>
      [e.label, e.text, e.desc].filter(Boolean).some(v => v.toLowerCase() === query || v.toLowerCase().includes(query))
    );
    if (hit) {
      return {
        label: `Tapping ${hit.label || hit.text || query}`,
        say: '',
        done: true,
        actions: [{ type: 'tap_element', element: hit.id }],
      };
    }
  }
  return null;
}

export function offlinePlan(instruction, observation = {}) {
  const raw = String(instruction || '').trim();
  const w = observation.screenWidth || 540;
  const h = observation.screenHeight || 1200;
  if (!raw) {
    return { label: 'Ready', say: 'Ask me to open an app, scroll, draw, or tap something.', done: true, actions: [] };
  }
  return tryInstantFastPlan(raw, observation) || {
    label: 'Offline Demo',
    say: 'Offline Demo supports open, type, scroll, back, home, tap, draw, clear, or connect Gemini/OpenRouter for full vision AI.',
    done: true,
    actions: [{ type: 'ink_text', x: Math.round(w * 0.12), y: Math.round(h * 0.25), text: 'Add Gemini / OpenRouter key in Menu for full AI!', color: 'blue' }],
  };
}

function clampCoord(v, limit) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(limit - 1, n));
}

export function resolveElementPoint(action, elements, frame) {
  if (action.element != null) {
    const el = (elements || []).find(e => e.id === Number(action.element));
    if (!el) throw Error(`Element #${action.element} not found on current screen`);
    return {
      x: clampCoord(el.x, frame.width),
      y: clampCoord(el.y, frame.height),
      label: el.label || el.text || el.desc || `#${el.id}`,
    };
  }
  return {
    x: clampCoord(action.x, frame.width),
    y: clampCoord(action.y, frame.height),
    label: '',
  };
}

function pointsToXy(rawPoints, w, h) {
  const out = [];
  if (Array.isArray(rawPoints)) {
    for (let i = 0; i < rawPoints.length; i++) {
      const p = rawPoints[i];
      if (typeof p === 'string') {
        const parts = p.split(',');
        if (parts.length >= 2) {
          out.push(clampCoord(parts[0], w), clampCoord(parts[1], h));
        }
      } else if (Array.isArray(p) && p.length >= 2) {
        out.push(clampCoord(p[0], w), clampCoord(p[1], h));
      } else if (typeof p === 'number' && i + 1 < rawPoints.length && typeof rawPoints[i + 1] === 'number') {
        out.push(clampCoord(p, w), clampCoord(rawPoints[++i], h));
      }
    }
  }
  return out;
}

// Translates model actions into a normalized execution list combining Skydive
// computer-use primitives and Android native app-launch/TTS commands.
export function planToAndroidSteps(plan, observation, safetyResult) {
  const w = observation?.screenWidth || 540;
  const h = observation?.screenHeight || 1200;
  const frame = { width: w, height: h };
  const elements = observation?.elements || [];
  const steps = [];

  if (plan.label) {
    steps.push({ kind: 'announce', text: plan.label });
  }
  if (safetyResult?.verdict === 'deny') {
    steps.push({ kind: 'announce', text: safetyResult.reason || 'Blocked for safety' });
    return { steps, done: true, say: safetyResult.reason || 'Blocked for safety', requiresConfirm: null };
  }

  for (const action of plan.actions || []) {
    const type = String(action?.type || '').toLowerCase();
    if (type === 'tap' || type === 'click' || type === 'tap_element') {
      const pt = resolveElementPoint(action, elements, frame);
      steps.push({ kind: 'click', x: pt.x, y: pt.y, button: 'left', count: 1 });
    } else if (type === 'double_tap') {
      const pt = resolveElementPoint(action, elements, frame);
      steps.push({ kind: 'click', x: pt.x, y: pt.y, button: 'left', count: 2 });
    } else if (type === 'long_press' || type === 'right_click') {
      const pt = resolveElementPoint(action, elements, frame);
      steps.push({ kind: 'click', x: pt.x, y: pt.y, button: 'right', count: 1 });
    } else if (type === 'type' || type === 'type_element') {
      if (action.element != null) {
        const pt = resolveElementPoint(action, elements, frame);
        steps.push({ kind: 'click', x: pt.x, y: pt.y, button: 'left', count: 1 });
        // Give WebView/IME hosts enough time to focus the input and start InputConnection before typing.
        steps.push({ kind: 'wait', ms: 360 });
      }
      steps.push({ kind: 'type_text', text: String(action.text || '') });
    } else if (type === 'swipe' || type === 'drag') {
      const fromX = clampCoord(action.from_x ?? action.x1 ?? w / 2, w);
      const fromY = clampCoord(action.from_y ?? action.y1 ?? h * 0.7, h);
      const toX = clampCoord(action.to_x ?? action.x2 ?? w / 2, w);
      const toY = clampCoord(action.to_y ?? action.y2 ?? h * 0.3, h);
      steps.push({ kind: 'drag', from_x: fromX, from_y: fromY, to_x: toX, to_y: toY });
    } else if (type === 'scroll') {
      const dx = Math.round(Number(action.dx || 0));
      const dy = Math.round(Number(action.dy ?? 380));
      steps.push({ kind: 'scroll', x: Math.floor(w / 2), y: Math.floor(h / 2), dx, dy });
    } else if (type === 'key') {
      steps.push({ kind: 'press_key', key: String(action.key || 'back') });
    } else if (type === 'open_app') {
      steps.push({ kind: 'open_app', app: String(action.app || '') });
    } else if (type === 'close_app') {
      steps.push({ kind: 'close_app', app: String(action.app || '') });
    } else if (type === 'ink') {
      const xy = Array.isArray(action.xy) ? action.xy.map((v, idx) => clampCoord(v, idx % 2 === 0 ? w : h)) : pointsToXy(action.points, w, h);
      if (xy.length >= 2) {
        steps.push({
          kind: 'ink',
          tool: action.tool || 'pen3',
          xy,
          color: action.color || 'blue',
          size: Number(action.size || 6),
        });
      }
    } else if (type === 'ink_text') {
      const tx = clampCoord(action.x ?? Math.round(w * 0.15), w);
      const ty = clampCoord(Math.max(120, Number(action.y ?? Math.round(h * 0.25))), h);
      steps.push({
        kind: 'ink_text',
        xy: [tx, ty],
        text: String(action.text || ''),
        color: action.color || 'white',
        size: Number(action.size || 24),
      });
    } else if (type === 'clear_ink') {
      steps.push({ kind: 'clear_ink' });
    } else if (type === 'wait') {
      const ms = Math.max(50, Math.min(5000, Math.round(Number(action.ms || 400))));
      steps.push({ kind: 'wait', ms });
    }
  }

  return {
    steps,
    done: Boolean(plan.done),
    say: plan.say || '',
    requiresConfirm: safetyResult?.verdict === 'confirm' ? safetyResult : null,
  };
}
