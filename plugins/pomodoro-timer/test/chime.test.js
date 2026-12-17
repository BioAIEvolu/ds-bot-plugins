// The synthesised chime: the note schedule the upstream page plays.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { getAudioContext, playChime, unlockAudio } from '../ui/lib/chime.js'

class FakeAudioContext {
  constructor() {
    this.state = 'suspended'
    this.currentTime = 10
    this.destination = { kind: 'destination' }
    this.oscillators = []
    this.gains = []
  }

  resume() {
    this.state = 'running'
    return Promise.resolve()
  }

  createOscillator() {
    const calls = []
    const osc = {
      type: 'sine',
      frequency: { setValueAtTime: (value, at) => calls.push(['frequency', value, at]) },
      connect: () => calls.push(['connect']),
      start: at => calls.push(['start', at]),
      stop: at => calls.push(['stop', at]),
      calls,
    }
    this.oscillators.push(osc)
    return osc
  }

  createGain() {
    const calls = []
    const gain = {
      gain: {
        setValueAtTime: (value, at) => calls.push(['set', value, at]),
        exponentialRampToValueAtTime: (value, at) => calls.push(['ramp', value, at]),
      },
      connect: () => calls.push(['connect']),
      calls,
    }
    this.gains.push(gain)
    return gain
  }
}

const close = (actual, expected) => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`)
}

before(() => { globalThis.AudioContext = FakeAudioContext })
after(() => { delete globalThis.AudioContext })

test('unlocking resumes a suspended context', () => {
  const ctx = getAudioContext()
  assert.equal(ctx.state, 'suspended')
  unlockAudio()
  assert.equal(ctx.state, 'running')
  assert.equal(getAudioContext(), ctx, 'one context is kept for the session')
})

test('the chime plays three sine notes with the upstream envelope', () => {
  const ctx = getAudioContext()
  playChime()

  const base = ctx.currentTime + 0.02
  const expected = [[783.99, 0], [1046.5, 0.16], [1318.51, 0.32]]
  assert.equal(ctx.oscillators.length, expected.length)
  assert.equal(ctx.gains.length, expected.length)

  expected.forEach(([frequency, offset], index) => {
    const startAt = base + offset
    const osc = ctx.oscillators[index]
    const gain = ctx.gains[index]

    assert.equal(osc.type, 'sine')
    assert.deepEqual(osc.calls.map(call => call[0]), ['frequency', 'connect', 'start', 'stop'])
    assert.equal(osc.calls[0][1], frequency)
    close(osc.calls[0][2], startAt)
    close(osc.calls[2][1], startAt)
    close(osc.calls[3][1], startAt + 0.65)

    assert.deepEqual(gain.calls.map(call => call[0]), ['set', 'ramp', 'ramp', 'connect'])
    assert.equal(gain.calls[0][1], 0.0001)
    close(gain.calls[0][2], startAt)
    assert.equal(gain.calls[1][1], 0.22)
    close(gain.calls[1][2], startAt + 0.03)
    assert.equal(gain.calls[2][1], 0.0001)
    close(gain.calls[2][2], startAt + 0.6)
  })
})
