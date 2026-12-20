// Verdict wording for the Timezone Guard side app.
//
// Adapted from A/时差保安 (timezone-guard) by FineCat, MIT License.
// Copyright (c) 2026 FineCat. See ../../licenses/timezone-guard-MIT.txt.

import { bandOf as bandKeyOf } from './time.js'

/**
 * Fixed thresholds for every city:
 *   09:00–18:00 day (green)
 *   18:00–22:00 evening (yellow)
 *   22:00–06:00 night (red)
 * 06:00–09:00 early morning is yellow: they have just woken up.
 *
 * tone names the segment in the hour strip and sky picks the icon (sun, half sun
 * on the horizon, moon) so the city icon and the 24 cells share one shape set.
 */
export const BAND_COPY = {
  day: {
    label: '白天',
    color: 'green',
    verdict: '现在可以聊',
    range: '09:00–18:00',
    advice: '正常聊，不用刻意',
    tone: 'day',
    sky: 'sun',
  },
  dawn: {
    label: '清晨',
    color: 'yellow',
    verdict: '先别展开',
    range: '06:00–09:00',
    advice: '刚醒不久，别堆长消息',
    tone: 'dusk',
    sky: 'dusk',
  },
  dusk: {
    label: '傍晚',
    color: 'yellow',
    verdict: '短聊就好',
    range: '18:00–22:00',
    advice: '仍可聊，偏下班口味',
    tone: 'dusk',
    sky: 'dusk',
  },
  night: {
    label: '深夜',
    color: 'red',
    verdict: '先睡，别发',
    range: '22:00–06:00',
    advice: '大概率已睡，不建议开口',
    tone: 'night',
    sky: 'moon',
  },
}

/** The band a local time falls in, with its wording. */
export function bandOf(hour, minute) {
  return BAND_COPY[bandKeyOf(hour, minute)]
}

/** green < yellow < red, for comparing how late each side is. */
export const SEVERITY = { green: 0, yellow: 1, red: 2 }

/** A note about the reader's own side, only when it is the later one. */
export function extraNote(band, homeBand) {
  if (SEVERITY[homeBand.color] > SEVERITY[band.color]) {
    // Not "later than them": 01:43 next to 13:43 would contradict the clocks.
    return `你自己也是${homeBand.label}，比对方更该休息，长对话先收着。`
  }
  if (homeBand.color === 'red' && band.color === 'red') {
    return '你俩都在深夜，同步作息反而最自然。'
  }
  return ''
}
