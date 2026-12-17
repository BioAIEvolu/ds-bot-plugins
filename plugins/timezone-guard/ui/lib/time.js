// Pure time calculations for the Timezone Guard side app.
//
// Adapted from A/时差保安 (timezone-guard) by FineCat, MIT License.
// Copyright (c) 2026 FineCat. See ../../licenses/timezone-guard-MIT.txt.
//
// The rules are unchanged: zone normalisation, band thresholds, offset parsing,
// difference wording and calendar-day delta. The UMD wrapper is gone because the
// side app and its tests both import this module.

/** Interface preferences live under this localStorage key. */
export const STORAGE_KEY = 'ds-bot-plugin-timezone-guard:prefs'

/**
 * Some IANA names exist only in newer tzdata (Europe/Kyiv vs Europe/Kiev,
 * Asia/Kolkata vs Asia/Calcutta …). Each has a fallback so a usable zone is
 * always found.
 *
 * Read through Object.hasOwn: a name such as "constructor" or "toString" would
 * otherwise pick up an inherited function, and spreading that throws before the
 * try/catch below ever runs.
 */
const ZONE_FALLBACKS = {
  'Europe/Kyiv': ['Europe/Kiev'],
  'Asia/Ho_Chi_Minh': ['Asia/Saigon'],
  'Asia/Kolkata': ['Asia/Calcutta'],
  'America/Montreal': ['America/Toronto'],
  'America/Argentina/Buenos_Aires': ['America/Rosario'],
}

const resolvedZoneCache = new Map()

/**
 * A zone ID this runtime really accepts, or null.
 *
 * A city's zone name is not always a real zone: San Francisco and Seattle have no
 * America/* zone of their own and Munich has no Europe/Munich, so those cities
 * must resolve to their country's zone or Intl throws a RangeError.
 */
export function resolveZone(zone) {
  if (typeof zone !== 'string' || !zone) return null
  const trimmed = zone.trim()
  if (!trimmed) return null
  if (resolvedZoneCache.has(trimmed)) return resolvedZoneCache.get(trimmed)
  let resolved = null
  const fallbacks = Object.hasOwn(ZONE_FALLBACKS, trimmed) ? ZONE_FALLBACKS[trimmed] : []
  const candidates = [trimmed, ...fallbacks]
  for (const candidate of candidates) {
    try {
      // The canonical ID keeps "same zone" comparisons stable across spellings.
      resolved = new Intl.DateTimeFormat('en-US', { timeZone: candidate }).resolvedOptions().timeZone || candidate
      break
    } catch {
      /* try the next candidate */
    }
  }
  resolvedZoneCache.set(trimmed, resolved)
  return resolved
}

/** Chinese period names instead of AM/PM: 凌晨 / 上午 / 下午 / 晚上. */
export function periodOf(hour) {
  if (hour < 6) return '凌晨'
  if (hour < 12) return '上午'
  if (hour < 18) return '下午'
  return '晚上'
}

/**
 * Fixed thresholds: green 09–18, yellow 18–22, red 22–06; early morning 06–09
 * counts as yellow. Returns the band key; the wording lives in bands.js.
 */
export function bandOf(hour, minute) {
  const t = hour * 60 + minute
  if (t >= 22 * 60 || t < 6 * 60) return 'night'
  if (t < 9 * 60) return 'dawn'
  if (t < 18 * 60) return 'day'
  return 'dusk'
}

/** Parse "GMT-07:00" / "GMT+05:30" / "GMT" into minutes. */
export function parseOffset(text) {
  if (!text || text === 'GMT' || text === 'UTC') return 0
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(text)
  if (!m) return 0
  const sign = m[1] === '-' ? -1 : 1
  return sign * (Number(m[2]) * 60 + Number(m[3] || 0))
}

/**
 * Difference wording. Whole hours read "约 N 小时"; a 45-minute offset gets an
 * exact hours + minutes so it can be checked against the two clocks beside it.
 *
 * Plain text with no leading or trailing space: whether a space is needed after
 * "快" is the caller's business.
 */
export function formatDiff(diffMinutes) {
  const abs = Math.abs(diffMinutes)
  const hours = Math.floor(abs / 60)
  const minutes = abs % 60
  if (minutes === 0) return '约 ' + hours + ' 小时'
  return hours > 0 ? hours + ' 小时 ' + minutes + ' 分钟' : minutes + ' 分钟'
}

/** Calendar days between the target date and the home date. */
export function dayDelta(target, home) {
  const t = Date.UTC(target.year, target.month - 1, target.day)
  const h = Date.UTC(home.year, home.month - 1, home.day)
  return Math.round((t - h) / 86400000)
}
