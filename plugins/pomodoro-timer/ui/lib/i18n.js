// Language choice and string lookup.
//
// Adapted from pomodoro-sit-timer by 1602WinXP, MIT License.
// Copyright (c) 2026 1602WinXP. See ../../licenses/pomodoro-sit-timer-MIT.txt.
//
// The table itself is generated into strings.js; this module resolves a
// language and substitutes the {name} placeholders, as upstream's t() does.

import { LANG_KEY } from './store.js'
import { FALLBACK_LANG, STRINGS } from './strings.js'

/** Switch labels, in the order upstream's switch shows them. */
export const LANG_LABELS = { zh: '中', en: 'EN', ja: '日', ko: '한' }
export const HTML_LANG = { zh: 'zh-CN', en: 'en', ja: 'ja', ko: 'ko' }

export function resolveLang(raw) {
  // Own keys only: a stored value such as "constructor" must not select a prototype property.
  return Object.hasOwn(STRINGS, raw) ? raw : FALLBACK_LANG
}

export function loadLang() {
  let saved = null
  try {
    saved = localStorage.getItem(LANG_KEY)
  } catch {
    /* the fallback language is used for this session */
  }
  return resolveLang(saved)
}

export function saveLang(lang) {
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {
    /* the choice simply will not survive a reload */
  }
}

export function translate(lang, key, vars) {
  const value = STRINGS[resolveLang(lang)][key] ?? STRINGS[FALLBACK_LANG][key]
  if (value === undefined) return key
  if (!vars) return value
  return value.replace(/\{(\w+)\}/g, (match, name) =>
    (vars[name] === undefined ? match : String(vars[name])))
}
