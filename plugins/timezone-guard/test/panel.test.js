// The side app's contract with the host, exercised without a browser: a stub
// context and a minimal hook runtime stand in for the desktop renderer.

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { apply } from '../ui/index.js'

/** Just enough React for synchronous render passes with re-renders. */
function createReact() {
  const instances = new Map()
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

  const useMemo = (fn, deps) => {
    const index = slot()
    const prev = current.hooks[index]
    if (prev && deps && prev.deps && prev.deps.length === deps.length && prev.deps.every((d, i) => d === deps[i])) {
      return prev.value
    }
    const value = fn()
    current.hooks[index] = { value, deps }
    return value
  }

  const useEffect = (fn, deps) => {
    const index = slot()
    const prev = current.hooks[index]
    const same = prev && deps && prev.deps && prev.deps.length === deps.length && prev.deps.every((d, i) => d === deps[i])
    if (same) return
    if (prev && typeof prev.cleanup === 'function') prev.cleanup()
    const cleanup = fn()
    current.hooks[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
  }

  const useCallback = fn => fn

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
    return { ...node, children: node.children.map((child, index) => walk(child, `${path}/${index}`)) }
  }

  const renderOnce = element => walk(element, 'root')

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

  return { createElement, useState, useRef, useMemo, useEffect, useCallback, render, unmount }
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

const byClass = name => node => node.props?.className === name

let timers
let originals
let storage

const activeIntervals = () => timers.intervals.filter(timer => !timer.cleared)

before(() => {
  timers = { intervals: [], timeouts: [] }
  originals = {
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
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
  storage = new Map()
  globalThis.localStorage = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)) },
  }
})

after(() => {
  globalThis.setInterval = originals.setInterval
  globalThis.clearInterval = originals.clearInterval
  globalThis.setTimeout = originals.setTimeout
  globalThis.clearTimeout = originals.clearTimeout
  delete globalThis.localStorage
})

function mount(props) {
  const React = createReact()
  const styles = []
  const slots = []
  apply({
    get: name => (name === 'react' ? React : undefined),
    style: css => { styles.push(css) },
    slot: (spec, component) => { slots.push({ spec, component }) },
  })
  assert.equal(slots.length, 1, 'exactly one sidebar tab')
  const { spec, component } = slots[0]
  const element = React.createElement(component, props)
  return {
    spec,
    styles,
    tree: React.render(element),
    rerender: () => React.render(element),
    unmount: React.unmount,
  }
}

test('apply registers one sidebar tab with a label, an icon and a width range', () => {
  const pane = mount({ sessionId: null, visible: true, active: true })
  const { spec, styles } = pane
  assert.equal(spec.name, 'sidebar.right.pane.tab')
  assert.equal(spec.id, 'timezone-guard')
  assert.equal(spec.meta.label, '时差保安')
  assert.equal(spec.meta.teamOnly, false)
  assert.ok(spec.meta.width.min >= 240, 'the host ignores a minimum below 240')
  assert.ok(spec.meta.width.initial >= spec.meta.width.min)
  assert.ok(spec.meta.width.max >= spec.meta.width.initial)
  const icon = spec.meta.icon({ size: 16 })
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props.width, 16)
  assert.equal(styles.length, 1)
  assert.ok(styles[0].includes('.tzg-root'), 'the panel styles are mounted once')
  pane.unmount()
})

test('the pane renders the verdict, both clocks, 24 hour cells and the difference', () => {
  const pane = mount({ sessionId: null, visible: true, active: true })
  const root = findAll(pane.tree, byClass('tzg-root'))[0]
  assert.ok(root, 'the pane has a root')
  assert.ok(['green', 'yellow', 'red'].includes(root.props['data-band']))

  const verdict = findAll(pane.tree, byClass('tzg-verdict-title'))[0]
  assert.ok(['现在可以聊', '先别展开', '短聊就好', '先睡，别发'].includes(textOf(verdict).trim()))

  assert.equal(findAll(pane.tree, byClass('tzg-clock')).length, 2)
  assert.equal(findAll(pane.tree, byClass('tzg-hour-cell')).length, 24)
  assert.equal(findAll(pane.tree, node => node.props?.['data-now'] === 'true').length, 1)
  assert.ok(textOf(findAll(pane.tree, byClass('tzg-fact'))[0]).includes('时差'))
  assert.equal(findAll(pane.tree, node => node.props?.role === 'combobox').length, 2)
  pane.unmount()
})

test('the once-a-second tick runs only while the pane is visible and active', () => {
  const hidden = mount({ sessionId: null, visible: false, active: false })
  assert.equal(activeIntervals().length, 0, 'a hidden pane schedules no interval')
  hidden.unmount()

  const shown = mount({ sessionId: null, visible: true, active: true })
  assert.equal(activeIntervals().length, 1)
  assert.equal(activeIntervals()[0].ms, 1000)
  shown.unmount()
  assert.equal(activeIntervals().length, 0, 'unmounting clears the interval')
})

test('focusing a city field opens a listbox of matching cities', () => {
  const pane = mount({ sessionId: null, visible: true, active: true })
  const input = findAll(pane.tree, node => node.props?.role === 'combobox')[0]
  assert.equal(input.props['aria-expanded'], false)

  input.props.onFocus({})
  const opened = pane.rerender()

  const list = findAll(opened, node => node.props?.role === 'listbox')[0]
  assert.ok(list, 'the listbox is rendered')
  assert.equal(list.props.hidden, false)
  const options = findAll(list, node => node.props?.role === 'option')
  assert.ok(options.length > 0, 'the popular cities are offered')
  assert.equal(findAll(opened, node => node.props?.role === 'combobox')[0].props['aria-expanded'], true)
  pane.unmount()
})

test('typing filters the list and Enter picks the highlighted city', () => {
  const pane = mount({ sessionId: null, visible: true, active: true })
  const input = findAll(pane.tree, node => node.props?.role === 'combobox')[0]

  input.props.onFocus({})
  input.props.onChange({ target: { value: '上海' } })
  let tree = pane.rerender()
  const list = findAll(tree, node => node.props?.role === 'listbox')[0]
  const options = findAll(list, node => node.props?.role === 'option')
  assert.equal(textOf(options[0]).trim().startsWith('上海'), true)

  const field = findAll(tree, node => node.props?.role === 'combobox')[0]
  field.props.onKeyDown({ key: 'Enter', preventDefault() {} })
  tree = pane.rerender()

  const closed = findAll(tree, node => node.props?.role === 'listbox')[0]
  assert.equal(closed.props.hidden, true, 'picking a city closes the list')
  const saved = JSON.parse(storage.get('ds-bot-plugin-timezone-guard:prefs'))
  assert.equal(saved.target.title, '上海')
  pane.unmount()
})

test('a pending delayed close cannot undo a city picked while the field was blurring', () => {
  storage.clear()
  const pane = mount({ sessionId: null, visible: true, active: true })
  const field = tree => findAll(tree, node => node.props?.role === 'combobox')[0]
  const listOf = tree => findAll(tree, node => node.props?.role === 'listbox')[0]

  field(pane.tree).props.onFocus({})
  let tree = pane.rerender()
  field(tree).props.onChange({ target: { value: '上海' } })
  tree = pane.rerender()

  // The host blurs the input before the click on an option lands.
  field(tree).props.onBlur({})
  const pending = timers.timeouts.at(-1)
  assert.ok(pending && !pending.cleared, 'the delayed close is scheduled')

  listOf(tree).props.onMouseDown({
    target: { closest: selector => (selector === '.tzg-combo-option' ? { dataset: { index: '0' } } : null) },
    preventDefault() {},
  })
  tree = pane.rerender()

  assert.equal(pending.cleared, true, 'picking a city cancels the delayed close')
  assert.equal(field(tree).props.value, '上海', 'the field keeps the picked city')
  const saved = JSON.parse(storage.get('ds-bot-plugin-timezone-guard:prefs'))
  assert.equal(saved.target.title, '上海')
  pane.unmount()
})

test('mousedown on the listbox scrollbar or padding keeps input focus without picking a city', () => {
  storage.clear()
  const pane = mount({ sessionId: null, visible: true, active: true })
  const field = tree => findAll(tree, node => node.props?.role === 'combobox')[0]
  const listOf = tree => findAll(tree, node => node.props?.role === 'listbox')[0]

  field(pane.tree).props.onFocus({})
  let tree = pane.rerender()
  field(tree).props.onChange({ target: { value: '东' } })
  tree = pane.rerender()

  let prevented = false
  listOf(tree).props.onMouseDown({
    target: { closest: () => null },
    preventDefault() { prevented = true },
  })
  tree = pane.rerender()

  assert.equal(prevented, true, 'mousedown on listbox chrome must prevent blur')
  assert.equal(listOf(tree).props.hidden, false, 'the listbox stays open')
  assert.equal(field(tree).props.value, '东', 'typed query is preserved')
  pane.unmount()
})

test('a pending delayed close is dropped when the city pair changes underneath it', () => {
  storage.clear()
  const pane = mount({ sessionId: null, visible: true, active: true })
  const field = tree => findAll(tree, node => node.props?.role === 'combobox')[0]

  field(pane.tree).props.onFocus({})
  let tree = pane.rerender()
  field(tree).props.onBlur({})
  const pending = timers.timeouts.at(-1)
  assert.ok(pending && !pending.cleared)

  // The swap changes both cities, so the stale closure must not write back.
  const swap = findAll(tree, node => node.props?.['aria-label'] === '对调两个城市')[0]
  swap.props.onClick({})
  tree = pane.rerender()

  assert.equal(pending.cleared, true)
  assert.equal(field(tree).props.value, '上海')
  pane.unmount()
})

test('preferences round-trip through the namespaced storage key', () => {
  storage.clear()
  const fresh = mount({ sessionId: null, visible: true, active: true })
  const saved = JSON.parse(storage.get('ds-bot-plugin-timezone-guard:prefs'))
  assert.equal(saved.target.title, '洛杉矶')
  assert.equal(saved.home.title, '上海')
  assert.ok(['12h', '24h'].includes(saved.clockFormat))
  fresh.unmount()

  // A saved pair is read back, so the panel reopens where it was left.
  storage.set('ds-bot-plugin-timezone-guard:prefs', JSON.stringify({
    target: { zone: 'Asia/Tokyo', title: '东京' },
    home: { zone: 'Europe/Paris', title: '巴黎' },
    clockFormat: '24h',
  }))
  const restored = mount({ sessionId: null, visible: true, active: true })
  const text = textOf(restored.tree)
  assert.ok(text.includes('东京'), 'the saved target city comes back')
  assert.ok(text.includes('巴黎'), 'the saved home city comes back')
  assert.equal(findAll(restored.tree, byClass('tzg-clock-period')).length, 0, '24h shows no period label')
  restored.unmount()
})
