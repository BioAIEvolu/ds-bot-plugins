// Cases carried over from A/时差保安 (timezone-guard) by FineCat, MIT License,
// retargeted at the ES module. The storage-key case names this app's key.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { bandOf, dayDelta, formatDiff, parseOffset, periodOf, resolveZone, STORAGE_KEY } from '../ui/lib/time.js'

test('bandOf: every threshold lands on the hour, the minute before belongs to the band above', () => {
  assert.equal(bandOf(0, 0), 'night')
  assert.equal(bandOf(5, 59), 'night')
  assert.equal(bandOf(23, 59), 'night')
  assert.equal(bandOf(6, 0), 'dawn')
  assert.equal(bandOf(8, 59), 'dawn')
  assert.equal(bandOf(9, 0), 'day')
  assert.equal(bandOf(17, 59), 'day')
  assert.equal(bandOf(18, 0), 'dusk')
  assert.equal(bandOf(21, 59), 'dusk')
  assert.equal(bandOf(22, 0), 'night')
})

test('bandOf: every minute belongs to exactly one band and all four appear', () => {
  const seen = new Set()
  for (let minute = 0; minute < 24 * 60; minute += 1) {
    const band = bandOf(Math.floor(minute / 60), minute % 60)
    assert.ok(['night', 'dawn', 'day', 'dusk'].includes(band), `minute ${minute} -> ${band}`)
    seen.add(band)
  }
  assert.deepEqual([...seen].sort(), ['dawn', 'day', 'dusk', 'night'])
})

test('parseOffset: whole hours, fractions and no offset', () => {
  assert.equal(parseOffset('GMT'), 0)
  assert.equal(parseOffset('UTC'), 0)
  assert.equal(parseOffset(''), 0)
  assert.equal(parseOffset('GMT+08:00'), 480)
  assert.equal(parseOffset('GMT-07:00'), -420)
  assert.equal(parseOffset('GMT+00:00'), 0)
  assert.equal(parseOffset('GMT+05:30'), 330)
  assert.equal(parseOffset('GMT+05:45'), 345)
  assert.equal(parseOffset('GMT+12:45'), 765)
  assert.equal(parseOffset('GMT-03:30'), -210)
  // Anything unrecognised reads as 0 rather than throwing.
  assert.equal(parseOffset('CST'), 0)
  assert.equal(parseOffset('whatever'), 0)
})

test('formatDiff: whole hours read 约 N 小时, fractions stay exact', () => {
  assert.equal(formatDiff(900), '约 15 小时')
  assert.equal(formatDiff(-900), '约 15 小时')
  assert.equal(formatDiff(0), '约 0 小时')
  assert.equal(formatDiff(60), '约 1 小时')
  assert.equal(formatDiff(345), '5 小时 45 分钟')
  assert.equal(formatDiff(-345), '5 小时 45 分钟')
  assert.equal(formatDiff(45), '45 分钟')
  assert.equal(formatDiff(-45), '45 分钟')
})

test('formatDiff: plain text, no padding for the caller to trim', () => {
  for (const diff of [0, 1, 45, 60, 90, 345, 720, 900, 1035, -1, -45, -345, -900]) {
    const text = formatDiff(diff)
    assert.equal(text, text.trim(), `formatDiff(${diff}) must not carry edge whitespace`)
    assert.ok(text.length > 0)
  }
})

test('dayDelta: calendar days only', () => {
  const day = (year, month, date) => ({ year, month, day: date })
  assert.equal(dayDelta(day(2026, 10, 23), day(2026, 10, 23)), 0)
  assert.equal(dayDelta(day(2026, 10, 22), day(2026, 10, 23)), -1)
  assert.equal(dayDelta(day(2026, 10, 24), day(2026, 10, 23)), 1)
  assert.equal(dayDelta(day(2026, 10, 1), day(2026, 9, 30)), 1)
  assert.equal(dayDelta(day(2027, 1, 1), day(2026, 12, 31)), 1)
})

test('periodOf: Chinese periods instead of AM/PM', () => {
  assert.equal(periodOf(0), '凌晨')
  assert.equal(periodOf(5), '凌晨')
  assert.equal(periodOf(6), '上午')
  assert.equal(periodOf(11), '上午')
  assert.equal(periodOf(12), '下午')
  assert.equal(periodOf(17), '下午')
  assert.equal(periodOf(18), '晚上')
  assert.equal(periodOf(23), '晚上')
})

test('resolveZone: spellings of one zone normalise to one id', () => {
  assert.equal(resolveZone('Asia/Shanghai'), 'Asia/Shanghai')
  assert.equal(resolveZone('asia/shanghai'), resolveZone('Asia/Shanghai'))
  assert.equal(resolveZone('  Asia/Shanghai  '), 'Asia/Shanghai')
})

test('resolveZone: an unknown or empty name is null, never a throw', () => {
  assert.equal(resolveZone('Not/AZone'), null)
  assert.equal(resolveZone(''), null)
  assert.equal(resolveZone('   '), null)
  assert.equal(resolveZone(null), null)
  assert.equal(resolveZone(undefined), null)
  assert.equal(resolveZone(42), null)
})

test('resolveZone: an inherited property name is an unknown zone, never a throw', () => {
  // A plain object lookup would return Object.prototype's own members here, and
  // spreading one of those functions throws before the try/catch is reached.
  for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'isPrototypeOf']) {
    assert.equal(resolveZone(name), null, `${name} must resolve to null`)
  }
})

test('resolveZone: old and new IANA names both resolve to a usable zone', () => {
  for (const zone of ['Europe/Kyiv', 'Asia/Ho_Chi_Minh', 'Asia/Kolkata', 'America/Montreal']) {
    const resolved = resolveZone(zone)
    assert.ok(typeof resolved === 'string' && resolved.length > 0, `${zone} should resolve`)
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', { timeZone: resolved }))
  }
})

test('STORAGE_KEY is namespaced to this plugin', () => {
  assert.equal(STORAGE_KEY, 'ds-bot-plugin-timezone-guard:prefs')
})
