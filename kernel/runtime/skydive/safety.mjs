// Deterministic on-device safety gate for all multi-provider and local actions.
// Keeps every rule testable offline and independent of model compliance.

export const SAFETY_DENY_PATTERNS = Object.freeze([
  /\brm\s+-[^\n]*r[^\n]*f\s+\//i,
  /\bsu\s+-c\b/i,
  /\bmkfs\./i,
  /\bdd\s+if=.*of=\/dev\//i,
  /\bformat\s+[a-z]:/i,
  /:\(\)\{\s*:\|:&\s*\};:/,
  /\bchmod\s+-R\s+777\s+\//i,
]);

export const SAFETY_CONFIRM_VERBS = Object.freeze(
  /\b(send|submit|post|publish|delete|remove|erase|wipe|reset|uninstall|pay|purchase|buy|order|transfer|checkout|confirm payment|sign out|log out|close account|deactivate|format|factory)\b/i
);

export const SAFETY_BLOCKED_PACKAGES = Object.freeze(new Set([
  'com.android.packageinstaller',
  'com.google.android.packageinstaller',
  'com.android.permissioncontroller',
  'com.google.android.permissioncontroller',
  'com.android.settings.password',
]));

export const SAFETY_SENSITIVE_FIELDS = Object.freeze(
  /\b(password|passcode|pin|otp|verification code|cvv|cvc|card number|secret|private key|seed phrase|recovery phrase|api key)\b/i
);

export const SAFETY_REGISTERED_ACTION_TYPES = Object.freeze(new Set([
  'tap',
  'click',
  'double_tap',
  'long_press',
  'right_click',
  'tap_element',
  'type',
  'type_element',
  'swipe',
  'drag',
  'scroll',
  'key',
  'open_app',
  'close_app',
  'ink',
  'ink_text',
  'clear_ink',
  'wait',
  'done',
  'say',
]));

function safetyNormalizeText(text) {
  return String(text ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function safetyTargetLabel(action, elements = []) {
  if (!action || typeof action !== 'object') return '';
  if (action.element != null) {
    const hit = elements.find(e => e.id === Number(action.element));
    if (hit) {
      const parts = [];
      const seen = new Set();
      for (const raw of [hit.label, hit.text, hit.desc]) {
        const val = String(raw || '').trim();
        if (!val) continue;
        const key = val.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        parts.push(val);
      }
      if (!parts.length && hit.role) parts.push(String(hit.role).trim());
      return parts.join(' ').trim();
    }
  }
  return [action.label, action.target, action.app, action.key].filter(Boolean).join(' ').trim();
}

export function safetyAssessAction(action, context = {}) {
  const {
    elements = [],
    foregroundPackage = '',
    confirmations = true,
    allowTypedShortcuts = false,
  } = context;

  if (!action || typeof action !== 'object') {
    return { verdict: 'deny', reason: 'Malformed action object' };
  }

  const type = String(action.type || '').trim().toLowerCase();
  if (!type) return { verdict: 'deny', reason: 'Missing action type' };
  if (!SAFETY_REGISTERED_ACTION_TYPES.has(type)) {
    return { verdict: 'deny', reason: `Unknown action type: ${type}` };
  }

  if (SAFETY_BLOCKED_PACKAGES.has(foregroundPackage)) {
    // Allow non-mutating visual explanations, block autonomous taps inside installer/permissions.
    if (['tap', 'double_tap', 'long_press', 'tap_element', 'type', 'type_element', 'swipe', 'drag'].includes(type)) {
      return {
        verdict: 'deny',
        reason: 'Autonomous input blocked on Android permission or package installer screens',
      };
    }
  }

  if (type === 'open_app') {
    const app = safetyNormalizeText(action.app);
    if (!app) return { verdict: 'deny', reason: 'Empty app name' };
    if (/installer|packageinstaller|permission/i.test(app)) {
      return { verdict: 'deny', reason: 'Cannot open installer or permission manager autonomously' };
    }
  }

  // Visual overlays, speech, navigation wait, and scroll are non-destructive.
  if (['ink', 'ink_text', 'clear_ink', 'wait', 'done', 'say'].includes(type)) {
    return { verdict: 'allow', reason: 'Display or voice output only' };
  }

  if (type === 'type' || type === 'type_element') {
    const text = String(action.text ?? '');
    if (!text.length || text.length > 8192) {
      return { verdict: 'deny', reason: 'Invalid text length' };
    }
    for (const re of SAFETY_DENY_PATTERNS) {
      if (re.test(text)) {
        return { verdict: 'deny', reason: 'Blocked dangerous shell/system command in typed text' };
      }
    }
    const targetInfo = safetyTargetLabel(action, elements);
    const activeField = elements.find(e => e.focused && e.editable);
    const combinedTarget = `${targetInfo} ${activeField?.label || ''} ${activeField?.desc || ''}`.trim();
    if (activeField?.password || SAFETY_SENSITIVE_FIELDS.test(combinedTarget)) {
      return { verdict: 'deny', reason: 'Never type or interact inside sensitive/password/OTP fields' };
    }
    if (!allowTypedShortcuts && /\n/.test(text) && SAFETY_CONFIRM_VERBS.test(combinedTarget)) {
      return confirmations
        ? { verdict: 'confirm', reason: `Send multi-line input to "${combinedTarget}"` }
        : { verdict: 'allow', reason: 'Confirmations disabled' };
    }
    return { verdict: 'allow', reason: 'Plain non-sensitive text entry' };
  }

  const label = safetyTargetLabel(action, elements);
  const hint = safetyNormalizeText(`${type} ${label} ${action.reason || ''}`);
  if (SAFETY_CONFIRM_VERBS.test(hint)) {
    if (confirmations) {
      return {
        verdict: 'confirm',
        reason: label ? `Confirm: ${type.replace(/_/g, ' ')} "${label}"` : `Confirm risky action: ${type}`,
      };
    }
  }

  if (type === 'key') {
    const k = String(action.key || '').toLowerCase();
    if (k === 'enter' || k === 'return') {
      const focused = elements.find(e => e.focused);
      const focusedLabel = focused ? [focused.label, focused.text, focused.desc].filter(Boolean).join(' ') : '';
      if (SAFETY_CONFIRM_VERBS.test(focusedLabel)) {
        return confirmations
          ? { verdict: 'confirm', reason: `Confirm pressing Enter on "${focusedLabel}"` }
          : { verdict: 'allow', reason: 'Confirmations disabled' };
      }
    }
  }

  return { verdict: 'allow', reason: 'Safe UI action' };
}

export function safetyAssessPlan(actions, context = {}) {
  const list = Array.isArray(actions) ? actions : [];
  let needsConfirm = null;
  for (let i = 0; i < list.length; i++) {
    const verdict = safetyAssessAction(list[i], context);
    if (verdict.verdict === 'deny') {
      return { verdict: 'deny', index: i, reason: verdict.reason, action: list[i] };
    }
    if (verdict.verdict === 'confirm' && !needsConfirm) {
      needsConfirm = { verdict: 'confirm', index: i, reason: verdict.reason, action: list[i] };
    }
  }
  return needsConfirm ?? { verdict: 'allow', index: -1, reason: 'All actions permitted' };
}
