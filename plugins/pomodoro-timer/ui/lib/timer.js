// The segment model: phases, the deadline clock and focus-time banking.
//
// Adapted from pomodoro-sit-timer by 1602WinXP, MIT License.
// Copyright (c) 2026 1602WinXP. See ../../licenses/pomodoro-sit-timer-MIT.txt.
//
// Upstream kept this state in its Node server and the page only rendered a
// snapshot. A side app has no backend, so the same state machine lives here as
// pure functions over one plain record, and the panel holds it in React state.

const MIN_SEC = 60
const MAX_SEC = 180 * 60
const DEFAULT_SEC = 25 * 60
export const PRESET_MINUTES = [15, 25, 45, 60]

const PHASES = ['idle', 'running', 'paused', 'reminded']

export function createState() {
  return {
    durationSec: DEFAULT_SEC,
    phase: 'idle',
    startedAt: null,
    remainingSec: DEFAULT_SEC,
    bankedMinutes: 0,
    completedSessions: 0,
    focusSec: 0,
    reminderSeq: 0,
  }
}

const count = (value, fallback) => (Number.isInteger(value) && value >= 0 ? value : fallback)

/**
 * Rebuild a record from untrusted storage. A damaged field falls back to its
 * default rather than being able to show a timer nobody started.
 */
export function sanitizeState(raw) {
  const base = createState()
  if (!raw || typeof raw !== 'object') return base
  const durationSec = Number.isInteger(raw.durationSec)
    && raw.durationSec >= MIN_SEC && raw.durationSec <= MAX_SEC
    ? raw.durationSec
    : base.durationSec
  return {
    durationSec,
    phase: PHASES.includes(raw.phase) ? raw.phase : base.phase,
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : null,
    remainingSec: count(raw.remainingSec, durationSec),
    bankedMinutes: count(raw.bankedMinutes, 0),
    completedSessions: count(raw.completedSessions, 0),
    focusSec: count(raw.focusSec, 0),
    reminderSeq: count(raw.reminderSeq, 0),
  }
}

/** The deadline of a running segment, or null. The clock is this, never a counter. */
function deadlineAt(state) {
  if (state.phase !== 'running' || state.startedAt === null) return null
  return state.startedAt + state.remainingSec * 1000
}

/** Whole seconds the current segment has been on the clock, capped at its deadline. */
export function elapsedSec(state, now) {
  const deadline = deadlineAt(state)
  if (deadline === null) return 0
  return Math.max(0, Math.floor((Math.min(now, deadline) - state.startedAt) / 1000))
}

/** What the clock shows: counted down from the deadline, so a throttled or hidden pane cannot drift. */
export function displaySec(state, now) {
  const deadline = deadlineAt(state)
  if (deadline === null) return state.remainingSec
  return Math.max(0, Math.min(state.remainingSec, Math.ceil((deadline - now) / 1000)))
}

/**
 * Bank whole elapsed minutes into the lifetime focus total.
 *
 * Idempotent: `bankedMinutes` records how many whole minutes already sit in
 * `focusSec`, so the tick, a pause and the deadline can all call this without
 * coordinating. Quantised on purpose: a 4-second fragment is worth 0 minutes.
 */
export function bank(state, now) {
  if (state.phase !== 'running') return state
  const whole = Math.floor(elapsedSec(state, now) / 60)
  if (whole <= state.bankedMinutes) return state
  return {
    ...state,
    focusSec: state.focusSec + (whole - state.bankedMinutes) * 60,
    bankedMinutes: whole,
  }
}

/** The sub-minute remainder still on the clock, for the focus readout. */
export function liveSec(state, now) {
  if (state.phase !== 'running') return 0
  return Math.max(0, elapsedSec(state, now) - state.bankedMinutes * 60)
}

/** Idle or reminded opens a fresh full segment; paused resumes the same one. */
export function start(state, now) {
  if (state.phase === 'running') return state
  return {
    ...state,
    phase: 'running',
    startedAt: now,
    remainingSec: state.phase === 'paused' ? state.remainingSec : state.durationSec,
    bankedMinutes: 0,
  }
}

/** Freeze at the leftover instead of throwing the segment away. */
export function pause(state, now) {
  if (state.phase !== 'running') return state
  const banked = bank(state, now)
  return {
    ...banked,
    phase: 'paused',
    startedAt: null,
    bankedMinutes: 0,
    remainingSec: Math.max(0, banked.remainingSec - elapsedSec(banked, now)),
  }
}

/** Back to a full idle timer. A segment interrupted by a reload is not a completed one. */
export function resetSegment(state) {
  return {
    ...state,
    phase: 'idle',
    startedAt: null,
    bankedMinutes: 0,
    remainingSec: state.durationSec,
  }
}

export function discard(state) {
  if (state.phase !== 'paused') return state
  return resetSegment(state)
}

/** The deadline passed: bank the segment, count it, and wait for an explicit start. */
export function fireReminder(state, now) {
  if (state.phase !== 'running') return state
  const banked = bank(state, now)
  return {
    ...banked,
    phase: 'reminded',
    completedSessions: banked.completedSessions + 1,
    startedAt: null,
    bankedMinutes: 0,
    remainingSec: 0,
    reminderSeq: banked.reminderSeq + 1,
  }
}

/** One reconcile pass: bank what the segment earned, then fire if the deadline has passed. */
export function tick(state, now) {
  if (state.phase !== 'running') return state
  const banked = bank(state, now)
  return now >= banked.startedAt + banked.remainingSec * 1000 ? fireReminder(banked, now) : banked
}

/**
 * A segment's length is frozen when it starts, so a new setting retimes the
 * next segment only. An out-of-range value leaves the record untouched.
 */
export function setDuration(state, seconds) {
  if (!Number.isInteger(seconds) || seconds < MIN_SEC || seconds > MAX_SEC) return state
  return {
    ...state,
    durationSec: seconds,
    remainingSec: state.phase === 'idle' ? seconds : state.remainingSec,
  }
}

/** Minutes typed into the field as a segment length in seconds, or null when out of range. */
export function parseMinutes(text) {
  const minutes = Number(text)
  if (!Number.isFinite(minutes) || minutes * 60 < MIN_SEC || minutes * 60 > MAX_SEC) return null
  return Math.round(minutes) * 60
}

export function clearStats(state) {
  return { ...state, completedSessions: 0, focusSec: 0 }
}
