// Saved city pair and clock format.
//
// Adapted from A/时差保安 (timezone-guard) by FineCat, MIT License.
// Copyright (c) 2026 FineCat. See ../../licenses/timezone-guard-MIT.txt.
//
// The storage key is new: the original page kept its preferences under a key of
// its own, and this app must not collide with anything the host already stores.

import { CITIES } from './cities.js'
import { resolveZone, STORAGE_KEY } from './time.js'

export const DEFAULT_TARGET = {
  zone: 'America/Los_Angeles',
  title: '洛杉矶',
  en: 'Los Angeles',
  abbr: 'LA',
  countryZh: '美国',
  countryEn: 'United States',
}

export const DEFAULT_HOME = {
  zone: 'Asia/Shanghai',
  title: '上海',
  en: 'Shanghai',
  abbr: '',
  countryZh: '中国',
  countryEn: 'China',
}

/**
 * Rebuild the display fields from the zone. A saved record can be missing a
 * field or hold the wrong type; spreading it as-is could show "洛杉矶" over a
 * Tokyo clock, so every field is checked and refilled from the city table.
 */
export function normalizeCity(raw, fallback) {
  if (!raw || typeof raw !== 'object') return { ...fallback }
  const zone = resolveZone(raw.zone)
  if (!zone) return { ...fallback }

  const known = CITIES.find(c => resolveZone(c.zone) === zone)
  const fallbackTitle = known ? known.zh : zone.split('/').pop().replace(/_/g, ' ')
  const text = (value, dflt) => (typeof value === 'string' && value.trim() ? value : dflt)

  return {
    zone,
    title: text(raw.title, fallbackTitle),
    en: text(raw.en, known ? known.en : ''),
    abbr: text(raw.abbr, known ? known.abbr || '' : ''),
    countryZh: text(raw.countryZh, known ? known.countryZh : ''),
    countryEn: text(raw.countryEn, known ? known.countryEn : ''),
  }
}

/** Read the saved preferences, falling back to the defaults. */
export function loadPrefs() {
  const prefs = {
    target: { ...DEFAULT_TARGET },
    home: { ...DEFAULT_HOME },
    clockFormat: '12h',
  }
  let raw = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch {
    return prefs
  }
  if (!raw) return prefs
  try {
    const saved = JSON.parse(raw)
    if (saved && typeof saved === 'object') {
      if (saved.target) prefs.target = normalizeCity(saved.target, DEFAULT_TARGET)
      if (saved.home) prefs.home = normalizeCity(saved.home, DEFAULT_HOME)
      if (saved.clockFormat === '12h' || saved.clockFormat === '24h') prefs.clockFormat = saved.clockFormat
    }
  } catch {
    /* a damaged record falls back to the defaults */
  }
  return prefs
}

/** Save the preferences; storage being unavailable must not break the panel. */
export function savePrefs(prefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      target: prefs.target,
      home: prefs.home,
      clockFormat: prefs.clockFormat,
    }))
  } catch {
    /* preferences simply will not survive a reload */
  }
}
