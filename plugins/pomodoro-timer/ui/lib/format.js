// Clock, focus and minute formatting.
//
// Adapted from pomodoro-sit-timer by 1602WinXP, MIT License.
// Copyright (c) 2026 1602WinXP. See ../../licenses/pomodoro-sit-timer-MIT.txt.

import { translate } from './i18n.js'

export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m)
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export function formatFocus(totalSeconds, lang) {
  const h = Math.floor(totalSeconds / 3600)
  // Floor, not round: the total is banked in whole minutes, so rounding here
  // would flip the readout to the next minute half a minute early.
  const m = Math.floor((totalSeconds % 3600) / 60)
  if (h <= 0) return translate(lang, 'unit.m', { n: m })
  if (m === 0) return translate(lang, 'unit.h', { n: h })
  return translate(lang, 'unit.h', { n: h }) + translate(lang, 'unit.m', { n: m })
}

export function formatMinutes(sec, lang) {
  const m = sec / 60
  return translate(lang, 'unit.minutes', { n: m % 1 === 0 ? String(m) : m.toFixed(1) })
}

/**
 * Split a hint that carries <kbd> markup into text and key parts, so the panel
 * renders elements instead of injecting the string as HTML.
 */
export function splitKbd(text) {
  return text
    .split(/<kbd>(.*?)<\/kbd>/)
    .map((part, index) => ({ text: part, key: index % 2 === 1 }))
    .filter(part => part.text !== '')
}
