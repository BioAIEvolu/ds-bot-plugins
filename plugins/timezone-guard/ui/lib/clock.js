// Clock readings for one zone at one instant.
//
// Adapted from A/时差保安 (timezone-guard) by FineCat, MIT License.
// Copyright (c) 2026 FineCat. See ../../licenses/timezone-guard-MIT.txt.

import { parseOffset, periodOf, resolveZone } from './time.js'

const FORMATTERS = new Map()

function getFormatters(timeZone) {
  let f = FORMATTERS.get(timeZone)
  if (!f) {
    f = {
      numeric: new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        weekday: 'short',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZoneName: 'short',
      }),
      weekday: new Intl.DateTimeFormat('zh-CN', { timeZone, weekday: 'short' }),
      offset: new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }),
    }
    FORMATTERS.set(timeZone, f)
  }
  return f
}

const pad = n => String(n).padStart(2, '0')

/**
 * Everything the panel shows about a zone at `date`. An unusable zone falls
 * back to UTC rather than throwing, so one bad saved value cannot blank the pane.
 */
export function zonedInfo(timeZone, date) {
  const zone = resolveZone(timeZone) || 'UTC'
  const f = getFormatters(zone)
  const parts = {}
  for (const part of f.numeric.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = part.value
  }
  const offsetPart = f.offset.formatToParts(date).find(p => p.type === 'timeZoneName')

  const hour = Number(parts.hour)
  const minute = Number(parts.minute)
  const second = Number(parts.second)

  return {
    time24: `${pad(hour)}:${pad(minute)}:${pad(second)}`,
    time12: `${pad(hour % 12 === 0 ? 12 : hour % 12)}:${pad(minute)}:${pad(second)}`,
    period: periodOf(hour),
    date: `${Number(parts.month)}月${Number(parts.day)}日 ${f.weekday.format(date)}`,
    zoneLabel: parts.timeZoneName || '',
    offsetMinutes: parseOffset(offsetPart ? offsetPart.value : ''),
    hour,
    minute,
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
  }
}
