// The side app's contract with the host, exercised without a browser: a stub
// context and a minimal hook runtime stand in for the desktop renderer.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { apply } from '../ui/index.js'
import { LANG_KEY, STATE_KEY } from '../ui/lib/store.js'

/** Just enough React for synchronous render passes with re-renders. */
function createReact() {
  const instances = new Map()
  const focusLog = []
  let current = null

  const createElement = (type, props, ...children) => ({
    type,
    props: props ?? {},
    children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false),
  })

  const slot = () => {
    const index = current.cursor
    current.cursor += 1
    return index
  }

  const useState = (init) => {
    const instance = current
    const index = slot()
    if (instance.hooks[index] === undefined) {
      instance.hooks[index] = { value: typeof init === 'function' ? init() : init }
    }
    const entry = instance.hooks[index]
    // The setter has to remember its own instance: by the time an event handler
    // runs, the render pass is over and `current` is gone.
    const set = (next) => {
      entry.value = typeof next === 'function' ? next(entry.value) : next
      instance.dirty = true
    }
    return [entry.value, set]
  }

  const useRef = (init) => {
    const index = slot()
    if (current.hooks[index] === undefined) current.hooks[index] = { current: init }
    return current.hooks[index]
  }

  // Effects run after the tree is built, so a ref attached by this pass is
  // already there when an effect focuses it.
  const pendingEffects = []

  const useEffect = (fn, deps) => {
    const instance = current
    const index = slot()
    const prev = instance.hooks[index]
    const same = prev && deps && prev.deps && prev.deps.length === deps.length
      && prev.deps.every((d, i) => d === deps[i])
    if (same) return
    if (prev && typeof prev.cleanup === 'function') prev.cleanup()
    const entry = { deps, cleanup: undefined }
    instance.hooks[index] = entry
    pendingEffects.push(() => {
      const cleanup = fn()
      entry.cleanup = typeof cleanup === 'function' ? cleanup : undefined
    })
  }

  const walk = (node, path) => {
    if (typeof node === 'string' || typeof node === 'number') return node
    if (!node || typeof node !== 'object') return null
    if (typeof node.type === 'function') {
      const key = `${path}/${node.type.name || 'anon'}`
      let instance = instances.get(key)
      if (!instance) {
        instance = { hooks: [], cursor: 0, dirty: false }
        instances.set(key, instance)
      }
      const previous = current
      current = instance
      instance.cursor = 0
      instance.dirty = false
      const rendered = node.type(node.props)
      current = previous
      return walk(rendered, key)
    }
    const element = {
      ...node,
      focused: 0,
      focus() {
        this.focused += 1
        focusLog.push(this)
      },
      children: node.children.map((child, index) => walk(child, `${path}/${index}`)),
    }
    const ref = node.props?.ref
    if (ref && typeof ref === 'object') ref.current = element
    return element
  }

  const renderOnce = (element) => {
    const tree = walk(element, 'root')
    while (pendingEffects.length > 0) pendingEffects.shift()()
    return tree
  }

  const render = (element) => {
    let tree = renderOnce(element)
    for (let pass = 0; pass < 5; pass += 1) {
      if (![...instances.values()].some(instance => instance.dirty)) break
      tree = renderOnce(element)
    }
    return tree
  }

  const unmount = () => {
    for (const instance of instances.values()) {
      for (const entry of instance.hooks) {
        if (entry && typeof entry.cleanup === 'function') entry.cleanup()
      }
    }
    instances.clear()
  }

  return { createElement, useState, useRef, useEffect, render, unmount, focusLog }
}

const textOf = (node) => {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  return node.children.map(textOf).join(' ')
}

const findAll = (node, predicate, found = []) => {
  if (!node || typeof node !== 'object') return found
  if (predicate(node)) found.push(node)
  for (const child of node.children) findAll(child, predicate, found)
  return found
}

const find = (node, predicate) => findAll(node, predicate)[0]

const hasClass = name => node =>
  typeof node.props?.className === 'string' && node.props.className.split(' ').includes(name)

const SHOWN = { sessionId: null, visible: true, active: true }
const HIDDEN = { sessionId: null, visible: false, active: false }

let timers
let originals
let storage
let clock
let notes
let audioInstances
let breakAudio = false

const activeIntervals = () => timers.intervals.filter(timer => !timer.cleared)
const fireTick = () => { for (const timer of activeIntervals()) timer.fn() }

before(() => {
  timers = { intervals: [], timeouts: [] }
  originals = {
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    now: Date.now,
  }
  globalThis.setInterval = (fn, ms) => {
    const timer = { fn, ms, cleared: false }
    timers.intervals.push(timer)
    return timer
  }
  globalThis.clearInterval = (timer) => { if (timer) timer.cleared = true }
  globalThis.setTimeout = (fn, ms) => {
    const timer = { fn, ms, cleared: false }
    timers.timeouts.push(timer)
    return timer
  }
  globalThis.clearTimeout = (timer) => { if (timer) timer.cleared = true }
  clock = 1_700_000_000_000
  Date.now = () => clock
  storage = new Map()
  globalThis.localStorage = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)) },
  }
  notes = []
  audioInstances = []
  breakAudio = false
  globalThis.AudioContext = class {
    constructor() {
      this.state = 'suspended'
      this.currentTime = 0
      this.destination = {}
      this.closed = 0
      audioInstances.push(this)
    }

    resume() {
      this.state = 'running'
      return Promise.resolve()
    }

    close() {
      this.closed += 1
      this.state = 'closed'
      return Promise.resolve()
    }

    createOscillator() {
      if (breakAudio) throw new Error('InvalidStateError: AudioContext is closed')
      notes.push('note')
      return {
        type: 'sine',
        frequency: { setValueAtTime() {} },
        connect() {},
        start() {},
        stop() {},
      }
    }

    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      }
    }
  }
})

after(() => {
  globalThis.setInterval = originals.setInterval
  globalThis.clearInterval = originals.clearInterval
  globalThis.setTimeout = originals.setTimeout
  globalThis.clearTimeout = originals.clearTimeout
  Date.now = originals.now
  delete globalThis.localStorage
  delete globalThis.AudioContext
})

function mount(initialProps) {
  const React = createReact()
  const styles = []
  const slots = []
  const disposers = []
  apply({
    get: name => (name === 'react' ? React : undefined),
    style: css => { styles.push(css) },
    slot: (spec, component) => { slots.push({ spec, component }) },
    effect: fn => {
      const cleanup = fn()
      if (typeof cleanup === 'function') disposers.push(cleanup)
    },
  })
  assert.equal(slots.length, 1, 'exactly one sidebar tab')
  const { spec, component } = slots[0]
  let props = initialProps
  return {
    spec,
    styles,
    disposers,
    focusLog: React.focusLog,
    tree: React.render(React.createElement(component, props)),
    rerender: (nextProps) => {
      if (nextProps) props = nextProps
      return React.render(React.createElement(component, props))
    },
    unmount: React.unmount,
  }
}

test('apply registers one sidebar tab with a label, an icon and a width range', () => {
  const pane = mount(SHOWN)
  const { spec, styles } = pane
  assert.equal(spec.name, 'sidebar.right.pane.tab')
  assert.equal(spec.id, 'pomodoro-timer')
  assert.equal(spec.meta.label, '番茄钟')
  assert.equal(spec.meta.teamOnly, false)
  assert.deepEqual(spec.meta.width, { min: 300, initial: 360, max: 520 })
  const icon = spec.meta.icon({ size: 16 })
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props.width, 16)
  assert.equal(styles.length, 1)
  assert.ok(styles[0].includes('.pmt-root'), 'the panel styles are mounted once')
  pane.unmount()
})

test('the pane renders the timer, the presets and the stats', () => {
  const pane = mount(SHOWN)
  const tree = pane.tree
  assert.ok(find(tree, hasClass('pmt-root')), 'the pane has a root')
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '25:00')
  assert.equal(find(tree, hasClass('pmt-timer')).props.role, 'timer')
  assert.equal(findAll(tree, hasClass('pmt-preset')).length, 4)
  assert.equal(findAll(tree, hasClass('pmt-lang-btn')).length, 4)
  assert.equal(findAll(tree, node => node.props?.role === 'alert').length, 0, 'no alert before a reminder')

  const stats = findAll(tree, hasClass('pmt-stat-value'))
  assert.equal(stats.length, 2)
  assert.equal(textOf(stats[0]).trim(), '0')
  assert.equal(textOf(stats[1]).trim(), '0分')
  assert.equal(activeIntervals().length, 0, 'an idle segment schedules no deadline check')
  pane.unmount()
})

test('start, pause and discard drive the phases', () => {
  const pane = mount(SHOWN)
  let tree = pane.tree

  find(tree, hasClass('pmt-btn-primary')).props.onClick()
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-running')
  assert.equal(activeIntervals().length, 1)

  clock += 90_000
  fireTick()
  tree = pane.rerender()
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '23:30')

  find(tree, hasClass('pmt-btn-primary')).props.onClick()
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-paused')
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '23:30')
  assert.equal(activeIntervals().length, 0, 'a paused segment schedules no deadline check')
  assert.ok(find(tree, hasClass('pmt-btn-discard')), 'discard is offered while paused')

  find(tree, hasClass('pmt-btn-discard')).props.onClick()
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-idle')
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '25:00')
  assert.equal(find(tree, hasClass('pmt-btn-discard')), undefined, 'discard is gone once idle')
  assert.equal(textOf(findAll(tree, hasClass('pmt-stat-value'))[1]).trim(), '1分',
    'the discarded segment keeps the minute it ran')
  pane.unmount()
})

test('the deadline fires the reminder while the pane is hidden', () => {
  const pane = mount(SHOWN)
  let tree = pane.tree
  notes.length = 0

  find(tree, hasClass('pmt-btn-primary')).props.onClick()
  tree = pane.rerender(HIDDEN)
  assert.equal(tree, null, 'a hidden pane renders nothing')
  assert.equal(activeIntervals().length, 1, 'the deadline check keeps running while hidden')

  clock += 1500 * 1000 + 1000
  fireTick()
  tree = pane.rerender(HIDDEN)
  assert.equal(notes.length, 3, 'the chime played once, hidden or not')

  tree = pane.rerender(SHOWN)
  const alert = find(tree, node => node.props?.role === 'alert')
  assert.ok(alert, 'the sit reminder is on screen')
  assert.ok(textOf(alert).includes('该起身了'))
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '0:00')
  assert.equal(textOf(findAll(tree, hasClass('pmt-stat-value'))[0]).trim(), '1')
  assert.equal(activeIntervals().length, 0, 'reminded has no timer of its own')
  pane.unmount()
})

test('Space resumes only while reminded, and only from the panel itself', () => {
  const pane = mount(SHOWN)
  let tree = pane.tree
  const press = target => find(tree, hasClass('pmt-root')).props.onKeyDown({
    key: ' ', code: 'Space', target, preventDefault() {},
  })

  press({ closest: () => null })
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-idle',
    'Space never starts a segment')

  find(tree, hasClass('pmt-btn-primary')).props.onClick()
  tree = pane.rerender()
  press({ closest: () => null })
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-running',
    'Space never pauses one either')

  clock += 1500 * 1000 + 1000
  fireTick()
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-reminded')

  press({ closest: () => ({}) })
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-reminded',
    'a focused control keeps its own Space')

  press({ closest: () => null })
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-running')
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '25:00',
    'the next segment starts full')
  pane.unmount()
})

test('the duration field and the presets retime the next segment only', () => {
  const pane = mount(SHOWN)
  let tree = pane.tree
  const input = () => find(tree, hasClass('pmt-input'))
  const submit = () => find(tree, node => node.type === 'form').props.onSubmit({ preventDefault() {} })

  input().props.onChange({ target: { value: '45' } })
  tree = pane.rerender()
  submit()
  tree = pane.rerender()
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '45:00')
  assert.deepEqual(findAll(tree, hasClass('pmt-preset')).map(preset => preset.props['aria-pressed']),
    [false, false, true, false])

  find(tree, hasClass('pmt-btn-primary')).props.onClick()
  tree = pane.rerender()
  find(tree, hasClass('pmt-preset')).props.onClick()
  tree = pane.rerender()
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '45:00',
    'the running segment keeps its length')

  find(tree, hasClass('pmt-btn-primary')).props.onClick()
  tree = pane.rerender()
  find(tree, hasClass('pmt-btn-discard')).props.onClick()
  tree = pane.rerender()
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '15:00',
    'the next segment gets the new length')

  input().props.onChange({ target: { value: '0' } })
  tree = pane.rerender()
  submit()
  tree = pane.rerender()
  assert.equal(textOf(find(tree, hasClass('pmt-error'))).trim(), '请填 1 到 180 之间的分钟数。')
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '15:00', 'a rejected value changes nothing')
  pane.unmount()
})

test('the timer, the stats and the language round-trip through namespaced keys', () => {
  storage.clear()
  const pane = mount(SHOWN)
  const saved = JSON.parse(storage.get(STATE_KEY))
  assert.equal(saved.durationSec, 1500)
  assert.equal(saved.phase, 'idle')
  assert.equal(storage.get(LANG_KEY), 'zh')
  pane.unmount()

  storage.set(STATE_KEY, JSON.stringify({
    durationSec: 2700, phase: 'running', startedAt: 1, remainingSec: 60, bankedMinutes: 2,
    completedSessions: 4, focusSec: 3600, reminderSeq: 7,
  }))
  storage.set(LANG_KEY, 'en')
  notes.length = 0

  const restored = mount(SHOWN)
  const tree = restored.tree
  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-idle')
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '45:00',
    'a saved segment reopens as a full idle one')
  assert.equal(textOf(findAll(tree, hasClass('pmt-stat-value'))[0]).trim(), '4')
  assert.equal(textOf(findAll(tree, hasClass('pmt-stat-value'))[1]).trim(), '1h')
  assert.equal(textOf(find(tree, hasClass('pmt-btn-primary'))).trim(), 'Start')
  assert.equal(notes.length, 0, 'an old reminder does not chime again')
  restored.unmount()
})

test('the language switch re-labels the panel and is remembered', () => {
  storage.clear()
  const pane = mount(SHOWN)
  let tree = pane.tree
  findAll(tree, hasClass('pmt-lang-btn'))[1].props.onClick()
  tree = pane.rerender()
  assert.equal(textOf(find(tree, hasClass('pmt-btn-primary'))).trim(), 'Start')
  assert.equal(find(tree, hasClass('pmt-root')).props.lang, 'en')
  assert.equal(storage.get(LANG_KEY), 'en')
  pane.unmount()
})

test('hiding and showing the pane neither remounts it nor reloads its state', () => {
  const pane = mount(SHOWN)
  let tree = pane.tree
  find(tree, hasClass('pmt-btn-primary')).props.onClick()
  tree = pane.rerender()
  const startedAt = JSON.parse(storage.get(STATE_KEY)).startedAt

  assert.equal(pane.rerender(HIDDEN), null)
  tree = pane.rerender(SHOWN)

  assert.equal(find(tree, hasClass('pmt-timer')).props.className, 'pmt-timer is-running')
  assert.equal(JSON.parse(storage.get(STATE_KEY)).startedAt, startedAt, 'the same segment is still running')
  assert.equal(activeIntervals().length, 1, 'the deadline check was not duplicated')
  pane.unmount()
})

test('the panel itself takes focus, so its shortcuts can reach it', () => {
  storage.clear()
  const pane = mount(SHOWN)
  const root = find(pane.tree, hasClass('pmt-root'))
  assert.equal(root.props.tabIndex, -1, 'the panel is focusable')

  // A click on blank panel space lands on the panel; a click on a control does not.
  const panel = { focus() { pane.focusLog.push('panel') } }
  root.props.onMouseDown({ target: { closest: () => null }, currentTarget: panel })
  assert.equal(pane.focusLog.at(-1), 'panel')

  const before = pane.focusLog.length
  root.props.onMouseDown({ target: { closest: () => ({}) }, currentTarget: panel })
  assert.equal(pane.focusLog.length, before, 'a focused control keeps its own focus')
  pane.unmount()
})

test('the confirmation takes focus, and Escape cancels it', () => {
  storage.clear()
  const pane = mount(SHOWN)
  let tree = pane.tree

  find(tree, hasClass('pmt-btn-danger')).props.onClick()
  tree = pane.rerender()
  const cancel = findAll(find(tree, hasClass('pmt-confirm')), hasClass('pmt-btn-secondary'))[0]
  assert.ok(cancel, 'the confirmation offers a cancel')
  assert.ok(cancel.focused > 0, 'focus moved into the confirmation')

  find(tree, hasClass('pmt-root')).props.onKeyDown({
    key: 'Escape', target: { closest: () => null }, preventDefault() {},
  })
  tree = pane.rerender()
  assert.equal(find(tree, hasClass('pmt-confirm')), undefined, 'Escape closes the confirmation')
  const reset = find(tree, hasClass('pmt-btn-danger'))
  assert.ok(reset.focused > 0, 'focus returns to the button that opened it')
  pane.unmount()
})

test('clearing the stats is an inline two-step confirm', () => {
  storage.clear()
  storage.set(STATE_KEY, JSON.stringify({
    durationSec: 1500, phase: 'idle', remainingSec: 1500,
    completedSessions: 3, focusSec: 1800, reminderSeq: 0,
  }))
  const pane = mount(SHOWN)
  let tree = pane.tree
  assert.equal(textOf(findAll(tree, hasClass('pmt-stat-value'))[0]).trim(), '3')

  find(tree, hasClass('pmt-btn-danger')).props.onClick()
  tree = pane.rerender()
  const confirmRow = find(tree, hasClass('pmt-confirm'))
  assert.ok(confirmRow, 'the confirm row replaces the button')
  assert.equal(textOf(findAll(tree, hasClass('pmt-stat-value'))[0]).trim(), '3',
    'nothing is cleared before confirming')

  findAll(confirmRow, hasClass('pmt-btn-danger'))[0].props.onClick()
  tree = pane.rerender()
  assert.equal(textOf(findAll(tree, hasClass('pmt-stat-value'))[0]).trim(), '0')
  assert.equal(textOf(findAll(tree, hasClass('pmt-stat-value'))[1]).trim(), '0分')
  assert.equal(find(tree, hasClass('pmt-confirm')), undefined, 'the confirm row closes')
  assert.equal(textOf(find(tree, hasClass('pmt-timer'))).trim(), '25:00', 'the timer is untouched')
  pane.unmount()
})

test('unmounting or deactivating closes AudioContext and a broken chime never crashes the reminder', () => {
  storage.clear()
  audioInstances.length = 0
  const pane = mount(SHOWN)
  let tree = pane.tree

  // Duration form uses noValidate so out-of-range values reach localized validation.
  assert.equal(find(tree, node => node.type === 'form').props.noValidate, true)

  find(tree, hasClass('pmt-root')).props.onPointerDown()
  assert.equal(audioInstances.length, 1)
  assert.equal(audioInstances[0].closed, 0)

  // Unmounting releases the AudioContext.
  pane.unmount()
  assert.equal(audioInstances[0].closed, 1)
  assert.equal(audioInstances[0].state, 'closed')

  // Remounting creates a fresh context, survives a broken chime on reminder, and ctx.effect also cleans up.
  const pane2 = mount(SHOWN)
  tree = pane2.tree
  find(tree, hasClass('pmt-btn-primary')).props.onClick()
  tree = pane2.rerender()
  assert.equal(audioInstances.length, 2)

  breakAudio = true
  try {
    clock += 1500 * 1000 + 1000
    fireTick()
    assert.doesNotThrow(() => { tree = pane2.rerender() })
    assert.ok(find(tree, node => node.props?.role === 'alert'), 'reminder still renders when audio fails')
  } finally {
    breakAudio = false
  }

  for (const dispose of pane2.disposers) dispose()
  assert.equal(audioInstances[1].closed, 1, 'plugin deactivation closes AudioContext')
  pane2.unmount()
})
