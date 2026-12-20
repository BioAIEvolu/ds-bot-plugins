// Behaviour of the segment model: phases, the deadline clock and banking.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  bank, clearStats, createState, discard, displaySec, elapsedSec, fireReminder,
  liveSec, parseMinutes, pause, resetSegment, sanitizeState, setDuration, start, tick,
} from '../ui/lib/timer.js'

const T0 = 1_700_000_000_000
const at = seconds => T0 + seconds * 1000

test('idle opens a fresh full segment and a pause freezes the leftover', () => {
  const idle = createState()
  assert.equal(idle.phase, 'idle')
  assert.equal(displaySec(idle, T0), 1500)

  const running = start(idle, T0)
  assert.equal(running.phase, 'running')
  assert.equal(displaySec(running, T0), 1500)
  assert.equal(displaySec(running, at(90)), 1410)

  const paused = pause(running, at(90))
  assert.equal(paused.phase, 'paused')
  assert.equal(paused.startedAt, null)
  assert.equal(paused.remainingSec, 1410)
  assert.equal(displaySec(paused, at(600)), 1410, 'a paused clock does not run')
})

test('paused resumes the same segment, and discard is offered only while paused', () => {
  const running = start(createState(), T0)
  const paused = pause(running, at(90))

  const resumed = start(paused, at(600))
  assert.equal(resumed.phase, 'running')
  assert.equal(resumed.remainingSec, 1410, 'the resumed segment keeps its leftover')
  assert.equal(displaySec(resumed, at(600)), 1410)
  assert.equal(displaySec(resumed, at(600 + 1410)), 0, 'the deadline moved with the pause')

  assert.equal(discard(running), running, 'a running segment cannot be discarded')
  const idle = discard(paused)
  assert.equal(idle.phase, 'idle')
  assert.equal(idle.remainingSec, 1500)
  assert.equal(idle.startedAt, null)
})

test('the deadline banks the whole segment, counts it once and waits for a start', () => {
  const running = start(createState(), T0)

  const early = tick(running, at(1499))
  assert.equal(early.phase, 'running', 'one second short of the deadline is still running')
  assert.equal(early.focusSec, 1440)

  const reminded = tick(running, at(1500))
  assert.equal(reminded.phase, 'reminded')
  assert.equal(reminded.completedSessions, 1)
  assert.equal(reminded.focusSec, 1500)
  assert.equal(reminded.remainingSec, 0)
  assert.equal(reminded.reminderSeq, 1)
  assert.equal(displaySec(reminded, at(9999)), 0, 'reminded has no timer of its own')
  assert.equal(tick(reminded, at(9999)), reminded, 'a reminder never fires twice')

  const next = start(reminded, at(9999))
  assert.equal(next.phase, 'running')
  assert.equal(next.remainingSec, 1500, 'reminded opens a fresh full segment')
  assert.equal(next.completedSessions, 1)
})

test('banking is idempotent and quantised to whole minutes', () => {
  const running = start(createState(), T0)
  assert.equal(bank(running, at(4)), running, 'a 4-second fragment is worth 0 minutes')

  const once = bank(running, at(125))
  assert.equal(once.focusSec, 120)
  assert.equal(once.bankedMinutes, 2)
  assert.equal(bank(once, at(125)), once, 'banking the same instant twice changes nothing')
  assert.equal(bank(once, at(179)).focusSec, 120, 'the third minute is not whole yet')

  const third = bank(once, at(180))
  assert.equal(third.focusSec, 180)
  assert.equal(third.bankedMinutes, 3)

  // A pause, the tick and the deadline all bank without coordinating.
  assert.equal(pause(running, at(125)).focusSec, 120)
  assert.equal(tick(running, at(125)).focusSec, 120)
  assert.equal(fireReminder(running, at(4000)).focusSec, 1500,
    'a call long past the deadline banks the segment and not a second more')
})

test('the focus readout is banked minutes plus the remainder on the clock', () => {
  const running = bank(start(createState(), T0), at(125))
  assert.equal(liveSec(running, at(125)), 5)
  assert.equal(running.focusSec + liveSec(running, at(125)), 125)
  assert.equal(liveSec(pause(running, at(125)), at(125)), 0, 'nothing is live outside a running segment')
})

test('a discarded segment still credits the focus time it ran', () => {
  const paused = pause(start(createState(), T0), at(200))
  assert.equal(paused.focusSec, 180)

  const idle = discard(paused)
  assert.equal(idle.phase, 'idle')
  assert.equal(idle.focusSec, 180, 'the minutes it ran stay in the total')
  assert.equal(idle.bankedMinutes, 0)
  assert.equal(idle.completedSessions, 0, 'only a segment that reached the deadline counts')
})

test('a new duration applies to the next segment only', () => {
  const idle = setDuration(createState(), 45 * 60)
  assert.equal(idle.durationSec, 2700)
  assert.equal(idle.remainingSec, 2700, 'an idle timer takes the new length at once')

  const running = start(idle, T0)
  const retimed = setDuration(running, 15 * 60)
  assert.equal(retimed.durationSec, 900)
  assert.equal(retimed.remainingSec, 2700, 'the running segment keeps its length')
  assert.equal(displaySec(retimed, at(60)), 2640)

  const paused = pause(running, at(60))
  assert.equal(setDuration(paused, 60 * 60).remainingSec, 2640, 'a paused segment keeps its length too')
  assert.equal(start(setDuration(paused, 60 * 60), at(120)).remainingSec, 2640)

  const reminded = fireReminder(running, at(2700))
  assert.equal(start(setDuration(reminded, 60 * 60), at(3000)).remainingSec, 3600,
    'the segment after that gets the new length')

  assert.equal(setDuration(idle, 30), idle, 'below the range')
  assert.equal(setDuration(idle, 10801), idle, 'above the range')
  assert.equal(setDuration(idle, 1500.5), idle, 'not a whole number of seconds')
})

test('clear-stats zeroes both counters without touching the timer', () => {
  const running = bank(start(createState(), T0), at(125))
  const cleared = clearStats(running)

  assert.equal(cleared.completedSessions, 0)
  assert.equal(cleared.focusSec, 0)
  assert.equal(cleared.phase, 'running')
  assert.equal(cleared.startedAt, running.startedAt)
  assert.equal(cleared.remainingSec, running.remainingSec)
  assert.equal(cleared.bankedMinutes, running.bankedMinutes,
    'the running segment keeps what it already banked, so it only adds new minutes')
  assert.equal(bank(cleared, at(185)).focusSec, 60)
})

test('the clock is a deadline, so a throttled or hidden pane cannot drift it', () => {
  const running = start(createState(), T0)
  // No tick ran for ten minutes; the reading still comes from the deadline.
  assert.equal(displaySec(running, at(600)), 900)
  assert.equal(elapsedSec(running, at(600)), 600)

  const late = tick(running, at(4000))
  assert.equal(late.phase, 'reminded')
  assert.equal(late.focusSec, 1500)
  assert.equal(late.completedSessions, 1)
})

test('a reload reopens as a full idle segment', () => {
  const running = bank(start(createState(), T0), at(125))
  const reopened = resetSegment(sanitizeState(JSON.parse(JSON.stringify(running))))

  assert.equal(reopened.phase, 'idle')
  assert.equal(reopened.startedAt, null)
  assert.equal(reopened.bankedMinutes, 0)
  assert.equal(reopened.remainingSec, 1500)
  assert.equal(reopened.focusSec, 120, 'banked minutes survive; the unfinished segment is not credited')

  const damaged = resetSegment(sanitizeState({
    durationSec: 5, phase: 'running', startedAt: 'now', remainingSec: -3,
    bankedMinutes: -1, completedSessions: -1, focusSec: 'x', reminderSeq: 1.5,
  }))
  assert.equal(damaged.durationSec, 1500)
  assert.equal(damaged.phase, 'idle')
  assert.equal(damaged.startedAt, null)
  assert.equal(damaged.remainingSec, 1500)
  assert.equal(damaged.bankedMinutes, 0)
  assert.equal(damaged.completedSessions, 0)
  assert.equal(damaged.focusSec, 0)
  assert.equal(damaged.reminderSeq, 0)

  assert.deepEqual(resetSegment(sanitizeState(null)), createState())
  assert.deepEqual(resetSegment(sanitizeState('not a record')), createState())
})

test('the duration field accepts whole minutes from 1 to 180', () => {
  assert.equal(parseMinutes('25'), 1500)
  assert.equal(parseMinutes('1'), 60)
  assert.equal(parseMinutes('180'), 10800)
  assert.equal(parseMinutes('179.6'), 10800)
  assert.equal(parseMinutes('0'), null)
  assert.equal(parseMinutes('181'), null)
  assert.equal(parseMinutes(''), null)
  assert.equal(parseMinutes('abc'), null)
})

test('clock rollback never inflates remainingSec or displaySec beyond the segment length', () => {
  const running = start(createState(), T0)
  const earlier = T0 - 300_000
  assert.equal(elapsedSec(running, earlier), 0)
  assert.equal(displaySec(running, earlier), 1500)
  const paused = pause(running, earlier)
  assert.equal(paused.remainingSec, 1500, 'pause must clamp negative elapsed time on clock rollback')
})
