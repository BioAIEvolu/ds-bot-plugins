// Persistence for the timer, the stats and the language choice.
//
// Adapted from pomodoro-sit-timer by 1602WinXP, MIT License.
// Copyright (c) 2026 1602WinXP. See ../../licenses/pomodoro-sit-timer-MIT.txt.
//
// Upstream wrote a state.json from its Node server. A side app has no backend,
// so the record lives in the host renderer's localStorage under keys that
// cannot collide with anything the host stores.

import { resetSegment, sanitizeState } from './timer.js'

export const STATE_KEY = 'ds-bot-plugin-pomodoro-timer:state'
export const LANG_KEY = 'ds-bot-plugin-pomodoro-timer:lang'

/** The saved record, always reopened as a full idle segment. */
export function loadState() {
  let saved = null
  try {
    const raw = localStorage.getItem(STATE_KEY)
    if (raw) saved = JSON.parse(raw)
  } catch {
    /* an unreadable record falls back to the defaults */
  }
  return resetSegment(sanitizeState(saved))
}

export function saveState(state) {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state))
  } catch {
    /* the panel keeps working; the record just will not survive a reload */
  }
}
