// The Timezone Guard side app pane.
//
// Adapted from A/时差保安 (timezone-guard) by FineCat, MIT License.
// Copyright (c) 2026 FineCat. See ../licenses/timezone-guard-MIT.txt.
//
// The verdict, the two clocks, the 24-cell strip and the city picker keep the
// original behaviour. What changed for the sidebar: React instead of direct DOM,
// host theme tokens instead of an own theme, and the once-a-second tick runs
// only while the pane is visible and active.

import { bandOf, extraNote } from './lib/bands.js'
import { zonedInfo } from './lib/clock.js'
import { describeDifference } from './lib/diff.js'
import { ChevronIcon, skyIcon, SwapIcon } from './lib/icons.js'
import { loadPrefs, savePrefs } from './lib/prefs.js'
import { entryToCity, searchEntries } from './lib/search.js'

const HOUR_COUNT = 24
const HOUR_TICKS = ['0', '6', '12', '18', '24']

let comboSeq = 0

export function createPane(React) {
  const h = React.createElement
  const { useEffect, useMemo, useRef, useState } = React

  /** Searchable city field with a listbox, keyboard navigation included. */
  function CityPicker({ label, value, onChange }) {
    // A ref, not useMemo: the id must not change when React discards a memo.
    const idRef = useRef(null)
    if (idRef.current === null) idRef.current = `tzg-combo-${++comboSeq}`
    const id = idRef.current
    const inputRef = useRef(null)
    const listRef = useRef(null)
    const blurTimer = useRef(null)
    // Every explicit action cancels the delayed close. Left pending, it would run
    // a stale closure after the city already changed and reset the field to the
    // old name, with no later value change to repair it.
    const cancelBlur = () => {
      if (blurTimer.current === null) return
      clearTimeout(blurTimer.current)
      blurTimer.current = null
    }
    const [text, setText] = useState(value.title)
    const [open, setOpen] = useState(false)
    const [options, setOptions] = useState([])
    const [activeIndex, setActiveIndex] = useState(-1)
    // Whether the open list came from what was typed. On focus the list is the
    // popular cities, which say nothing about the input, so Enter must not pick
    // its first row and silently change the city.
    const [fromInput, setFromInput] = useState(false)

    useEffect(() => { cancelBlur(); setText(value.title) }, [value.title, value.zone])
    useEffect(() => () => cancelBlur(), [])
    useEffect(() => {
      if (!open || activeIndex < 0) return
      listRef.current?.children?.[activeIndex]?.scrollIntoView?.({ block: 'nearest' })
    }, [open, activeIndex])

    const refresh = (query) => {
      const q = query === undefined ? text : query
      setOptions(searchEntries(q))
      setFromInput(String(q).trim() !== '')
      setActiveIndex(-1)
      setOpen(true)
    }

    const close = (reset) => {
      cancelBlur()
      setOpen(false)
      setActiveIndex(-1)
      if (reset) setText(value.title)
    }

    const commit = (entry) => {
      if (!entry) return
      cancelBlur()
      const city = entryToCity(entry)
      setOpen(false)
      setActiveIndex(-1)
      onChange(city)
      setText(city.title)
      // Select the new value so the next keystroke replaces it instead of appending.
      inputRef.current?.select?.()
    }

    const onKeyDown = (event) => {
      // Keys during IME composition must not drive the list, or picking a
      // candidate with Enter would also pick a city.
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        if (!open) refresh()
        else if (options.length > 0) setActiveIndex(i => (i + 1) % options.length)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        if (!open) refresh()
        else if (options.length > 0) setActiveIndex(i => (i <= 0 ? options.length - 1 : i - 1))
        return
      }
      if (event.key === 'Enter') {
        if (!open) return
        const pick = activeIndex >= 0 ? options[activeIndex] : (fromInput ? options[0] : null)
        if (pick) {
          event.preventDefault()
          commit(pick)
        }
        return
      }
      if (event.key === 'Escape') {
        if (!open) return
        event.preventDefault()
        close(true)
        return
      }
      if (event.key === 'Tab') close(true)
    }

    const hasOptions = options.length > 0
    return h('div', { className: 'tzg-field' },
      h('label', { className: 'tzg-field-label', htmlFor: id }, label),
      h('div', { className: 'tzg-combo' },
        h('input', {
          id,
          ref: inputRef,
          className: 'tzg-combo-input',
          type: 'text',
          role: 'combobox',
          'aria-expanded': open && hasOptions,
          'aria-autocomplete': 'list',
          'aria-controls': `${id}-list`,
          'aria-activedescendant': open && activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined,
          placeholder: '搜索国家或城市',
          autoComplete: 'off',
          spellCheck: false,
          value: text,
          onChange: event => { setText(event.target.value); refresh(event.target.value) },
          onFocus: () => { cancelBlur(); inputRef.current?.select?.(); refresh('') },
          onClick: () => { if (!open) { refresh(''); inputRef.current?.select?.() } },
          onKeyDown,
          onBlur: () => {
            // Close a moment later: some hosts blur the input before the click on
            // an option lands, and closing at once would make it unclickable.
            cancelBlur()
            blurTimer.current = setTimeout(() => {
              blurTimer.current = null
              if (document.activeElement === inputRef.current) return
              close(true)
            }, 200)
          },
        }),
        h('span', { className: 'tzg-combo-chevron' }, ChevronIcon(h, { width: 14, height: 14 })),
        h('ul', {
          id: `${id}-list`,
          ref: listRef,
          className: 'tzg-combo-list',
          role: 'listbox',
          'aria-label': `${label}候选`,
          hidden: !open || !hasOptions,
          // mousedown is the earliest moment a choice is available, before any
          // blur; preventing the default keeps the input focused.
          onMouseDown: event => {
            const item = event.target.closest?.('.tzg-combo-option')
            if (!item) return
            event.preventDefault()
            commit(options[Number(item.dataset.index)])
          },
        }, options.map((entry, index) => {
          // A country default is listed as "中国（默认）" but stored as "中国",
          // so the comparison drops the suffix or the selected state never matches.
          const entryTitle = entry.title.replace('（默认）', '')
          const selected = value.zone === entry.zone
            && (value.title === entry.title || value.title === entryTitle)
          return h('li', {
            key: `${entry.zone}-${entry.title}`,
            id: `${id}-opt-${index}`,
            className: 'tzg-combo-option',
            role: 'option',
            'aria-selected': selected,
            'data-index': index,
            'data-active': index === activeIndex ? 'true' : undefined,
          },
          h('span', { className: 'tzg-combo-option-title' }, entry.title),
          h('span', { className: 'tzg-combo-option-sub' }, entry.subtitle))
        })),
        h('p', {
          className: 'tzg-combo-empty',
          role: 'status',
          hidden: !open || hasOptions,
        }, '没找到这个城市，换个关键词试试')))
  }

  function Clock({ role, city, reading, band, clockFormat }) {
    const showPeriod = clockFormat !== '24h'
    return h('article', { className: 'tzg-clock' },
      h('p', { className: 'tzg-clock-role' }, role),
      h('p', { className: 'tzg-clock-city' },
        h('span', { className: 'tzg-clock-sky' }, skyIcon(h, band.sky, { width: 18, height: 18 })),
        h('span', { className: 'tzg-clock-name' }, city.title)),
      h('p', { className: 'tzg-clock-time' },
        h('span', null, clockFormat === '24h' ? reading.time24 : reading.time12),
        showPeriod ? h('span', { className: 'tzg-clock-period' }, reading.period) : null),
      h('p', { className: 'tzg-clock-date' }, reading.date),
      h('p', { className: 'tzg-clock-zone' }, `${city.en || city.title} · ${reading.zoneLabel}`))
  }

  return function TimezoneGuardPane({ visible, active }) {
    const [prefs, setPrefs] = useState(loadPrefs)
    const [now, setNow] = useState(() => Date.now())

    useEffect(() => { savePrefs(prefs) }, [prefs])

    useEffect(() => {
      if (!visible || !active) return undefined
      setNow(Date.now())
      const timer = setInterval(() => setNow(Date.now()), 1000)
      return () => clearInterval(timer)
    }, [visible, active])

    const cells = useMemo(() => Array.from({ length: HOUR_COUNT }, (_, hour) => bandOf(hour, 0)), [])

    const date = new Date(now)
    const target = zonedInfo(prefs.target.zone, date)
    const home = zonedInfo(prefs.home.zone, date)
    const band = bandOf(target.hour, target.minute)
    const homeBand = bandOf(home.hour, home.minute)
    // Same city needs both the name and the zone: a name alone would call two
    // same-named cities in different zones the same city.
    const sameCity = prefs.target.title === prefs.home.title && prefs.target.zone === prefs.home.zone
    const extra = extraNote(band, homeBand)
    const difference = describeDifference({
      target, home, targetCity: prefs.target, homeCity: prefs.home,
    })

    const swap = () => setPrefs(prev => ({ ...prev, target: prev.home, home: prev.target }))
    const setFormat = clockFormat => setPrefs(prev => ({ ...prev, clockFormat }))
    const setCity = key => city => setPrefs(prev => ({ ...prev, [key]: city }))

    return h('div', { className: 'tzg-root', 'data-band': band.color },
      h('header', { className: 'tzg-head' },
        h('h1', {
          className: 'tzg-title',
          'aria-label': sameCity ? prefs.target.title : `${prefs.target.title} ${prefs.home.title}`,
        },
        h('span', { className: 'tzg-title-name' }, prefs.target.title),
        sameCity ? null : h('button', {
          type: 'button',
          className: 'tzg-icon-btn',
          title: '对调两个城市',
          'aria-label': '对调两个城市',
          onClick: swap,
        }, SwapIcon(h, { width: 15, height: 15 })),
        sameCity ? null : h('span', { className: 'tzg-title-name' }, prefs.home.title)),
        h('div', { className: 'tzg-seg', role: 'group', 'aria-label': '时间制式' },
          h('button', {
            type: 'button',
            className: 'tzg-seg-btn',
            'aria-pressed': prefs.clockFormat === '12h',
            onClick: () => setFormat('12h'),
          }, '12H'),
          h('button', {
            type: 'button',
            className: 'tzg-seg-btn',
            'aria-pressed': prefs.clockFormat === '24h',
            onClick: () => setFormat('24h'),
          }, '24H'))),

      h('section', { className: 'tzg-switcher', 'aria-label': '选择城市' },
        h(CityPicker, { label: '对方城市', value: prefs.target, onChange: setCity('target') }),
        h(CityPicker, { label: '我的城市', value: prefs.home, onChange: setCity('home') })),

      h('hr', { className: 'tzg-rule' }),

      h('section', { className: 'tzg-verdict', 'aria-label': '判定' },
        h('span', { className: 'tzg-verdict-dot', 'aria-hidden': 'true' }),
        h('div', null,
          h('p', { className: 'tzg-verdict-title', 'aria-live': 'polite' }, band.verdict),
          h('p', { className: 'tzg-verdict-detail' }, `对方${band.label} ${band.range} · ${band.advice}`),
          extra ? h('p', { className: 'tzg-verdict-extra' }, extra) : null)),

      h('hr', { className: 'tzg-rule' }),

      h('section', { className: 'tzg-clocks', 'aria-label': '双方当前时间' },
        h(Clock, { role: '对方', city: prefs.target, reading: target, band, clockFormat: prefs.clockFormat }),
        h(Clock, { role: '我的', city: prefs.home, reading: home, band: homeBand, clockFormat: prefs.clockFormat })),

      h('hr', { className: 'tzg-rule' }),

      h('section', { className: 'tzg-dayline', 'aria-label': '对方的一天' },
        h('p', { className: 'tzg-dayline-label' }, `${prefs.target.title}的一天`),
        h('div', {
          className: 'tzg-hour-bar',
          role: 'img',
          'aria-label': `${prefs.target.title} 24 小时昼夜分布（每小时一格）：深夜 22:00–06:00，清晨 06:00–09:00，白天 09:00–18:00，傍晚 18:00–22:00；当前在${band.label}段`,
        }, cells.map((cellBand, hour) => h('span', {
          key: hour,
          className: 'tzg-hour-cell',
          'data-tone': cellBand.tone,
          'data-now': hour === target.hour ? 'true' : undefined,
        }, skyIcon(h, cellBand.sky, { className: 'tzg-hour-icon' })))),
        h('div', { className: 'tzg-hour-ticks', 'aria-hidden': 'true' },
          HOUR_TICKS.map(tick => h('span', { key: tick }, tick)))),

      h('hr', { className: 'tzg-rule' }),

      h('dl', { className: 'tzg-fact' },
        h('dt', null, '时差'),
        h('dd', null, difference)))
  }
}
