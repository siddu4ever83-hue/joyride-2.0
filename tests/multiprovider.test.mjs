import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { TASK_STATUS, createTaskState, guardActionExecution, kernelClassifyIntent, kernelListProviders, kernelPrepareStep, kernelProcessResponse, parseOrderedTaskSteps, verifyStepOutcome } from '../kernel/runtime/skydive/multi_host.mjs';
import { safetyAssessAction, safetyAssessPlan } from '../kernel/runtime/skydive/safety.mjs';
import { PROVIDER_CATALOG, extractStreamDelta, normalizeSpokenCommand, providerSupportsVision, summarizePayloadStructure, validatePlanActions } from '../kernel/runtime/skydive/providers.mjs';

const sampleElements = [
  { id: 1, role: 'Button', label: 'Settings', x: 270, y: 200, w: 120, h: 60, clickable: true },
  { id: 2, role: 'EditText', label: 'Search apps', x: 270, y: 360, w: 400, h: 70, editable: true, focused: true },
  { id: 3, role: 'Button', label: 'Send Payment', x: 400, y: 1050, w: 180, h: 70, clickable: true },
  { id: 4, role: 'EditText', label: 'Password', x: 270, y: 500, w: 400, h: 70, editable: true, focused: false, password: true },
];

const obs = {
  task: 'Open Chrome and search weather',
  step: 1,
  screenWidth: 540,
  screenHeight: 1200,
  foregroundPackage: 'com.android.launcher',
  screenshotBase64: '/9j/fakebase64',
  elements: sampleElements,
};

test('all major free/BYOK providers are registered cleanly', () => {
  const list = kernelListProviders();
  const ids = new Set(list.map(p => p.id));
  for (const id of ['gemini', 'gemini_live', 'claude', 'openai', 'deepseek', 'openrouter', 'groq', 'ollama', 'chatgpt_skydive', 'offline_demo']) {
    assert.ok(ids.has(id), `Expected provider ${id}`);
  }
  assert.equal(PROVIDER_CATALOG.ollama.requiresKey, false);
  assert.equal(PROVIDER_CATALOG.offline_demo.requiresKey, false);
  assert.equal(PROVIDER_CATALOG.gemini.defaultModel, 'gemini-3.5-flash-lite');
  assert.equal(PROVIDER_CATALOG.openrouter.defaultModel, 'openrouter/free');
});

test('Gemini Free API request encodes inlineData image and x-goog-api-key header', () => {
  const out = kernelPrepareStep({ providerId: 'gemini', apiKey: 'AIza-test' }, obs);
  assert.equal(out.mode, 'http');
  assert.ok(out.request.url.includes('gemini-3.5-flash-lite:generateContent'));
  const prefixed = kernelPrepareStep({ providerId: 'gemini', apiKey: 'AIza-test', model: 'models/gemini-flash-latest' }, obs);
  assert.ok(prefixed.request.url.includes('gemini-flash-latest:generateContent'));
  assert.ok(!prefixed.request.url.includes('models/models'));
  assert.equal(out.request.headers['x-goog-api-key'], 'AIza-test');
  const parts = out.request.body.contents[0].parts;
  assert.equal(parts[0].inlineData.mimeType, 'image/jpeg');
  assert.equal(parts[0].inlineData.data, '/9j/fakebase64');
  assert.ok(parts[1].text.includes('#1[Button]"Settings"'));
  assert.deepEqual(out.request.body.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' });
  assert.equal(out.request.body.generationConfig.maxOutputTokens, 2048);

  const v25 = kernelPrepareStep({ providerId: 'gemini', apiKey: 'AIza-test', model: 'gemini-2.5-flash-lite' }, obs);
  assert.deepEqual(v25.request.body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
});

test('Anthropic Claude request uses x-api-key, anthropic-version, and image block', () => {
  const out = kernelPrepareStep({ providerId: 'claude', apiKey: 'sk-ant-test' }, obs);
  assert.equal(out.request.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(out.request.headers['x-api-key'], 'sk-ant-test');
  assert.equal(out.request.headers['anthropic-version'], '2023-06-01');
  assert.equal(out.request.body.messages[0].content[0].type, 'image');
  assert.equal(out.request.body.messages[0].content[0].source.data, '/9j/fakebase64');
});

test('DeepSeek automatically switches to AX-tree text mode with zero image_url blocks', () => {
  assert.equal(providerSupportsVision({ providerId: 'deepseek', model: 'deepseek-chat' }), false);
  const out = kernelPrepareStep({ providerId: 'deepseek', apiKey: 'sk-ds-test' }, obs);
  assert.equal(out.visionEnabled, false);
  assert.equal(out.request.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(typeof out.request.body.messages[1].content, 'string');
  assert.ok(out.request.body.messages[1].content.includes('#3[Button]"Send Payment"'));
});

test('Instant fast path handles single-step open/back/scroll locally while routing multi-step to AI', () => {
  const instantOpen = kernelPrepareStep({ providerId: 'gemini', apiKey: 'AIza-test' }, { ...obs, task: 'open YouTube' });
  assert.equal(instantOpen.mode, 'steps');
  assert.deepEqual(instantOpen.result.steps[1], { kind: 'open_app', app: 'YouTube' });

  const multiStep = kernelPrepareStep({ providerId: 'gemini', apiKey: 'AIza-test' }, { ...obs, task: 'open YouTube and play lo-fi' });
  assert.equal(multiStep.mode, 'http');
});

test('OpenRouter free reasoning models automatically strip images while vision free models keep images', () => {
  const router = kernelPrepareStep({ providerId: 'openrouter', apiKey: 'sk-or', model: 'openrouter/free' }, obs);
  assert.equal(router.visionEnabled, true);
  assert.ok(Array.isArray(router.request.body.messages[1].content));

  const vl = kernelPrepareStep({ providerId: 'openrouter', apiKey: 'sk-or', model: 'nvidia/nemotron-3.5-super-vl:free' }, obs);
  assert.equal(vl.visionEnabled, true);
  assert.ok(Array.isArray(vl.request.body.messages[1].content));

  const r1 = kernelPrepareStep({ providerId: 'openrouter', apiKey: 'sk-or', model: 'deepseek/deepseek-r1:free' }, obs);
  assert.equal(r1.visionEnabled, false);
  assert.equal(typeof r1.request.body.messages[1].content, 'string');
});

test('Ollama works with no API key on loopback HTTP', () => {
  const out = kernelPrepareStep({ providerId: 'ollama', model: 'qwen3-vl:4b' }, obs);
  assert.equal(out.request.url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(out.request.headers.Authorization, undefined);
  assert.equal(out.request.body.model, 'qwen3-vl:4b');
});

test('Gemini Live returns WebSocket Bidi setup frame', () => {
  const out = kernelPrepareStep({ providerId: 'gemini_live', apiKey: 'AIza-live' }, obs);
  assert.equal(out.mode, 'gemini_live');
  assert.ok(out.live.url.startsWith('wss://generativelanguage.googleapis.com/ws/'));
  assert.equal(out.live.headers['x-goog-api-key'], 'AIza-live');
  assert.ok(out.live.setupMessage.setup.model.startsWith('models/'));
});

test('Response parser extracts fenced JSON and resolves #element taps and ink overlays', () => {
  const claudeRaw = {
    content: [{
      type: 'text',
      text: '```json\n{"label":"Opening Settings","say":"Opening Settings now.","done":false,"actions":[{"type":"tap_element","element":1},{"type":"ink_text","x":100,"y":200,"text":"Tap!"}]}\n```',
    }],
  };
  const out = kernelProcessResponse({ providerId: 'claude' }, claudeRaw, obs);
  assert.equal(out.done, false);
  assert.equal(out.say, 'Opening Settings now.');
  assert.equal(out.requiresConfirm, null);
  assert.deepEqual(out.steps[0], { kind: 'announce', text: 'Opening Settings' });
  assert.deepEqual(out.steps[1], { kind: 'click', x: 270, y: 200, button: 'left', count: 1 });
  assert.deepEqual(out.steps[2], { kind: 'ink_text', xy: [100, 200], text: 'Tap!', color: 'white', size: 24 });

  const withThink = kernelProcessResponse(
    { providerId: 'openrouter' },
    { choices: [{ message: { content: '<think>Consider {broken: json} first</think>{"label":"OK","done":true,"actions":[]}' } }] },
    obs,
  );
  assert.equal(withThink.label, 'OK');
  assert.equal(withThink.done, true);
});

test('SafetyGate demands confirmation before tapping Send/Pay/Delete buttons and blocks installer/password input', () => {
  const riskyPlan = kernelProcessResponse(
    { providerId: 'gemini', confirmations: true },
    { candidates: [{ content: { parts: [{ text: JSON.stringify({
      label: 'Sending payment',
      actions: [{ type: 'tap_element', element: 3 }],
    }) }] } }] },
    obs,
  );
  assert.equal(riskyPlan.requiresConfirm.verdict, 'confirm');
  assert.ok(riskyPlan.requiresConfirm.reason.includes('Send Payment'));

  const blockInstaller = safetyAssessPlan(
    [{ type: 'tap', x: 100, y: 200 }],
    { foregroundPackage: 'com.google.android.packageinstaller', elements: [] },
  );
  assert.equal(blockInstaller.verdict, 'deny');

  const blockPassword = safetyAssessAction(
    { type: 'type_element', element: 4, text: 'hunter2' },
    { elements: sampleElements },
  );
  assert.equal(blockPassword.verdict, 'deny');

  const blockShell = safetyAssessAction(
    { type: 'type', text: 'rm -rf / --no-preserve-root' },
    { elements: sampleElements },
  );
  assert.equal(blockShell.verdict, 'deny');
});

test('Offline Demo runs instant commands with zero API key', () => {
  const openStep = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obs, task: 'open Settings' });
  assert.equal(openStep.mode, 'steps');
  assert.deepEqual(openStep.result.steps[1], { kind: 'open_app', app: 'Settings' });

  const drawStep = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obs, task: 'draw highlight' });
  assert.equal(drawStep.mode, 'steps');
  const ink = drawStep.result.steps.find(s => s.kind === 'ink');
  assert.ok(ink);
  assert.ok(Array.isArray(ink.xy) && ink.xy.length >= 4 && ink.xy.length % 2 === 0);
});

test('QuickJS concat loader yields undefined and executes multiCall via deliverResult in bare sandbox', () => {
  // Verify MultiProviderSession.kt concat transformation evaluates to undefined (so QuickJs.evaluate<Unit>
  // never throws "No such type converter to convert 'com.dokar.quickjs.binding.JsObject' to 'kotlin.Unit'").
  const combined = ['safety', 'providers', 'multi_host'].map(name => {
    const src = readFileSync(new URL(`../kernel/runtime/skydive/${name}.mjs`, import.meta.url), 'utf8');
    return src.split('\n').filter(line => !line.startsWith('import ')).map(line => line.replace(/^export /, '')).join('\n');
  }).join('\n') + '\nvoid 0;';

  let delivered = null;
  const sandbox = Object.create(null);
  sandbox.globalThis = sandbox;
  sandbox.deliverResult = (s) => { delivered = s; };

  const initResult = vm.runInNewContext(combined, sandbox);
  assert.strictEqual(initResult, undefined);

  const listResult = vm.runInNewContext('deliverResult(globalThis.multiCall("listProviders", "{}"));\nvoid 0;', sandbox);
  assert.strictEqual(listResult, undefined);
  assert.equal(typeof delivered, 'string');
  const parsedList = JSON.parse(delivered);
  assert.equal(parsedList.length, 10);

  const payload = JSON.stringify({ config: { providerId: 'offline_demo' }, observation: { ...obs, task: 'draw highlight' } });
  const stepResult = vm.runInNewContext(`deliverResult(globalThis.multiCall("prepareStep", ${JSON.stringify(payload)}));\nvoid 0;`, sandbox);
  assert.strictEqual(stepResult, undefined);
  const parsedStep = JSON.parse(delivered);
  assert.equal(parsedStep.mode, 'steps');
  assert.ok(parsedStep.result.steps.some(s => s.kind === 'ink'));
});

test('Conversation short-path skips vision/planning overhead and streams plain text across consecutive turns', () => {
  const simpleIntent = kernelClassifyIntent({ providerId: 'gemini', apiKey: 'AIza-test' }, { step: 1, task: 'hello how are you?' });
  assert.equal(simpleIntent.intent, 'conversation');
  assert.equal(simpleIntent.needsScreenContext, false);
  assert.equal(simpleIntent.visionEnabled, false);

  const prep = kernelPrepareStep(
    { providerId: 'gemini', apiKey: 'AIza-test', stream: true },
    {
      step: 1,
      task: 'And when was he born?',
      conversationHistory: [
        { role: 'user', text: 'Who created Python?' },
        { role: 'assistant', text: 'Guido van Rossum created Python.' },
      ],
    },
  );
  assert.equal(prep.mode, 'http');
  assert.equal(prep.conversation, true);
  assert.equal(prep.visionEnabled, false);
  assert.ok(prep.request.url.includes(':streamGenerateContent?alt=sse'));
  assert.equal(prep.request.body.generationConfig.responseMimeType, undefined);
  assert.equal(prep.request.body.contents.length, 3);
  assert.equal(prep.request.body.contents[0].role, 'user');
  assert.equal(prep.request.body.contents[1].role, 'model');

  // Complex reasoning preserves higher output token cap and does not force MINIMAL thinking degradation.
  const complex = kernelPrepareStep(
    { providerId: 'gemini', apiKey: 'AIza-test', model: 'gemini-3.8-flash', stream: true },
    { step: 1, task: 'Compare quick sort vs merge sort and derive their space complexity' },
  );
  assert.equal(complex.conversation, true);
  assert.equal(complex.request.body.generationConfig.maxOutputTokens, 4096);
  assert.equal(complex.request.body.generationConfig.thinkingConfig, undefined);

  assert.equal(extractStreamDelta('gemini', { candidates: [{ content: { parts: [{ text: 'Hello ' }] } }] }), 'Hello ');
  assert.equal(extractStreamDelta('openai', { choices: [{ delta: { content: 'world' } }] }), 'world');
  assert.equal(extractStreamDelta('claude', { type: 'content_block_delta', delta: { type: 'text_delta', text: '!' } }), '!');

  const parsedChat = kernelProcessResponse({ providerId: 'gemini' }, { streamedText: 'Hello there!' }, { conversation: true });
  assert.equal(parsedChat.valid, true);
  assert.equal(parsedChat.done, true);
  assert.deepEqual(parsedChat.steps, []);
  assert.equal(parsedChat.say, 'Hello there!');
});

test('Canonical schema rejects missing action type and unknown actions safely without silent execution', () => {
  // Missing action type: { x: 100, y: 200 }
  const missingType = kernelProcessResponse(
    { providerId: 'gemini' },
    { candidates: [{ content: { parts: [{ text: JSON.stringify({
      label: 'Tapping secret',
      actions: [{ x: 100, y: 200, text: 'super-secret-value-123456' }],
    }) }] } }] },
    obs,
  );
  assert.equal(missingType.valid, false);
  assert.equal(missingType.errorCode, 'MISSING_ACTION_TYPE');
  assert.deepEqual(missingType.steps, []);
  assert.equal(missingType.payloadSummary, '{x:number,y:number,text:string}');
  assert.ok(!missingType.payloadSummary.includes('super-secret-value'));
  assert.ok(missingType.repairInstruction.includes('MISSING_ACTION_TYPE'));

  // Unknown action type: { type: 'fly_to_mars' }
  const unknownType = kernelProcessResponse(
    { providerId: 'gemini' },
    { candidates: [{ content: { parts: [{ text: JSON.stringify({
      label: 'Invalid tool',
      actions: [{ type: 'fly_to_mars', target: 'mars' }],
    }) }] } }] },
    obs,
  );
  assert.equal(unknownType.valid, false);
  assert.equal(unknownType.errorCode, 'UNKNOWN_ACTION_TYPE');
  assert.deepEqual(unknownType.steps, []);

  // Safety gate also blocks unknown action types directly.
  const safetyUnknown = safetyAssessAction({ type: 'shell_exec', cmd: 'id' }, { elements: sampleElements });
  assert.equal(safetyUnknown.verdict, 'deny');
  assert.ok(safetyUnknown.reason.includes('Unknown action type'));

  // Missing element target rejected safely.
  const badTarget = validatePlanActions({ actions: [{ type: 'tap_element', element: 999 }] }, obs);
  assert.equal(badTarget.valid, false);
  assert.equal(badTarget.errorCode, 'INVALID_ACTION_TARGET');

  // Redacted structure never exposes string values.
  const summary = summarizePayloadStructure({ type: 'open_app', app: 'SecretApp', apiKey: 'AIzaSySecret123456' });
  assert.ok(!summary.includes('AIzaSySecret'));
  assert.ok(!summary.includes('SecretApp'));

  // Conversational answer inside device_task with zero actions terminates cleanly (no 12x loop).
  const zeroActionReply = kernelProcessResponse(
    { providerId: 'gemini' },
    { candidates: [{ content: { parts: [{ text: JSON.stringify({ label: 'Done', say: 'Here you go.', done: false, actions: [] }) }] } }] },
    obs,
  );
  assert.equal(zeroActionReply.valid, true);
  assert.equal(zeroActionReply.done, true);
});

test('Task orchestration A-G: state machine, guards, strict order, bounded retries, slow open, timeout & failed verification', () => {
  const launcherObs = {
    step: 1, screenWidth: 540, screenHeight: 1200,
    foregroundPackage: 'com.android.launcher',
    elements: [{ id: 1, role: 'Button', label: 'ChatGPT', x: 200, y: 300, clickable: true }],
  };
  const chatGptEmptyObs = {
    step: 2, screenWidth: 540, screenHeight: 1200,
    foregroundPackage: 'com.openai.chatgpt',
    elements: [
      { id: 10, role: 'EditText', label: 'Message', text: '', x: 240, y: 1050, editable: true, focused: true },
      { id: 11, role: 'ImageButton', label: 'Send', x: 490, y: 1050, clickable: true },
    ],
  };
  const chatGptTypedObs = {
    step: 3, screenWidth: 540, screenHeight: 1200,
    foregroundPackage: 'com.openai.chatgpt',
    elements: [
      { id: 10, role: 'EditText', label: 'Message', text: 'hello', x: 240, y: 1050, editable: true, focused: true },
      { id: 11, role: 'ImageButton', label: 'Send', x: 490, y: 1050, clickable: true },
    ],
  };
  const chatGptSentObs = {
    step: 3, screenWidth: 540, screenHeight: 1200,
    foregroundPackage: 'com.openai.chatgpt',
    elements: [
      { id: 10, role: 'EditText', label: 'Message', text: '', x: 240, y: 1050, editable: true, focused: true },
      { id: 11, role: 'ImageButton', label: 'Send', x: 490, y: 1050, clickable: true },
    ],
  };

  // A. Open ChatGPT only (strips "only", stops immediately on COMPLETED, refuses duplicate & unrelated apps).
  const stateA = createTaskState('Open ChatGPT only', 'tsk_A');
  assert.equal(stateA.total_steps, 1);
  assert.equal(stateA.target_app, 'ChatGPT');
  assert.equal(stateA.execution_status, TASK_STATUS.PENDING);
  const prepA = kernelPrepareStep({ providerId: 'gemini' }, { ...launcherObs, taskState: stateA });
  assert.equal(prepA.mode, 'steps');
  assert.equal(prepA.result.steps[1].app, 'ChatGPT');
  assert.equal(stateA.execution_status, TASK_STATUS.RUNNING);
  const verA = verifyStepOutcome(stateA, prepA.action, { ok: true, launchedPackage: 'com.openai.chatgpt' }, launcherObs, chatGptEmptyObs);
  assert.equal(verA.verified, true);
  assert.equal(verA.taskDone, true);
  assert.equal(stateA.execution_status, TASK_STATUS.COMPLETED);
  // Cannot re-execute completed step or task.
  assert.equal(guardActionExecution(stateA, { type: 'open_app', app: 'ChatGPT' }, chatGptEmptyObs).allowed, false);

  // B. Open ChatGPT and type "hello" (strictly 2 steps, never skips or reopens ChatGPT).
  const stateB = createTaskState('Open ChatGPT and type "hello"', 'tsk_B');
  assert.equal(stateB.total_steps, 2);
  const pB1 = kernelPrepareStep({ providerId: 'gemini' }, { ...launcherObs, taskState: stateB });
  verifyStepOutcome(stateB, pB1.action, { ok: true, launchedPackage: 'com.openai.chatgpt' }, launcherObs, chatGptEmptyObs);
  assert.equal(stateB.current_step, 2);
  // Unrelated app blocked by task boundary!
  const badSwitch = guardActionExecution(stateB, { type: 'open_app', app: 'Chrome' }, chatGptEmptyObs);
  assert.equal(badSwitch.allowed, false);
  assert.equal(badSwitch.code, 'BOUNDARY_VIOLATION');
  const pB2 = kernelPrepareStep({ providerId: 'gemini' }, { ...chatGptEmptyObs, taskState: stateB });
  const typedStep = pB2.result.steps.find(s => s.kind === 'type_text');
  assert.ok(typedStep);
  assert.equal(typedStep.text, 'hello');
  const verB2 = verifyStepOutcome(stateB, pB2.action, { ok: true, committed: true }, chatGptEmptyObs, chatGptTypedObs);
  assert.equal(verB2.verified, true);
  assert.equal(verB2.taskDone, true);
  assert.equal(stateB.execution_status, TASK_STATUS.COMPLETED);

  // C. 1. Open ChatGPT. 2. Type "hello". 3. Press Send. (strict 1->2->3 order).
  const parsedC = parseOrderedTaskSteps('1. Open ChatGPT.\n2. Type "hello".\n3. Press Send.');
  assert.deepEqual(parsedC.map(s => s.kind), ['open_app', 'type_text', 'send']);
  const stateC = createTaskState('1. Open ChatGPT. 2. Type "hello". 3. Press Send.', 'tsk_C');
  assert.equal(stateC.total_steps, 3);
  // Out-of-order type BEFORE open finishes is rejected cleanly.
  assert.equal(guardActionExecution(stateC, { type: 'type', text: 'hello' }, launcherObs).allowed, false);
  const pC1 = kernelPrepareStep({ providerId: 'gemini', confirmations: false }, { ...launcherObs, taskState: stateC });
  verifyStepOutcome(stateC, pC1.action, { ok: true, launchedPackage: 'com.openai.chatgpt' }, launcherObs, chatGptEmptyObs);
  const pC2 = kernelPrepareStep({ providerId: 'gemini', confirmations: false }, { ...chatGptEmptyObs, taskState: stateC });
  verifyStepOutcome(stateC, pC2.action, { ok: true, committed: true }, chatGptEmptyObs, chatGptTypedObs);
  const pC3 = kernelPrepareStep({ providerId: 'gemini', confirmations: false }, { ...chatGptTypedObs, taskState: stateC });
  assert.ok(pC3.result.steps.some(s => s.kind === 'click'));
  const verC3 = verifyStepOutcome(stateC, pC3.action, { ok: true, confirmedDispatched: true }, chatGptTypedObs, chatGptSentObs);
  assert.equal(verC3.verified, true);
  assert.equal(verC3.taskDone, true);
  assert.equal(stateC.execution_status, TASK_STATUS.COMPLETED);
  assert.equal(stateC.executed_action_ids.length, 3);

  // D. Repeat the same task twice (2nd task skips reopening already-open ChatGPT cleanly even at step 1).
  const stateD2 = createTaskState('Open ChatGPT', 'tsk_D2');
  const pD2 = kernelPrepareStep({ providerId: 'gemini' }, { ...chatGptEmptyObs, step: 1, task: 'Open ChatGPT', taskState: stateD2 });
  assert.equal(pD2.guarded, true);
  assert.equal(pD2.alreadySatisfied, true);
  const verD2 = verifyStepOutcome(stateD2, pD2.action, { ok: true, alreadySatisfied: true }, chatGptEmptyObs, chatGptEmptyObs);
  assert.equal(verD2.taskDone, true);
  assert.equal(stateD2.execution_status, TASK_STATUS.COMPLETED);

  // E. Simulate slow app opening: app not yet foreground after 1st check -> retries bounded (<=2), then opens on retry 1 cleanly!
  const stateE = createTaskState('Open ChatGPT and type "hello"', 'tsk_E');
  const pE1 = kernelPrepareStep({ providerId: 'gemini' }, { ...launcherObs, taskState: stateE });
  const slowMiss = verifyStepOutcome(stateE, pE1.action, { ok: false, timedOut: true, launchedPackage: 'com.openai.chatgpt', message: 'ChatGPT timed out opening' }, launcherObs, launcherObs);
  assert.equal(slowMiss.verified, false);
  assert.equal(slowMiss.canRetry, true);
  assert.equal(stateE.retry_count, 1);
  assert.equal(stateE.current_step, 1); // Stays cleanly on step 1, NEVER jumps to typing on launcher!
  const pE1Retry = kernelPrepareStep({ providerId: 'gemini' }, { ...launcherObs, taskState: stateE });
  const slowHit = verifyStepOutcome(stateE, pE1Retry.action, { ok: true, launchedPackage: 'com.openai.chatgpt' }, launcherObs, chatGptEmptyObs);
  assert.equal(slowHit.verified, true);
  assert.equal(stateE.current_step, 2);

  // F. Action timeout simulation: Send timeout NEVER retries blindly; non-send bounded max 2 retries -> FAILED.
  const stateF = createTaskState('1. Open ChatGPT. 2. Type "hello". 3. Press Send.', 'tsk_F');
  const pf1 = kernelPrepareStep({ providerId: 'gemini', confirmations: false }, { ...launcherObs, taskState: stateF });
  verifyStepOutcome(stateF, pf1.action, { ok: true, launchedPackage: 'com.openai.chatgpt' }, launcherObs, chatGptEmptyObs);
  const pf2 = kernelPrepareStep({ providerId: 'gemini', confirmations: false }, { ...chatGptEmptyObs, taskState: stateF });
  verifyStepOutcome(stateF, pf2.action, { ok: true, committed: true }, chatGptEmptyObs, chatGptTypedObs);
  const pf3 = kernelPrepareStep({ providerId: 'gemini', confirmations: false }, { ...chatGptTypedObs, taskState: stateF });
  const sendTimeout = verifyStepOutcome(stateF, pf3.action, { ok: false, timedOut: true, message: 'Click timed out' }, chatGptTypedObs, chatGptTypedObs);
  assert.equal(sendTimeout.verified, false);
  assert.equal(sendTimeout.canRetry, false);
  assert.equal(stateF.execution_status, TASK_STATUS.FAILED);

  // G. Failed UI verification (text missing from visible editable box) retries at most 2 times then stops FAILED.
  const stateG = createTaskState('Open ChatGPT and type "hello"', 'tsk_G');
  const pg1 = kernelPrepareStep({ providerId: 'gemini' }, { ...launcherObs, taskState: stateG });
  verifyStepOutcome(stateG, pg1.action, { ok: true, launchedPackage: 'com.openai.chatgpt' }, launcherObs, chatGptEmptyObs);
  for (let attempt = 0; attempt < 3; attempt++) {
    const pg2 = kernelPrepareStep({ providerId: 'gemini' }, { ...chatGptEmptyObs, taskState: stateG });
    const verG = verifyStepOutcome(stateG, pg2.action, { ok: true, committed: true }, chatGptEmptyObs, chatGptEmptyObs);
    if (attempt < 2) {
      assert.equal(verG.canRetry, true);
      assert.equal(stateG.retry_count, attempt + 1);
    } else {
      assert.equal(verG.verified, false);
      assert.equal(verG.canRetry, false);
      assert.equal(stateG.execution_status, TASK_STATUS.FAILED);
    }
  }
  // Wrong app opened instead of ChatGPT fails verification cleanly without switching task target.
  const stateWrong = createTaskState('Open ChatGPT', 'tsk_G_wrong');
  for (let attempt = 0; attempt < 3; attempt++) {
    const pw = kernelPrepareStep({ providerId: 'gemini' }, { ...launcherObs, taskState: stateWrong });
    const vw = verifyStepOutcome(stateWrong, pw.action, { ok: true, launchedPackage: 'com.wrong.app' }, launcherObs, { foregroundPackage: 'com.wrong.app', elements: [] });
    if (attempt < 2) {
      assert.equal(vw.canRetry, true);
    } else {
      assert.equal(vw.verified, false);
      assert.equal(stateWrong.execution_status, TASK_STATUS.FAILED);
    }
  }
});

test('Offline Demo supports type, Hinglish commands, and SafetyGate blocks dangerous/password typing', () => {
  const obsEditable = {
    foregroundPackage: 'com.whatsapp',
    screenWidth: 1080,
    screenHeight: 2400,
    elements: [{ id: 5, editable: true, focused: true, text: '', hint: 'Message' }],
  };
  const typed = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsEditable, task: 'type "hello world"' });
  assert.equal(typed.mode, 'steps');
  assert.equal(typed.result.steps.at(-1).kind, 'type_text');
  assert.equal(typed.result.steps.at(-1).text, 'hello world');

  const likho = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsEditable, task: 'namaste likho' });
  assert.equal(likho.result.steps.at(-1).kind, 'type_text');
  assert.equal(likho.result.steps.at(-1).text, 'namaste');

  const kholo = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsEditable, task: 'settings kholo' });
  assert.equal(kholo.result.steps.at(-1).kind, 'open_app');
  assert.equal(kholo.result.steps.at(-1).app, 'settings');

  const scrollKaro = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsEditable, task: 'scroll karo' });
  assert.equal(scrollKaro.result.steps.at(-1).kind, 'scroll');
  assert.ok(scrollKaro.result.steps.at(-1).dy > 0);

  const dangerous = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsEditable, task: 'type rm -rf /' });
  assert.equal(dangerous.result.steps.some(s => s.kind === 'type_text'), false);
  assert.match(dangerous.result.say, /Blocked/i);

  const suCmd = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsEditable, task: 'type su -c id' });
  assert.equal(suCmd.result.steps.some(s => s.kind === 'type_text'), false);

  const obsPassword = {
    foregroundPackage: 'com.android.settings',
    screenWidth: 1080,
    screenHeight: 2400,
    elements: [{ id: 1, role: 'PasswordField', label: 'Password field', text: '', desc: '', editable: true, focused: true, password: true }],
  };
  const pwdOut = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsPassword, task: 'type mysecret' });
  assert.equal(pwdOut.result.steps.some(s => s.kind === 'type_text'), false);
  assert.match(pwdOut.result.say, /sensitive|password/i);
});

test('Ollama omits Authorization header entirely when key is empty, blank, null, or undefined', () => {
  for (const apiKey of [undefined, null, '', '   ', 'null', 'undefined']) {
    const out = kernelPrepareStep({ providerId: 'ollama', model: 'qwen2.5vl:7b', apiKey }, obs);
    assert.equal(Object.hasOwn(out.request.headers, 'Authorization'), false);
  }
  const withKey = kernelPrepareStep({ providerId: 'ollama', model: 'qwen2.5vl:7b', apiKey: 'secret-token' }, obs);
  assert.equal(withKey.request.headers.Authorization, 'Bearer secret-token');
});

test('Gemini Live conversation uses HTTPS Gemini REST SSE instead of wss:// endpoint', () => {
  const conv = kernelPrepareStep(
    { providerId: 'gemini_live', apiKey: 'AIza-live', stream: true },
    { step: 1, task: 'hello how are you?' },
  );
  assert.equal(conv.mode, 'http');
  assert.equal(conv.conversation, true);
  assert.ok(conv.request.url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse'));
  assert.equal(conv.request.headers['x-goog-api-key'], 'AIza-live');

  const device = kernelPrepareStep({ providerId: 'gemini_live', apiKey: 'AIza-live' }, obs);
  assert.equal(device.mode, 'gemini_live');
  assert.ok(device.live.url.startsWith('wss://'));
});

test('Preparatory AI actions keep concrete type_text/send steps pending and verify >80 char clipped text', () => {
  const noBoxObs = {
    step: 2,
    screenWidth: 540,
    screenHeight: 1200,
    foregroundPackage: 'com.whatsapp',
    elements: [{ id: 7, role: 'TextView', label: 'Search chats', x: 240, y: 180, clickable: true }],
  };
  const state = createTaskState('Open WhatsApp and type "hello"', 'tsk_prep');
  const openStep = kernelPrepareStep({ providerId: 'gemini' }, { ...obs, taskState: state });
  assert.ok(openStep.taskState);
  verifyStepOutcome(openStep.taskState, openStep.action, { ok: true, launchedPackage: 'com.whatsapp' }, obs, noBoxObs);
  assert.equal(openStep.taskState.current_step, 2);

  // Step 2 has no editable field yet, so AI taps search/chat row first.
  const prep2 = kernelPrepareStep({ providerId: 'gemini' }, { ...noBoxObs, taskState: openStep.taskState });
  assert.equal(prep2.mode, 'http');
  const respTap = kernelProcessResponse(
    { providerId: 'gemini' },
    { candidates: [{ content: { parts: [{ text: JSON.stringify({ label: 'Opening chat', done: false, actions: [{ type: 'tap_element', element: 7 }] }) }] } }] },
    { ...noBoxObs, taskState: openStep.taskState },
  );
  assert.equal(respTap.valid, true);
  assert.ok(respTap.taskState);
  const vTap = verifyStepOutcome(respTap.taskState, respTap.action, { ok: true }, noBoxObs, noBoxObs);
  assert.equal(vTap.verified, true);
  assert.equal(vTap.stepPending, true);
  assert.equal(vTap.taskDone, false);
  assert.equal(respTap.taskState.execution_status, TASK_STATUS.PENDING);
  assert.equal(respTap.taskState.current_step, 2);

  // Now the EditText appears, deterministic planner runs type_element cleanly without DUPLICATE_ACTION_ID.
  const boxOpenObs = {
    ...noBoxObs,
    elements: [{ id: 8, role: 'EditText', label: 'Message', text: '', x: 240, y: 1050, editable: true, focused: true }],
  };
  const boxTypedObs = {
    ...noBoxObs,
    elements: [{ id: 8, role: 'EditText', label: 'Message', text: 'hello', x: 240, y: 1050, editable: true, focused: true }],
  };
  const detType = kernelPrepareStep({ providerId: 'gemini' }, { ...boxOpenObs, taskState: respTap.taskState });
  assert.equal(detType.mode, 'steps');
  assert.equal(detType.action.type, 'type_element');
  const vDone = verifyStepOutcome(detType.taskState, detType.action, { ok: true, committed: true }, boxOpenObs, boxTypedObs);
  assert.equal(vDone.verified, true);
  assert.equal(vDone.taskDone, true);
  assert.equal(detType.taskState.execution_status, TASK_STATUS.COMPLETED);

  // Long (>80 char) text still verifies against 80-char clipped AccessibilityTree snapshot.
  const longText = 'A'.repeat(110);
  const longState = createTaskState(`type "${longText}"`, 'tsk_long');
  const detLong = kernelPrepareStep({ providerId: 'gemini' }, { ...boxOpenObs, taskState: longState });
  const vLong = verifyStepOutcome(
    detLong.taskState,
    detLong.action,
    { ok: true, committed: true },
    boxOpenObs,
    { ...boxOpenObs, elements: [{ id: 8, role: 'EditText', text: longText.slice(0, 80), editable: true, focused: true }] },
  );
  assert.equal(vLong.verified, true);
  assert.equal(vLong.taskDone, true);
});

test('Splits compound open + action clauses cleanly without swallowing task into app name', () => {
  const ytSearch = parseOrderedTaskSteps('open youtube and search ayush bhandari');
  assert.equal(ytSearch.length, 2);
  assert.deepEqual(ytSearch[0], { kind: 'open_app', app: 'youtube', action: { type: 'open_app', app: 'youtube' } });
  assert.equal(ytSearch[1].kind, 'ai_subgoal');
  assert.equal(ytSearch[1].prompt, 'search ayush bhandari');

  const ytToPlay = parseOrderedTaskSteps('open YouTube to play music');
  assert.equal(ytToPlay.length, 2);
  assert.equal(ytToPlay[0].app, 'YouTube');
  assert.equal(ytToPlay[1].kind, 'ai_subgoal');

  const realApp = parseOrderedTaskSteps('open Link to Windows');
  assert.equal(realApp.length, 1);
  assert.equal(realApp[0].app, 'Link to Windows');
});

test('Safety prompt deduplicates element labels and offline type_element waits 360ms before typing', () => {
  const obsConfirm = {
    foregroundPackage: 'com.android.chrome',
    screenWidth: 1080,
    screenHeight: 2408,
    elements: [
      { id: 1, role: 'EditText', label: 'box', text: '', x: 200, y: 300, editable: true, focused: false },
      { id: 2, role: 'Button', label: 'Delete', text: 'Delete', desc: '', x: 200, y: 420, clickable: true },
    ],
  };
  const delOut = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsConfirm, task: 'tap Delete' });
  assert.equal(delOut.result.requiresConfirm?.verdict, 'confirm');
  assert.equal(delOut.result.requiresConfirm?.reason, 'Confirm: tap element "Delete"');

  const typeOut = kernelPrepareStep({ providerId: 'offline_demo' }, { ...obsConfirm, task: 'type hello' });
  const waitStep = typeOut.result.steps.find(s => s.kind === 'wait');
  assert.equal(waitStep?.ms, 360);
});

test('spoken Telugu commands map to commands the planner understands', () => {
  const cases = {
    'యూట్యూబ్ ఓపెన్ చెయ్': 'open YouTube',
    'వాట్సాప్ ఓపెన్ చేయండి': 'open WhatsApp',
    'YouTube ఓపెన్ చెయ్యి': 'open YouTube',
    'YouTube open cheyyi': 'open YouTube',
    'కెమెరా ఓపెన్': 'open Camera',
    'క్రోమ్ తెరువు.': 'open Chrome',
    'కిందికి స్క్రోల్ చెయ్': 'scroll down',
    'పైకి స్క్రోల్ చెయ్': 'scroll up',
    'వెనక్కి వెళ్ళు': 'go back',
    'హోమ్ స్క్రీన్': 'go home',
    'ఆపు': 'stop',
    'జానీ యూట్యూబ్ ఓపెన్ చెయ్': 'open YouTube',
    'Hey Johnny, open YouTube': 'open YouTube',
    'జానీ': '',
    'ఇన్‌స్టాగ్రామ్ ఓపెన్ రీల్స్ స్క్రోల్ చెయ్': 'open Instagram then tap Reels then scroll down',
    'ఇన్‌స్టాగ్రామ్ ఓపెన్ చేసి రీల్స్ స్క్రోల్ చెయ్': 'open Instagram then tap Reels then scroll down',
    'instam open reels scroll chey': 'open Instagram then tap Reels then scroll down',
    'రీల్స్ ఓపెన్ చెయ్': 'open Instagram then tap Reels',
    'షార్ట్స్ ఓపెన్ చెయ్': 'open YouTube then tap Shorts',
    'రీల్స్ స్క్రోల్ చెయ్': 'scroll down',
    'నెక్స్ట్ రీల్': 'scroll down',
    'ఇన్‌స్టాగ్రామ్ క్లోజ్ చెయ్': 'close app Instagram',
    'instagram close chey': 'close app Instagram',
    'close Instagram': 'close app Instagram',
    'క్లోజ్ చెయ్': 'close app',
    'యూట్యూబ్ క్లోజ్ చేసి వాట్సాప్ ఓపెన్ చెయ్': 'close app YouTube then open WhatsApp',
    'flipkart close chey': 'close app flipkart',
  };
  for (const [heard, want] of Object.entries(cases)) assert.equal(normalizeSpokenCommand(heard), want, heard);
  assert.equal(parseOrderedTaskSteps(normalizeSpokenCommand('యూట్యూబ్ ఓపెన్ చెయ్'))[0].app, 'YouTube');
});

test('ordinary Telugu and English speech is left alone', () => {
  assert.equal(kernelClassifyIntent({ providerId: 'gemini' }, { task: 'ఈ ఫోటోని సేవ్ చెయ్', step: 1 }).intent, 'device_task');
  for (const text of ['ఈరోజు వాతావరణం ఎలా ఉంది', 'నువ్వు ఎలా ఉన్నావ్', 'open YouTube', 'open Chrome and search weather', 'what is AI?', 'మీ పేరు ఏంటి?']) {
    assert.equal(normalizeSpokenCommand(text), text);
  }
  assert.equal(kernelClassifyIntent({ providerId: 'gemini' }, { task: 'ఈరోజు వాతావరణం ఎలా ఉంది', step: 1 }).intent, 'conversation');
  assert.equal(kernelClassifyIntent({ providerId: 'gemini' }, { task: 'వాట్సాప్‌లో రవికి మెసేజ్ పంపు', step: 1 }).intent, 'device_task');
});

test('opening an app, choosing Reels and scrolling runs without the AI', () => {
  const state = createTaskState('open Instagram then tap Reels then scroll up', 't');
  assert.deepEqual(state.steps.map(s => s.kind), ['open_app', 'tap_target', 'scroll']);
  assert.equal(state.steps[2].dy, -420);
  const config = { providerId: 'gemini', apiKey: 'k' };
  const base = { task: 'x', step: 2, screenWidth: 540, screenHeight: 1200, foregroundPackage: 'com.miui.home', elements: [] };
  const opened = kernelPrepareStep(config, { ...base, taskState: state });
  assert.deepEqual(opened.result.steps.map(s => s.kind).slice(-2), ['open_app', 'wait']);
  verifyStepOutcome(state, opened.action, { ok: true, launchedPackage: 'com.instagram.android', launchedLabel: 'Instagram' }, base, { foregroundPackage: 'com.instagram.android' });
  const reel = (id, y) => ({ id, role: 'View', label: 'Reels', desc: 'Reels', x: 100, y, clickable: true });
  const tapped = kernelPrepareStep(config, { ...base, foregroundPackage: 'com.instagram.android', elements: [reel(1, 300), reel(2, 1150)], taskState: state });
  assert.equal(tapped.action.element, 2);
});

test('closing an app is allowed before opening another one', () => {
  const state = createTaskState('close app YouTube then open WhatsApp', 't');
  const out = kernelPrepareStep({ providerId: 'gemini' }, { task: 'x', step: 2, screenWidth: 540, screenHeight: 1200, foregroundPackage: 'com.google.android.youtube', elements: [], taskState: state });
  assert.equal(out.mode, 'steps');
  assert.ok(out.result.steps.some(s => s.kind === 'close_app' && s.app === 'YouTube'));
});
