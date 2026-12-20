// The one-line time difference between the two cities.
//
// Adapted from A/时差保安 (timezone-guard) by FineCat, MIT License.
// Copyright (c) 2026 FineCat. See ../../licenses/timezone-guard-MIT.txt.

import { dayDelta, formatDiff } from './time.js'

/**
 * @param {{ target: object, home: object, targetCity: object, homeCity: object }} input
 *   target / home are zonedInfo() readings, targetCity / homeCity the saved cities.
 */
export function describeDifference({ target, home, targetCity, homeCity }) {
  if (targetCity.zone === homeCity.zone) return '两边同一时区，时间完全一致'
  const diffMinutes = home.offsetMinutes - target.offsetMinutes
  // Same offset right now but not the same zone (Los Angeles and Phoenix): they
  // part ways at a daylight-saving switch, so "same zone" would be wrong.
  if (diffMinutes === 0) return '当前时差 0 小时（此刻同步）'
  // The subject is always the zone that is ahead, so the verb is always "快".
  // Following the sign instead produced "上海比洛杉矶慢约 15 小时".
  const homeAhead = diffMinutes > 0
  const ahead = homeAhead ? homeCity.title : targetCity.title
  const behind = homeAhead ? targetCity.title : homeCity.title
  // formatDiff returns plain text: "约 15 小时" is self-separating, while
  // "5 小时 45 分钟" would run into "快".
  const gap = diffMinutes % 60 === 0 ? '' : ' '
  const parts = [`${ahead}比${behind}快${gap}${formatDiff(diffMinutes)}`]
  const days = dayDelta(target, home)
  if (days < 0) parts.push('对方还在昨天')
  else if (days > 0) parts.push('对方那边已是明天')
  return parts.join(' · ')
}
