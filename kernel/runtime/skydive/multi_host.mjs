import { safetyAssessAction, safetyAssessPlan } from './safety.mjs';
import { PROVIDER_CATALOG, buildGeminiLiveSetup, buildProviderRequest, classifyTaskIntent, extractStreamDelta, normalizeSpokenCommand, offlinePlan, parseProviderResponse, planToAndroidSteps, providerMeta, providerSupportsVision, summarizePayloadStructure, tryInstantFastPlan, validateActionSchema, validatePlanActions } from './providers.mjs';

export const TASK_STATUS = Object.freeze({
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
});

export const MAX_STEP_RETRIES = 2;
export const MAX_STEP_SUB_ACTIONS = 5;

let nextTaskSeq = 0;

function normalizeAppToken(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+app$/i, '');
}

function foregroundMatchesApp(pkg, appName) {
  const p = String(pkg || '').toLowerCase();
  const a = normalizeAppToken(appName).replace(/[^a-z0-9]/g, '');
  if (!p || !a) return false;
  if (p.replace(/[^a-z0-9]/g, '').includes(a)) return true;
  if (a === 'chatgpt' && (p.includes('openai') || p.includes('chatgpt'))) return true;
  return false;
}

export function parseOrderedTaskSteps(taskText) {
  const raw = String(taskText || '').trim();
  if (!raw) return [];
  // Split numbered lists ("1. Open X. 2. Type Y."), newlines, semicolons, and sequential connectors.
  const actionVerbHead = 'open|launch|start|type|write|enter|press|tap|click|send|scroll|search|find|play|watch|check|call|message|msg|turn|enable|disable|close|clear|draw|circle|highlight|read|reply|ask|tell|look|navigate|browse|show|select|choose|delete|remove|go\\s+(?:back|home|to)';
  const commaVerbRe = new RegExp(`,\\s*(?=(?:${actionVerbHead})\\b)`, 'gi');
  const andVerbRe = new RegExp(`\\s+\\band\\b\\s+(?=(?:${actionVerbHead})\\b)`, 'gi');
  const normalized = raw
    .replace(/(?:^|\s)\d+[.)]\s*/g, '\n')
    .replace(/\s*(?:;|->|=>|\bthen\b|\band\s+then\b|\bphir\b|\baur\b)\s*/gi, '\n')
    .replace(commaVerbRe, '\n')
    .replace(andVerbRe, '\n');

  const clauses = normalized
    .split(/\n+/)
    .map(c => c.trim().replace(/[.]+$/, '').trim())
    .filter(Boolean);

  const steps = [];
  for (const clause of clauses) {
    const low = clause.toLowerCase();
    const closeM = /^close\s+app(?:\s+(.+))?$/i.exec(clause);
    if (closeM) {
      const app = (closeM[1] || '').trim();
      steps.push({ kind: 'close_app', app, action: { type: 'close_app', app } });
      continue;
    }
    const openM = /^(?:open|launch|start)\s+(.+)$/i.exec(clause) || /^(.+?)\s+(?:kholo|chalao|open(?:\s+karo)?)$/i.exec(clause);
    if (openM) {
      let app = openM[1].trim().replace(/^["']|["']$/g, '').replace(/\s+(?:app|only|please|now)$/gi, '');
      const splitTrailing = /^(.+?)\s+(?:and\s+|to\s+(?=(?:search|find|play|watch|check|browse|navigate|open|type|write|tap|click|send|scroll|read|reply|ask|tell|look|show|go)\b))(.+)$/i.exec(app);
      if (splitTrailing) {
        app = splitTrailing[1].trim().replace(/^["']|["']$/g, '').replace(/\s+(?:app|only|please|now)$/gi, '');
        const trailing = splitTrailing[2].trim();
        if (app) steps.push({ kind: 'open_app', app, action: { type: 'open_app', app } });
        if (trailing) steps.push(...parseOrderedTaskSteps(trailing));
        continue;
      }
      steps.push({ kind: 'open_app', app, action: { type: 'open_app', app } });
      continue;
    }
    const typeM = /^(?:type|write|enter)\s+(.+)$/i.exec(clause) || /^(.+?)\s+likho$/i.exec(clause);
    if (typeM) {
      const candidate = typeM[1].trim();
      const quoted = /^"([^"]*)"$|^'([^']*)'$/.exec(candidate);
      const text = (quoted ? (quoted[1] ?? quoted[2]) : candidate).trim();
      if (text) {
        steps.push({ kind: 'type_text', text, action: { type: 'type', text } });
        continue;
      }
    }
    if (/^(?:(?:press|tap|click|hit)\s+)?send(?:\s+button)?$/i.test(low)) {
      steps.push({ kind: 'send', target: 'send', action: { type: 'tap', label: 'Send' } });
      continue;
    }
    const keyM = /^(?:press|hit)\s+(back|home|recents|enter|return|tab)$/i.exec(low);
    if (keyM) {
      const key = keyM[1] === 'return' ? 'enter' : keyM[1];
      steps.push({ kind: 'key', key, action: { type: 'key', key } });
      continue;
    }
    const tapM = /^(?:tap|click|press)\s+(.+)$/i.exec(clause);
    if (tapM) {
      const target = tapM[1].trim().replace(/^["']|["']$/g, '');
      steps.push({ kind: 'tap_target', target, action: { type: 'tap', label: target } });
      continue;
    }
    const scrollM = /^(?:scroll(?:\s+(down|up|left|right))?|scroll\s+karo|(?:niche|neeche)\s+scroll(?:\s+karo)?|upar\s+scroll(?:\s+karo)?)$/i.exec(low);
    if (scrollM) {
      const dir = scrollM[1] || (/\bupar\b/.test(low) ? 'up' : 'down');
      const dy = dir === 'down' ? 420 : dir === 'up' ? -420 : 0;
      const dx = dir === 'right' ? 220 : dir === 'left' ? -220 : 0;
      steps.push({ kind: 'scroll', dx, dy, action: { type: 'scroll', dx, dy } });
      continue;
    }
    steps.push({ kind: 'ai_subgoal', prompt: clause, action: { type: 'ai_subgoal', prompt: clause } });
  }
  return steps;
}

export function createTaskState(taskText, taskId = null) {
  const id = taskId || `tsk_${++nextTaskSeq}_${Date.now()}`;
  const parsed = parseOrderedTaskSteps(taskText);
  const steps = (parsed.length ? parsed : [{ kind: 'ai_subgoal', prompt: String(taskText || '').trim(), action: { type: 'ai_subgoal', prompt: String(taskText || '').trim() } }])
    .map((s, idx) => ({
      step_index: idx + 1,
      action_id: `${id}_s${idx + 1}`,
      kind: s.kind,
      app: s.app || '',
      text: s.text || '',
      target: s.target || '',
      prompt: s.prompt || '',
      key: s.key || '',
      dx: s.dx || 0,
      dy: s.dy ?? 420,
      intended_action: s.action,
      execution_status: TASK_STATUS.PENDING,
      action_result: null,
      retry_count: 0,
      sub_action_count: 0,
    }));
  const firstOpen = steps.find(s => s.kind === 'open_app');
  return {
    task_id: id,
    task_text: String(taskText || '').trim(),
    current_step: 1,
    total_steps: steps.length,
    intended_action: steps[0]?.intended_action || null,
    execution_status: TASK_STATUS.PENDING,
    action_result: null,
    retry_count: 0,
    target_app: firstOpen ? firstOpen.app : '',
    opened_packages: {},
    in_flight_action_id: null,
    executed_action_ids: [],
    steps,
  };
}

function getActiveStep(taskState) {
  return taskState?.steps?.[(taskState.current_step || 1) - 1] || null;
}

export function guardActionExecution(taskState, action, observation = {}) {
  if (!taskState) return { allowed: false, code: 'NO_TASK_STATE', reason: 'Missing task state' };
  if (taskState.execution_status === TASK_STATUS.COMPLETED || taskState.execution_status === TASK_STATUS.CANCELLED || taskState.execution_status === TASK_STATUS.FAILED) {
    return { allowed: false, code: 'TASK_TERMINATED', reason: `Task already ${taskState.execution_status}` };
  }
  const active = getActiveStep(taskState);
  if (!active) return { allowed: false, code: 'NO_ACTIVE_STEP', reason: 'No pending step remaining' };
  if (active.execution_status === TASK_STATUS.COMPLETED) {
    return { allowed: false, code: 'STEP_ALREADY_COMPLETED', reason: `Step ${active.step_index} already completed` };
  }
  if (taskState.in_flight_action_id || active.execution_status === TASK_STATUS.RUNNING) {
    return { allowed: false, code: 'ACTION_ALREADY_RUNNING', reason: `Action ${taskState.in_flight_action_id || active.action_id} is still running` };
  }
  for (let i = 0; i < active.step_index - 1; i++) {
    if (taskState.steps[i].execution_status !== TASK_STATUS.COMPLETED) {
      return { allowed: false, code: 'PREVIOUS_STEP_INCOMPLETE', reason: `Previous step ${i + 1} has not completed` };
    }
  }

  const schemaCheck = validateActionSchema(action, 0, observation?.elements || []);
  if (!schemaCheck.valid) {
    return { allowed: false, code: schemaCheck.errorCode, reason: schemaCheck.errorMessage };
  }
  const norm = schemaCheck.normalized;
  const fgPkg = observation?.foregroundPackage || '';
  const elements = observation?.elements || [];

  // Enforce task app boundary: never switch to or open an unrelated app.
  if (norm.type === 'open_app') {
    const reqApp = normalizeAppToken(norm.app);
    const lockedApp = normalizeAppToken(taskState.target_app);
    if (lockedApp && reqApp !== lockedApp) {
      return {
        allowed: false,
        code: 'BOUNDARY_VIOLATION',
        reason: `Refusing unrelated app "${norm.app}" (locked to "${taskState.target_app}")`,
      };
    }
    const verifiedPkg = taskState.opened_packages?.[reqApp];
    const alreadyOpen = (verifiedPkg && fgPkg === verifiedPkg) || foregroundMatchesApp(fgPkg, norm.app);
    if (alreadyOpen) {
      return { allowed: true, alreadySatisfied: true, reason: `${norm.app} already open in foreground`, action_id: active.action_id, normalizedAction: norm };
    }
  }

  // Never execute typing or send before the requested target app is confirmed open in foreground.
  if (taskState.target_app && norm.type !== 'open_app' && norm.type !== 'close_app') {
    const openDone = !taskState.steps.some(s => s.kind === 'open_app' && normalizeAppToken(s.app) === normalizeAppToken(taskState.target_app) && s.execution_status !== TASK_STATUS.COMPLETED);
    if (!openDone) {
      return { allowed: false, code: 'TARGET_APP_NOT_OPEN', reason: `Cannot run "${norm.type}" before "${taskState.target_app}" opens` };
    }
    const verifiedPkg = taskState.opened_packages?.[normalizeAppToken(taskState.target_app)];
    if (fgPkg && verifiedPkg && fgPkg !== verifiedPkg) {
      return { allowed: false, code: 'WRONG_FOREGROUND_APP', reason: `Focused app "${fgPkg}" does not match target "${taskState.target_app}" (${verifiedPkg})` };
    }
  }

  // Idempotency check for typing the exact same text already present in a focused/editable UI field.
  if ((norm.type === 'type' || norm.type === 'type_element') && norm.text) {
    const want = String(norm.text).trim();
    const alreadyHasText = elements.some(e => e.editable && String(e.text || '').trim() === want);
    if (alreadyHasText) {
      return { allowed: true, alreadySatisfied: true, reason: `Text "${want}" already entered`, action_id: active.action_id, normalizedAction: norm };
    }
  }

  const sub = active.sub_action_count || 0;
  const execActionId = sub > 0 ? `${active.action_id}_a${sub}_r${active.retry_count}` : `${active.action_id}_r${active.retry_count}`;
  if (taskState.executed_action_ids.includes(execActionId)) {
    return { allowed: false, code: 'DUPLICATE_ACTION_ID', reason: `Duplicate action_id ${execActionId}` };
  }

  active.execution_status = TASK_STATUS.RUNNING;
  active.intended_action = norm;
  taskState.execution_status = TASK_STATUS.RUNNING;
  taskState.intended_action = norm;
  taskState.in_flight_action_id = execActionId;
  taskState.retry_count = active.retry_count;

  return {
    allowed: true,
    alreadySatisfied: false,
    action_id: execActionId,
    normalizedAction: norm,
  };
}

function isSendTarget(action, elements = []) {
  const label = [action?.label, action?.target].filter(Boolean).join(' ');
  if (/\b(?:send|submit)\b/i.test(label)) return true;
  if (action?.element != null) {
    const el = elements.find(e => e.id === Number(action.element));
    const elText = [el?.label, el?.text, el?.desc].filter(Boolean).join(' ');
    if (/\b(?:send|submit)\b/i.test(elText) && !/\b(?:resend|feedback)\b/i.test(elText)) return true;
  }
  return false;
}

function stepGoalSatisfiedByAction(active, action, beforeEls = []) {
  const t = String(action?.type || '').toLowerCase();
  switch (active?.kind) {
    case 'open_app': return t === 'open_app';
    case 'type_text': return t === 'type' || t === 'type_element';
    case 'send': return (t === 'tap' || t === 'click' || t === 'tap_element') && isSendTarget(action, beforeEls);
    case 'tap_target': return t === 'tap' || t === 'click' || t === 'tap_element';
    case 'key': return t === 'key';
    case 'scroll': return t === 'scroll' || t === 'swipe' || t === 'drag';
    case 'ai_subgoal': return false;
    default: return true;
  }
}

export function verifyStepOutcome(taskState, action, execOutcome = {}, beforeObs = {}, afterObs = {}) {
  const active = getActiveStep(taskState);
  if (!active) return { verified: false, canRetry: false, status: TASK_STATUS.FAILED, reason: 'No active step' };
  const execId = taskState.in_flight_action_id || `${active.action_id}_r${active.retry_count}`;
  taskState.in_flight_action_id = null;

  if (execOutcome.cancelled) {
    active.execution_status = TASK_STATUS.CANCELLED;
    active.action_result = 'Cancelled';
    taskState.execution_status = TASK_STATUS.CANCELLED;
    taskState.action_result = 'Cancelled';
    return { verified: false, canRetry: false, status: TASK_STATUS.CANCELLED, reason: 'Cancelled' };
  }

  if (execOutcome.ambiguousCandidates?.length) {
    const msg = `Ambiguous app "${action?.app || ''}" matches multiple apps: ${execOutcome.ambiguousCandidates.join(', ')}. Please clarify which one.`;
    active.execution_status = TASK_STATUS.FAILED;
    active.action_result = msg;
    taskState.execution_status = TASK_STATUS.FAILED;
    taskState.action_result = msg;
    return { verified: false, canRetry: false, needsClarification: true, status: TASK_STATUS.FAILED, reason: msg };
  }

  const afterPkg = afterObs?.foregroundPackage || '';
  const afterEls = afterObs?.elements || [];
  const beforeEls = beforeObs?.elements || [];
  let verified = false;
  let failureReason = execOutcome.message || 'Verification failed';

  if (execOutcome.alreadySatisfied) {
    verified = true;
    failureReason = '';
  } else if (action?.type === 'open_app') {
    const expectedPkg = execOutcome.launchedPackage || '';
    const pkgMatches = foregroundMatchesApp(afterPkg, action.app)
      || (Boolean(expectedPkg) && afterPkg === expectedPkg && foregroundMatchesApp(execOutcome.launchedLabel || '', action.app));
    if (execOutcome.ok && pkgMatches) {
      verified = true;
      taskState.opened_packages[normalizeAppToken(action.app)] = afterPkg || expectedPkg;
    } else if (!execOutcome.ok) {
      failureReason = execOutcome.message || `App not found: ${action.app}`;
    } else {
      failureReason = `Target app "${action.app}" did not open in foreground (foreground="${afterPkg || 'unknown'}")`;
    }
  } else if (action?.type === 'type' || action?.type === 'type_element') {
    const targetText = String(action.text || '').trim();
    const matchProbe = targetText.length > 75 ? targetText.slice(0, 70) : targetText;
    const typedObserved = afterEls.some(e => {
      if (!e.editable) return false;
      const actual = String(e.text || '');
      return actual.includes(targetText) || (targetText.length > 75 && execOutcome.committed && actual.includes(matchProbe));
    });
    const verifiedPkg = taskState.target_app ? taskState.opened_packages?.[normalizeAppToken(taskState.target_app)] : '';
    const sameApp = !verifiedPkg || !afterPkg || afterPkg === verifiedPkg;
    if (typedObserved && sameApp) {
      verified = true;
    } else if (!afterEls.some(e => e.editable) && execOutcome.committed && !execOutcome.timedOut && sameApp) {
      verified = true;
    } else if (!sameApp) {
      failureReason = `Foreground switched unexpectedly to "${afterPkg}" during typing`;
    } else if (!execOutcome.ok) {
      failureReason = execOutcome.message || 'No editable text field focused';
    } else {
      failureReason = 'Entered text could not be verified in target field';
    }
  } else if (action?.type === 'tap' || action?.type === 'click' || action?.type === 'tap_element') {
    const sendLike = isSendTarget(action, beforeEls);
    const beforeEdits = beforeEls.filter(e => e.editable && String(e.text || '').trim().length > 0);
    const inputClearedAfter = beforeEdits.length > 0 && afterEls.some(e => e.editable && String(e.text || '').trim().length === 0);
    if (execOutcome.timedOut && sendLike) {
      // Never blindly retry a Send tap that timed out and may have executed server-side.
      active.execution_status = TASK_STATUS.FAILED;
      active.action_result = 'Send timed out — stopped without retrying to avoid duplicate message';
      taskState.execution_status = TASK_STATUS.FAILED;
      taskState.action_result = active.action_result;
      return { verified: false, canRetry: false, status: TASK_STATUS.FAILED, reason: active.action_result };
    }
    if (sendLike) {
      verified = Boolean(execOutcome.ok) && (inputClearedAfter || afterEls.length !== beforeEls.length || execOutcome.confirmedDispatched);
      if (!verified) failureReason = execOutcome.message || 'Send action could not be verified';
    } else {
      verified = Boolean(execOutcome.ok) && !execOutcome.timedOut;
    }
  } else {
    verified = Boolean(execOutcome.ok) && !execOutcome.timedOut;
  }

  if (verified) {
    if (!taskState.executed_action_ids.includes(execId)) {
      taskState.executed_action_ids.push(execId);
    }
    if (active.kind !== 'ai_subgoal' && !execOutcome.alreadySatisfied && !stepGoalSatisfiedByAction(active, action, beforeEls)) {
      if ((active.sub_action_count || 0) >= MAX_STEP_SUB_ACTIONS) {
        const msg = `Could not finish "${active.kind}" within ${MAX_STEP_SUB_ACTIONS} preparatory actions`;
        active.execution_status = TASK_STATUS.FAILED;
        active.action_result = msg;
        taskState.execution_status = TASK_STATUS.FAILED;
        taskState.action_result = msg;
        return { verified: false, canRetry: false, status: TASK_STATUS.FAILED, reason: msg };
      }
      active.sub_action_count = (active.sub_action_count || 0) + 1;
      active.execution_status = TASK_STATUS.PENDING;
      active.action_result = execOutcome.message || 'Preparatory step completed';
      taskState.execution_status = TASK_STATUS.PENDING;
      taskState.action_result = active.action_result;
      return { verified: true, canRetry: false, taskDone: false, stepPending: true, status: TASK_STATUS.PENDING, reason: active.action_result };
    }
    active.execution_status = TASK_STATUS.COMPLETED;
    active.action_result = execOutcome.message || 'Verified';
    taskState.action_result = active.action_result;
    if (taskState.current_step >= taskState.total_steps && (active.kind !== 'ai_subgoal' || execOutcome.aiDone)) {
      taskState.execution_status = TASK_STATUS.COMPLETED;
      return { verified: true, canRetry: false, taskDone: true, status: TASK_STATUS.COMPLETED, reason: 'All steps completed' };
    }
    if (active.kind === 'ai_subgoal' && !execOutcome.aiDone && taskState.steps.length < 12) {
      const nextIdx = taskState.total_steps + 1;
      const nextStep = {
        step_index: nextIdx,
        action_id: `${taskState.task_id}_s${nextIdx}`,
        kind: 'ai_subgoal',
        app: '',
        text: '',
        target: '',
        prompt: active.prompt,
        intended_action: { type: 'ai_subgoal', prompt: active.prompt },
        execution_status: TASK_STATUS.PENDING,
        action_result: null,
        retry_count: 0,
      };
      taskState.steps.push(nextStep);
      taskState.total_steps = taskState.steps.length;
    }
    if (taskState.current_step < taskState.total_steps) {
      taskState.current_step += 1;
      const nxt = getActiveStep(taskState);
      taskState.intended_action = nxt?.intended_action || null;
      taskState.retry_count = nxt?.retry_count || 0;
      taskState.execution_status = TASK_STATUS.PENDING;
    } else {
      taskState.execution_status = TASK_STATUS.PENDING;
    }
    return { verified: true, canRetry: false, taskDone: false, status: TASK_STATUS.COMPLETED, reason: 'Verified' };
  }

  // Verification failed — check bounded retry limit (max 2 retries per step).
  const canRetry = !execOutcome.fatal && active.retry_count < MAX_STEP_RETRIES;
  if (canRetry) {
    active.retry_count += 1;
    active.execution_status = TASK_STATUS.PENDING;
    active.action_result = failureReason;
    taskState.retry_count = active.retry_count;
    taskState.execution_status = TASK_STATUS.PENDING;
    taskState.action_result = failureReason;
    return { verified: false, canRetry: true, status: TASK_STATUS.PENDING, reason: failureReason };
  }

  active.execution_status = TASK_STATUS.FAILED;
  active.action_result = failureReason;
  taskState.execution_status = TASK_STATUS.FAILED;
  taskState.action_result = failureReason;
  return { verified: false, canRetry: false, status: TASK_STATUS.FAILED, reason: failureReason };
}

export function planDeterministicStepAction(taskState, observation = {}, confirmations = true, offlineMode = false) {
  const active = getActiveStep(taskState);
  if (!active || active.execution_status === TASK_STATUS.COMPLETED) return null;
  const elements = observation?.elements || [];

  let action = null;
  if (active.kind === 'open_app') {
    action = { type: 'open_app', app: active.app };
  } else if (active.kind === 'type_text') {
    const editable = elements.find(e => e.editable && e.focused) || elements.find(e => e.editable);
    if (editable) action = { type: 'type_element', element: editable.id, text: active.text };
    else if (offlineMode) action = { type: 'type', text: active.text };
  } else if (active.kind === 'send') {
    const sendHits = elements.filter(e => {
      const txt = [e.label, e.text, e.desc].filter(Boolean).join(' ').trim();
      return e.clickable && /\bsend\b|\bsubmit\b/i.test(txt) && !/\b(?:resend|feedback)\b/i.test(txt);
    });
    if (sendHits.length === 1) {
      action = { type: 'tap_element', element: sendHits[0].id, label: sendHits[0].label || sendHits[0].desc || 'Send' };
    }
  } else if (active.kind === 'tap_target') {
    const q = String(active.target || '').toLowerCase();
    const exact = elements.filter(e => e.clickable && [e.label, e.text, e.desc].some(v => String(v || '').trim().toLowerCase() === q));
    const matches = exact.length ? exact : elements.filter(e => e.clickable && [e.label, e.text, e.desc].some(v => String(v || '').toLowerCase().includes(q)));
    // Reels and Shorts also appear inside the feed. The tab is the lowest one on screen.
    const tab = /^(?:reels|shorts)$/.test(q) && exact.length > 1 ? exact.reduce((a, b) => (b.y > a.y ? b : a)) : null;
    const hit = matches.length === 1 ? matches[0] : tab;
    if (hit) {
      action = { type: 'tap_element', element: hit.id, label: hit.label || active.target };
    }
  } else if (active.kind === 'key') {
    action = { type: 'key', key: active.key };
  } else if (active.kind === 'close_app') {
    action = { type: 'close_app', app: active.app };
  } else if (active.kind === 'scroll') {
    action = { type: 'scroll', dx: active.dx || 0, dy: active.dy ?? 420 };
  }

  if (!action) return null;
  const guard = guardActionExecution(taskState, action, observation);
  if (!guard.allowed) {
    return { guardedOut: true, code: guard.code, reason: guard.reason };
  }
  const safety = safetyAssessAction(guard.normalizedAction, {
    elements,
    foregroundPackage: observation?.foregroundPackage || '',
    confirmations,
  });
  const stepPlan = {
    label: active.kind === 'open_app' ? `Opening ${active.app}` : (active.kind === 'send' ? 'Pressing Send' : ''),
    say: '',
    done: taskState.current_step >= taskState.total_steps,
    actions: [guard.normalizedAction],
  };
  const androidOut = planToAndroidSteps(stepPlan, observation, safety);
  // The next step reads the screen, so give a newly opened app or tab time to draw.
  if (!stepPlan.done && ['open_app', 'tap_target'].includes(active.kind)) androidOut.steps.push({ kind: 'wait', ms: active.kind === 'open_app' ? 1600 : 1200 });
  return {
    guardedOut: false,
    alreadySatisfied: guard.alreadySatisfied,
    action_id: guard.action_id,
    action: guard.normalizedAction,
    result: {
      ...androidOut,
      valid: true,
      thought: '',
      label: stepPlan.label,
    },
  };
}

export function kernelListProviders() {
  return Object.values(PROVIDER_CATALOG).map(p => ({
    id: p.id,
    name: p.name,
    shortName: p.shortName,
    requiresKey: p.requiresKey,
    supportsVision: p.supportsVision,
    defaultModel: p.defaultModel,
    baseUrl: p.baseUrl,
    presets: p.presets,
    keyHint: p.keyHint,
  }));
}

export function kernelClassifyIntent(config, observation) {
  const meta = providerMeta(config?.providerId);
  if (meta.kind === 'offline') {
    return {
      intent: 'instant_action',
      needsScreenContext: Boolean(observation?.elements?.length),
      visionEnabled: false,
    };
  }
  const intent = classifyTaskIntent(observation?.task || '', observation);
  if (intent === 'instant_action') {
    return { intent, needsScreenContext: false, visionEnabled: false };
  }
  if (intent === 'conversation') {
    return { intent, needsScreenContext: false, visionEnabled: false };
  }
  return {
    intent: 'device_task',
    needsScreenContext: true,
    visionEnabled: meta.kind === 'chatgpt_skydive' ? true : providerSupportsVision(config),
  };
}

export function kernelPrepareStep(config, observation) {
  const meta = providerMeta(config?.providerId);
  const isOffline = meta.kind === 'offline';

  const intent = (observation?.step === 1 && !observation?.lastError && config?.fastPath !== false && !observation?.forceDeviceMode)
    ? classifyTaskIntent(observation?.task || '', observation)
    : (observation?.conversation ? 'conversation' : 'device_task');

  const isConversation = !isOffline && intent === 'conversation';
  if (!isConversation && observation?.taskState) {
    const det = planDeterministicStepAction(observation.taskState, observation, config?.confirmations !== false, isOffline);
    if (det) {
      if (det.guardedOut) {
        return { mode: 'guarded_error', code: det.code, reason: det.reason, conversation: false };
      }
      return {
        mode: 'steps',
        conversation: false,
        guarded: true,
        alreadySatisfied: det.alreadySatisfied,
        action_id: det.action_id,
        action: det.action,
        taskState: observation.taskState,
        result: det.result,
      };
    }
  }

  if (isOffline) {
    const plan = offlinePlan(observation?.task || '', observation);
    const safety = safetyAssessPlan(plan.actions, {
      elements: observation?.elements || [],
      foregroundPackage: observation?.foregroundPackage || '',
      confirmations: config?.confirmations !== false,
    });
    return {
      mode: 'steps',
      conversation: false,
      result: {
        ...planToAndroidSteps(plan, observation, safety),
        thought: '',
        label: plan.label,
        valid: true,
      },
    };
  }

  if (intent === 'instant_action') {
    const fast = tryInstantFastPlan(observation?.task || '', observation);
    if (fast) {
      const safety = safetyAssessPlan(fast.actions, {
        elements: observation?.elements || [],
        foregroundPackage: observation?.foregroundPackage || '',
        confirmations: config?.confirmations !== false,
      });
      return {
        mode: 'steps',
        conversation: false,
        result: {
          ...planToAndroidSteps(fast, observation, safety),
          thought: '',
          label: fast.label,
          valid: true,
        },
      };
    }
  }
  if (meta.kind === 'gemini_live' && !isConversation) {
    return {
      mode: 'gemini_live',
      conversation: false,
      live: buildGeminiLiveSetup(config, observation?.screenWidth || 540, observation?.screenHeight || 1200),
      visionEnabled: providerSupportsVision(config),
    };
  }

  let effectiveObs = isConversation ? { ...observation, conversation: true } : observation;
  if (!isConversation && observation?.taskState) {
    const ts = observation.taskState;
    const active = getActiveStep(ts);
    if (active) {
      const scopeHint = `Step ${ts.current_step}/${ts.total_steps}: perform ONLY ${active.kind} (${active.app || active.text || active.target || active.prompt || ''})${ts.target_app ? ` inside "${ts.target_app}"` : ''}. Never open another app or repeat completed steps.`;
      effectiveObs = {
        ...effectiveObs,
        lastError: [effectiveObs.lastError, scopeHint].filter(Boolean).join(' | '),
      };
    }
  }
  return {
    mode: 'http',
    conversation: isConversation,
    request: buildProviderRequest(config, effectiveObs),
    visionEnabled: isConversation ? false : providerSupportsVision(config),
  };
}

function buildRepairInstruction(validation) {
  return [
    `Schema error (${validation.errorCode}): ${validation.errorMessage}.`,
    `Failed structure: ${validation.payloadSummary}.`,
    'Regenerate ONE valid JSON object where every item in "actions" is an object with an explicit valid "type" field and required parameters.',
  ].join(' ');
}

export function kernelProcessResponse(config, rawPayload, observation) {
  const isConversation = Boolean(observation?.conversation);
  if (isConversation) {
    const plan = parseProviderResponse(config?.providerId || 'gemini', rawPayload, { conversation: true });
    return {
      valid: true,
      conversation: true,
      steps: [],
      done: true,
      say: plan.say,
      thought: '',
      label: plan.label,
      requiresConfirm: null,
    };
  }

  let plan;
  try {
    plan = parseProviderResponse(config?.providerId || 'gemini', rawPayload, { conversation: false });
  } catch (err) {
    const msg = String(err?.message || 'Invalid JSON response');
    if (msg.startsWith('Provider error:')) throw err;
    const validation = {
      valid: false,
      errorCode: 'MALFORMED_JSON',
      errorMessage: msg,
      payloadSummary: summarizePayloadStructure(typeof rawPayload === 'string' ? { rawText: rawPayload } : rawPayload),
    };
    return {
      ...validation,
      repairInstruction: buildRepairInstruction(validation),
      steps: [],
      done: false,
      say: '',
      label: '',
      thought: '',
      requiresConfirm: null,
    };
  }

  const validation = validatePlanActions(plan, observation);
  if (!validation.valid) {
    return {
      valid: false,
      errorCode: validation.errorCode,
      errorMessage: validation.errorMessage,
      payloadSummary: validation.payloadSummary,
      repairInstruction: buildRepairInstruction(validation),
      steps: [],
      done: false,
      say: '',
      label: plan.label,
      thought: plan.thought,
      requiresConfirm: null,
    };
  }

  const cleanPlan = { ...plan, actions: validation.actions };
  let guardedAction = null;
  let guardedMeta = null;
  if (observation?.taskState && cleanPlan.actions.length) {
    // Enforce single-step sequential progression + boundaries under active TaskState.
    const candidate = cleanPlan.actions[0];
    const guard = guardActionExecution(observation.taskState, candidate, observation);
    if (!guard.allowed) {
      const errVal = {
        valid: false,
        errorCode: guard.code,
        errorMessage: guard.reason,
        payloadSummary: summarizePayloadStructure(candidate),
      };
      return {
        ...errVal,
        repairInstruction: buildRepairInstruction(errVal),
        steps: [],
        done: false,
        say: '',
        label: plan.label,
        thought: plan.thought,
        requiresConfirm: null,
      };
    }
    guardedAction = guard.alreadySatisfied ? null : guard.normalizedAction;
    guardedMeta = { action_id: guard.action_id, alreadySatisfied: guard.alreadySatisfied, action: guard.normalizedAction };
    cleanPlan.actions = guardedAction ? [guardedAction] : [];
  }
  // Prevent multi-turn loops when the model replies conversationally with zero actions.
  if (!cleanPlan.actions.length && !cleanPlan.continue && cleanPlan.say) {
    cleanPlan.done = true;
  }

  const safety = safetyAssessPlan(cleanPlan.actions, {
    elements: observation?.elements || [],
    foregroundPackage: observation?.foregroundPackage || '',
    confirmations: config?.confirmations !== false,
  });
  return {
    valid: true,
    ...(guardedMeta ? { guarded: true, action_id: guardedMeta.action_id, alreadySatisfied: guardedMeta.alreadySatisfied, action: guardedMeta.action, taskState: observation.taskState } : {}),
    ...planToAndroidSteps(cleanPlan, observation, safety),
    thought: cleanPlan.thought,
    label: cleanPlan.label,
  };
}

globalThis.multiCall = function multiCall(method, payloadJson) {
  const args = payloadJson ? JSON.parse(payloadJson) : {};
  switch (method) {
    case 'listProviders':
      return JSON.stringify(kernelListProviders());
    case 'classifyIntent':
      return JSON.stringify(kernelClassifyIntent(args.config, args.observation));
    case 'normalizeSpeech':
      return JSON.stringify({ text: normalizeSpokenCommand(args.text) });
    case 'initTaskState':
      return JSON.stringify(createTaskState(args.task, args.taskId));
    case 'guardStep':
      return JSON.stringify(guardActionExecution(args.taskState, args.action, args.observation));
    case 'verifyStep': {
      const outcome = verifyStepOutcome(args.taskState, args.action, args.execOutcome, args.beforeObs, args.afterObs);
      return JSON.stringify({ outcome, taskState: args.taskState });
    }
    case 'prepareStep':
      return JSON.stringify(kernelPrepareStep(args.config, args.observation));
    case 'processResponse':
      return JSON.stringify(kernelProcessResponse(args.config, args.rawPayload, args.observation));
    case 'extractStreamDelta':
      return JSON.stringify({ delta: extractStreamDelta(args.providerId, args.chunk) });
    default:
      throw Error(`Unknown multiCall method: ${method}`);
  }
};

void 0;
