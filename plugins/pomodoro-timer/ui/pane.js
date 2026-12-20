// The Pomodoro sit timer side app pane.
//
// Adapted from pomodoro-sit-timer by 1602WinXP, MIT License.
// Copyright (c) 2026 1602WinXP. See ../licenses/pomodoro-sit-timer-MIT.txt.
//
// One work segment at a time, a chime when its deadline passes, and stats that
// accrue while it runs. What changed for the sidebar: React instead of direct
// DOM, host theme tokens instead of an own theme, localStorage instead of a
// Node server, and a synthesised chime instead of the upstream .wav files.

import { closeAudio, playChime, unlockAudio } from './lib/chime.js'
import { formatClock, formatFocus, formatMinutes, splitKbd } from './lib/format.js'
import { AlertIcon } from './lib/icons.js'
import { HTML_LANG, LANG_LABELS, loadLang, saveLang, translate } from './lib/i18n.js'
import { loadState, saveState } from './lib/store.js'
import {
  clearStats, discard, displaySec, liveSec, parseMinutes, pause, PRESET_MINUTES,
  setDuration, start, tick,
} from './lib/timer.js'

const LANG_CODES = Object.keys(LANG_LABELS)

let fieldSeq = 0

export function createPane(React) {
  const h = React.createElement
  const { useEffect, useRef, useState } = React

  return function PomodoroTimerPane({ visible, active }) {
    const [state, setState] = useState(loadState)
    const [lang, setLang] = useState(loadLang)
    const [now, setNow] = useState(() => Date.now())
    const [draft, setDraft] = useState(() => String(state.durationSec / 60))
    const [error, setError] = useState('')
    const [confirming, setConfirming] = useState(false)
    const primaryRef = useRef(null)
    const cancelRef = useRef(null)
    const resetRef = useRef(null)
    const wasConfirming = useRef(false)
    const fieldId = useRef(null)
    // Seeded from the saved record, so a reload never replays a chime that
    // already sounded and no extra storage key is needed to remember it.
    const chimedSeq = useRef(state.reminderSeq)
    if (fieldId.current === null) fieldId.current = `pmt-minutes-${++fieldSeq}`

    useEffect(() => { saveState(state) }, [state])
    useEffect(() => { saveLang(lang) }, [lang])
    useEffect(() => () => closeAudio(), [])

    // Deliberate deviation from the host's "no work while hidden" rule: the
    // deadline check keeps running while the pane is hidden, because a sit
    // reminder that only fires when the user happens to look at the sidebar is
    // not a reminder. Rendering is still gated below, and the clock is a
    // deadline, so a throttled interval cannot drift it.
    useEffect(() => {
      if (state.phase !== 'running') return undefined
      const run = () => {
        const at = Date.now()
        setNow(at)
        setState(prev => tick(prev, at))
      }
      const timer = setInterval(run, 1000)
      return () => clearInterval(timer)
    }, [state.phase])

    useEffect(() => {
      if (state.reminderSeq <= chimedSeq.current) return
      chimedSeq.current = state.reminderSeq
      playChime()
    }, [state.reminderSeq])

    // The button that opens the confirmation unmounts, which would drop focus to
    // the document body and leave Escape with nothing to reach. Move focus into
    // the confirmation, and back to the trigger when it closes.
    useEffect(() => {
      if (confirming) {
        wasConfirming.current = true
        cancelRef.current?.focus?.()
        return
      }
      if (!wasConfirming.current) return
      wasConfirming.current = false
      resetRef.current?.focus?.()
    }, [confirming])

    // Clicking the panel's blank space must leave the keyboard on the panel:
    // without it focus falls to the body and the shortcut has nowhere to land.
    const focusPanel = (event) => {
      const control = typeof event.target?.closest === 'function'
        ? event.target.closest('button, input, select, textarea, a[href]')
        : null
      if (control) return
      event.currentTarget?.focus?.()
    }

    const act = (fn) => {
      const at = Date.now()
      setNow(at)
      setState(prev => fn(prev, at))
    }

    const startOrPause = () => {
      unlockAudio()
      act((prev, at) => (prev.phase === 'running' ? pause(prev, at) : start(prev, at)))
    }

    const applyMinutes = (text) => {
      const seconds = parseMinutes(text)
      if (seconds === null) {
        setError(translate(lang, 'err.minutes'))
        return
      }
      setError('')
      act(prev => setDuration(prev, seconds))
    }

    const applyPreset = (minutes) => {
      setDraft(String(minutes))
      applyMinutes(String(minutes))
    }

    const onKeyDown = (event) => {
      unlockAudio()
      if (event.key === 'Escape' && confirming) {
        event.preventDefault()
        setConfirming(false)
        return
      }
      if (event.key !== ' ' && event.code !== 'Space') return
      if (confirming) return
      // A focused control keeps its own Space: only a bare panel press resumes.
      const control = typeof event.target?.closest === 'function'
        ? event.target.closest('button, input, select, textarea, a[href]')
        : null
      if (state.phase === 'reminded') {
        if (control) return
        event.preventDefault()
        startOrPause()
        return
      }
      // Swallow Space on the primary button while a segment is live, so a stray
      // tap cannot pause or resume. Focus is left alone on purpose.
      if ((state.phase === 'running' || state.phase === 'paused')
        && control === primaryRef.current) {
        event.preventDefault()
      }
    }

    if (!visible || !active) return null

    const t = (key, vars) => translate(lang, key, vars)
    const remaining = displaySec(state, now)
    const total = state.durationSec
    const ratio = total > 0 ? Math.min(1, Math.max(0, 1 - remaining / total)) : 0
    const focus = state.focusSec + liveSec(state, now)

    let sub
    if (state.phase === 'paused') sub = t('state.paused.sub', { c: formatClock(remaining) })
    else if (state.phase === 'reminded') sub = t('state.reminded.sub')
    else sub = t(`state.${state.phase}.sub`, { m: formatMinutes(total, lang) })

    return h('div', {
      className: 'pmt-root',
      lang: HTML_LANG[lang],
      // Focusable so the Space and Escape shortcuts reach the panel itself.
      tabIndex: -1,
      onKeyDown,
      onMouseDown: focusPanel,
      onPointerDown: unlockAudio,
    },
    h('header', { className: 'pmt-head' },
      h('h1', { className: 'pmt-title' }, t('head.title')),
      h('div', { className: 'pmt-lang', role: 'group', 'aria-label': t('lang.group') },
        LANG_CODES.map((code, index) => [
          index > 0
            ? h('span', { key: `${code}-sep`, className: 'pmt-lang-sep', 'aria-hidden': 'true' }, '/')
            : null,
          h('button', {
            key: code,
            type: 'button',
            className: 'pmt-lang-btn',
            'aria-pressed': code === lang,
            onClick: () => setLang(code),
          }, LANG_LABELS[code]),
        ])),
      h('p', { className: 'pmt-sub' }, t('head.sub')),
      h('div', { className: 'pmt-head-stat' },
        h('span', { className: 'pmt-head-num' }, String(state.completedSessions)),
        h('span', { className: 'pmt-head-label' }, t('head.sessions')))),

    state.phase === 'reminded'
      ? h('div', { className: 'pmt-alert', role: 'alert' },
        AlertIcon(h, { className: 'pmt-alert-icon' }),
        h('div', null,
          h('strong', { className: 'pmt-alert-title' }, t('alert.title')),
          h('p', { className: 'pmt-alert-text' }, `${t('alert.title')} — ${t('state.reminded.sub')}`)))
      : null,

    h('section', { className: 'pmt-card pmt-timer-card', 'aria-label': t('timer.label') },
      h('div', { className: `pmt-timer is-${state.phase}`, role: 'timer', 'aria-live': 'off' },
        formatClock(remaining)),
      h('p', { className: 'pmt-timer-sub', role: 'status' }, sub),
      h('div', { className: 'pmt-progress' },
        h('div', {
          className: `pmt-progress-fill${state.phase === 'reminded' ? ' is-reminded' : ''}`,
          style: { width: `${ratio * 100}%` },
        })),
      h('div', { className: 'pmt-actions' },
        h('button', {
          type: 'button',
          className: 'pmt-btn pmt-btn-primary',
          ref: primaryRef,
          onClick: startOrPause,
        }, t(`state.${state.phase}.btn`)),
        state.phase === 'paused'
          ? h('button', {
            type: 'button',
            className: 'pmt-btn pmt-btn-secondary pmt-btn-discard',
            onClick: () => act(prev => discard(prev)),
          }, t('btn.discard'))
          : null),
      state.phase === 'reminded'
        ? h('p', { className: 'pmt-hint' }, splitKbd(t('shortcut.hint')).map((part, index) =>
          (part.key ? h('kbd', { key: index }, part.text) : part.text)))
        : null),

    h('section', { className: 'pmt-card', 'aria-label': t('card.duration') },
      h('h2', { className: 'pmt-card-title' }, t('card.duration')),
      h('p', { className: 'pmt-card-hint' }, t('card.duration.hint')),
      h('form', {
        className: 'pmt-field',
        noValidate: true,
        onSubmit: (event) => {
          event.preventDefault()
          applyMinutes(draft)
        },
      },
      h('label', { className: 'pmt-field-label', htmlFor: fieldId.current },
        h('span', null, t('field.minutes')),
        h('input', {
          id: fieldId.current,
          className: 'pmt-input',
          type: 'number',
          min: 1,
          max: 180,
          step: 1,
          inputMode: 'numeric',
          value: draft,
          onChange: event => setDraft(event.target.value),
        })),
      h('button', { type: 'submit', className: 'pmt-btn pmt-btn-secondary' }, t('btn.apply'))),
      h('div', { className: 'pmt-presets', role: 'group', 'aria-label': t('group.presets') },
        PRESET_MINUTES.map(minutes => h('button', {
          key: minutes,
          type: 'button',
          className: 'pmt-preset',
          'aria-pressed': minutes * 60 === state.durationSec,
          onClick: () => applyPreset(minutes),
        }, t(`preset.p${minutes}`)))),
      error ? h('p', { className: 'pmt-error', role: 'alert' }, error) : null),

    h('section', { className: 'pmt-card', 'aria-label': t('card.stats') },
      h('h2', { className: 'pmt-card-title' }, t('card.stats')),
      h('p', { className: 'pmt-card-hint' }, t('card.stats.hint')),
      h('div', { className: 'pmt-stats' },
        h('div', null,
          h('div', { className: 'pmt-stat-value' }, String(state.completedSessions)),
          h('div', { className: 'pmt-stat-caption' }, t('stat.sessions'))),
        h('div', null,
          h('div', { className: 'pmt-stat-value' }, formatFocus(focus, lang)),
          h('div', { className: 'pmt-stat-caption' }, t('stat.focus')))),
      confirming
        ? h('div', {
          className: 'pmt-confirm',
          role: 'group',
          'aria-label': t('group.resetConfirm'),
        },
        h('span', { className: 'pmt-confirm-text' }, t('confirm.clear.full')),
        h('button', {
          type: 'button',
          ref: cancelRef,
          className: 'pmt-btn pmt-btn-secondary',
          onClick: () => setConfirming(false),
        }, t('btn.cancel')),
        h('button', {
          type: 'button',
          className: 'pmt-btn pmt-btn-danger',
          onClick: () => {
            setConfirming(false)
            act(prev => clearStats(prev))
          },
        }, t('btn.confirmClear')))
        : h('div', { className: 'pmt-actions pmt-actions-start' },
          h('button', {
            type: 'button',
            ref: resetRef,
            className: 'pmt-btn pmt-btn-danger',
            onClick: () => setConfirming(true),
          }, t('btn.resetStats')))))
  }
}
