// js/i18n.js — thin browser wrapper over the shared pure-logic dictionary
// (web/logic/strings.mjs), which is also exercised by node tests.
import { STRINGS, translate as t0, patternName as pn, LANGS, DEFAULT_LANG } from '../logic/strings.mjs';

const LANG_KEY = 'lp.lang';
let lang = DEFAULT_LANG;
try {
  const saved = localStorage.getItem(LANG_KEY);
  if (saved && LANGS.includes(saved)) lang = saved;
  else if (navigator.language && navigator.language.toLowerCase().startsWith('en')) lang = 'en';
} catch { /* private mode */ }

const listeners = new Set();

export function getLang() { return lang; }

export function setLang(next) {
  if (!LANGS.includes(next) || next === lang) return;
  lang = next;
  try { localStorage.setItem(LANG_KEY, lang); } catch { /* ignore */ }
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  applyDom(document);
  for (const fn of listeners) { try { fn(lang); } catch { /* listener errors isolated */ } }
}

export function toggleLang() { setLang(lang === 'zh' ? 'en' : 'zh'); }
export function onLang(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function t(key, vars) { return t0(lang, key, vars); }
export function patternLabel(id) { return pn(id, lang); }

// Translate every [data-i18n] / [data-i18n-ph] / [data-i18n-title] node.
export function applyDom(root = document) {
  root.querySelectorAll?.('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    const text = t(key);
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') el.placeholder = text;
    else el.textContent = text;
  });
  root.querySelectorAll?.('[data-i18n-ph]').forEach((el) => {
    el.placeholder = t(el.getAttribute('data-i18n-ph'));
  });
  root.querySelectorAll?.('[data-i18n-title]').forEach((el) => {
    el.title = t(el.getAttribute('data-i18n-title'));
    el.setAttribute('aria-label', el.title);
  });
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}

export function knownKeys() { return Object.keys(STRINGS); }
