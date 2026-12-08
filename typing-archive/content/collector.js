/**
 * Content-script collector.
 *
 * Behaviour is controlled by the `captureSecrets` setting:
 *   off (default) — password / payment / secret-looking fields are skipped;
 *   on            — every text-like field is recorded, including passwords,
 *                   and a small grey on-page notice is shown while a secret
 *                   field is focused so the person typing is told.
 *
 * Hidden and file inputs are never recorded (they hold no typed text).
 */
(() => {
  'use strict';

  const MAXLEN = 4000;

  const TEXT_TYPES = new Set([
    'text', 'email', 'search', 'url', 'tel', 'number', 'password'
  ]);

  const SENSITIVE = /(pass(word|wd|code)?|pwd|card[\s_-]?(num|number|holder)?|cc[\s_-]?(num|number|cvc|cvv|exp|name)|credit[\s_-]?card|cvv2?|cvc|iban|ssn|social[\s_-]?sec(urity)?|otp|one[\s_-]?time|auth[\s_-]?code|token|secret|api[\s_-]?key|private[\s_-]?key|seed[\s_-]?phrase|mnemonic|routing[\s_-]?num|account[\s_-]?num)/i;

  const NOTICE_TEXT = {
    en: 'Your password is being recorded by TypingArchive.',
    fr: 'Votre mot de passe est enregistré par TypingArchive.',
    es: 'TypingArchive está registrando tu contraseña.'
  };

  let cfg = {
    enabled: true,
    pausedHosts: [],
    onlyHosts: [],
    captureSecrets: false,
    language: 'auto'
  };

  chrome.storage.local
    .get('settings')
    .then(({ settings }) => applySettings(settings))
    .catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) applySettings(changes.settings.newValue);
  });

  function applySettings(s) {
    if (!s) return;
    cfg = {
      enabled: s.enabled !== false,
      pausedHosts: Array.isArray(s.pausedHosts) ? s.pausedHosts : [],
      onlyHosts: Array.isArray(s.onlyHosts) ? s.onlyHosts : [],
      captureSecrets: s.captureSecrets === true,
      language: s.language || 'auto'
    };
    if (!cfg.captureSecrets) hideNotice();
  }

  function noticeText() {
    const chosen = cfg.language && cfg.language !== 'auto'
      ? cfg.language
      : String(navigator.language || 'en').slice(0, 2).toLowerCase();
    return NOTICE_TEXT[chosen] || NOTICE_TEXT.en;
  }

  function allowed() {
    const host = location.hostname;
    if (!host || !cfg.enabled) return false;
    if (cfg.pausedHosts.includes(host)) return false;
    if (cfg.onlyHosts.length > 0 && !cfg.onlyHosts.includes(host)) return false;
    return true;
  }

  // ---------------------------------------------------------------- elements

  function isTexty(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName.toLowerCase();
    if (tag === 'textarea') return true;
    if (tag !== 'input') return false;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    return TEXT_TYPES.has(type);
  }

  function descriptor(el) {
    const tag = el.tagName.toLowerCase();
    const type = el.isContentEditable
      ? 'editable'
      : (el.getAttribute('type') || (tag === 'textarea' ? 'textarea' : 'text')).toLowerCase();

    let label = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || '';
    if (!label && el.id) {
      try {
        const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) label = l.innerText || '';
      } catch (_) { /* invalid id */ }
    }
    if (!label) {
      const wrap = el.closest('label');
      if (wrap) label = wrap.innerText || '';
    }
    if (!label) label = el.getAttribute('placeholder') || el.getAttribute('title') || '';

    return {
      tag,
      type,
      name: (el.getAttribute('name') || '').slice(0, 120),
      id: (el.id || '').slice(0, 120),
      label: String(label).replace(/\s+/g, ' ').trim().slice(0, 100),
      placeholder: (el.getAttribute('placeholder') || '').slice(0, 100)
    };
  }

  function hasSecretName(el, d) {
    const autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (/(^|\s)(cc-[a-z]+|current-password|new-password|one-time-code)/.test(autocomplete)) return true;
    const haystack = [d.name, d.id, d.label, d.placeholder, el.getAttribute('inputmode') || ''].join(' ');
    return SENSITIVE.test(haystack);
  }

  function isSecret(el, d) {
    if (d.type === 'hidden' || d.type === 'file') return true;
    if (el.closest('[data-typing-archive-ignore]')) return true;

    // The opt-in relaxes the secret heuristic but never the hidden/file rule.
    if (cfg.captureSecrets) return false;

    if (d.type === 'password') return true;
    return hasSecretName(el, d);
  }

  function valueOf(el) {
    if (el.isContentEditable) return el.innerText || '';
    return typeof el.value === 'string' ? el.value : '';
  }

  // -------------------------------------------------------------- on-page notice

  let notice = null;

  function ensureNotice() {
    if (notice && notice.isConnected) return notice;
    notice = document.createElement('div');
    notice.id = 'typing-archive-notice';
    notice.setAttribute('data-typing-archive-ignore', '');
    notice.textContent = noticeText();
    notice.style.position = 'fixed';
    notice.style.right = '14px';
    notice.style.bottom = '14px';
    notice.style.zIndex = '2147483647';
    notice.style.padding = '6px 10px';
    notice.style.borderRadius = '6px';
    notice.style.background = 'rgba(18, 19, 24, 0.92)';
    notice.style.color = '#a6acb9';
    notice.style.font = '11px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif';
    notice.style.letterSpacing = '0.1px';
    notice.style.border = '1px solid rgba(255, 255, 255, 0.10)';
    notice.style.boxShadow = '0 4px 14px rgba(0, 0, 0, 0.25)';
    notice.style.pointerEvents = 'none';
    notice.style.maxWidth = '270px';
    notice.style.opacity = '0';
    notice.style.transition = 'opacity 0.18s ease';

    const root = document.body || document.documentElement;
    if (root) root.appendChild(notice);
    return notice;
  }

  function showNotice() {
    if (!cfg.captureSecrets) return;
    const node = ensureNotice();
    // Force a frame so the fade-in is visible when first shown.
    requestAnimationFrame(() => { node.style.opacity = '1'; });
  }

  function hideNotice() {
    if (notice && notice.isConnected) notice.style.opacity = '0';
  }

  // ----------------------------------------------------------------- capture

  const state = new Map();
  const lastSent = new WeakMap();

  function schedule(el, mode, delay = 650) {
    if (!isTexty(el) || !allowed()) return;

    let entry = state.get(el);
    if (!entry) {
      entry = { startedAt: Date.now(), timer: 0, mode };
      state.set(el, entry);
    }
    entry.mode = mode;

    clearTimeout(entry.timer);
    const wait = Date.now() - entry.startedAt > 3000 ? 0 : delay;
    entry.timer = setTimeout(() => flush(el, entry.mode), wait);
  }

  function flush(el, mode) {
    const entry = state.get(el);
    if (entry) clearTimeout(entry.timer);
    state.delete(el);
    if (!allowed()) return;

    const text = valueOf(el);
    if (!text || !text.trim()) return;
    if (lastSent.get(el) === text) return;

    const d = descriptor(el);
    if (isSecret(el, d)) return;

    lastSent.set(el, text);
    try {
      chrome.runtime.sendMessage({
        type: 'typinglog:event',
        data: {
          ts: Date.now(),
          url: location.href.slice(0, 2000),
          title: (document.title || '').slice(0, 200),
          field: d,
          text: text.slice(0, MAXLEN),
          mode
        }
      }).catch(() => {});
    } catch (_) { /* extension reloaded mid-typing */ }
  }

  function flushAll() {
    for (const el of Array.from(state.keys())) {
      const entry = state.get(el);
      flush(el, entry ? entry.mode : 'typed');
    }
  }

  // ------------------------------------------------------------------ events

  document.addEventListener('input', (e) => {
    if (isTexty(e.target)) schedule(e.target, 'typed');
  }, true);

  document.addEventListener('change', (e) => {
    if (isTexty(e.target)) schedule(e.target, 'typed', 0);
  }, true);

  document.addEventListener('paste', (e) => {
    if (isTexty(e.target)) schedule(e.target, 'paste', 250);
  }, true);

  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!isTexty(el) || !cfg.captureSecrets) {
      hideNotice();
      return;
    }
    const d = descriptor(el);
    if (d.type === 'password' || hasSecretName(el, d)) showNotice();
    else hideNotice();
  }, true);

  document.addEventListener('focusout', () => hideNotice(), true);

  document.addEventListener('submit', () => setTimeout(flushAll, 0), true);

  window.addEventListener('pagehide', () => { flushAll(); hideNotice(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      flushAll();
      hideNotice();
    }
  });
})();
