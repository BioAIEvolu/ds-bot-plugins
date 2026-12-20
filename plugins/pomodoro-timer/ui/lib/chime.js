// The synthesised reminder chime.
//
// Adapted from pomodoro-sit-timer by 1602WinXP, MIT License.
// Copyright (c) 2026 1602WinXP. See ../../licenses/pomodoro-sit-timer-MIT.txt.
//
// The notes, their offsets and the gain envelope are upstream's built-in
// chime, unchanged. No audio file is shipped: the upstream .wav files have no
// declared provenance, so the port keeps only what the page synthesised.

const NOTES = [
  [783.99, 0],
  [1046.5, 0.16],
  [1318.51, 0.32],
]

let audioCtx = null

export function getAudioContext() {
  if (audioCtx) {
    if (audioCtx.state === 'closed') {
      audioCtx = null
    } else {
      if (audioCtx.state === 'suspended') {
        try { audioCtx.resume()?.catch?.(() => {}) } catch {}
      }
      return audioCtx
    }
  }
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
  if (!Ctor) return null
  try {
    audioCtx = new Ctor()
  } catch {
    return null
  }
  return audioCtx
}

/**
 * Release the shared AudioContext and drop the singleton reference so
 * deactivating or unmounting the pane does not leak renderer audio threads.
 */
export function closeAudio() {
  const ctx = audioCtx
  audioCtx = null
  if (!ctx || ctx.state === 'closed') return
  try {
    ctx.close?.()?.catch?.(() => {})
  } catch {}
}

/**
 * A browser only lets a context start inside a user gesture, so the panel calls
 * this from its own controls. Without it the first reminder is silently dropped.
 */
export function unlockAudio() {
  const ctx = getAudioContext()
  if (ctx && ctx.state === 'suspended') {
    try { ctx.resume()?.catch?.(() => {}) } catch {}
  }
}

export function playChime() {
  const ctx = getAudioContext()
  if (!ctx || ctx.state === 'closed') return
  try {
    const now = ctx.currentTime + 0.02
    for (const [frequency, offset] of NOTES) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      const startAt = now + offset
      osc.type = 'sine'
      osc.frequency.setValueAtTime(frequency, startAt)
      gain.gain.setValueAtTime(0.0001, startAt)
      gain.gain.exponentialRampToValueAtTime(0.22, startAt + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.6)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(startAt)
      osc.stop(startAt + 0.65)
    }
  } catch {
    if (audioCtx === ctx && ctx.state === 'closed') audioCtx = null
  }
}
