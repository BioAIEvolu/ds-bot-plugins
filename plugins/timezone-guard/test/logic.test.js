// Behaviour of the modules that replaced the original page's rendering code.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { BAND_COPY, bandOf, extraNote, SEVERITY } from '../ui/lib/bands.js'
import { zonedInfo } from '../ui/lib/clock.js'
import { describeDifference } from '../ui/lib/diff.js'
import { DEFAULT_HOME, DEFAULT_TARGET, normalizeCity } from '../ui/lib/prefs.js'
import { buildIndex, entryToCity, searchEntries } from '../ui/lib/search.js'

test('bandOf pairs every key with its wording and a sky icon', () => {
  for (const [hour, minute, key] of [[10, 0, 'day'], [7, 30, 'dawn'], [19, 0, 'dusk'], [23, 0, 'night']]) {
    const band = bandOf(hour, minute)
    assert.equal(band, BAND_COPY[key])
    assert.ok(['sun', 'dusk', 'moon'].includes(band.sky))
    assert.ok(band.verdict.length > 0 && band.range.length > 0 && band.advice.length > 0)
  }
  assert.deepEqual(Object.keys(SEVERITY), ['green', 'yellow', 'red'])
})

test('extraNote only speaks about the reader when their side is the later one', () => {
  const day = bandOf(10, 0)
  const night = bandOf(23, 0)
  assert.equal(extraNote(day, day), '')
  assert.equal(extraNote(day, night), '你自己也是深夜，比对方更该休息，长对话先收着。')
  assert.equal(extraNote(night, night), '你俩都在深夜，同步作息反而最自然。')
})

test('zonedInfo reads a fixed instant in both clock formats', () => {
  const at = new Date('2026-10-23T12:34:56Z')
  const shanghai = zonedInfo('Asia/Shanghai', at)
  assert.equal(shanghai.time24, '20:34:56')
  assert.equal(shanghai.time12, '08:34:56')
  assert.equal(shanghai.period, '晚上')
  assert.equal(shanghai.offsetMinutes, 480)
  assert.equal(shanghai.hour, 20)
  // An unusable zone falls back to UTC instead of blanking the panel.
  const broken = zonedInfo('Not/AZone', at)
  assert.equal(broken.time24, '12:34:56')
})

test('describeDifference names the zone that is ahead', () => {
  // 02:00Z is 19:00 the previous day in Los Angeles and 10:00 in Shanghai.
  const at = new Date('2026-10-23T02:00:00Z')
  const target = zonedInfo('America/Los_Angeles', at)
  const home = zonedInfo('Asia/Shanghai', at)
  const text = describeDifference({
    target, home, targetCity: DEFAULT_TARGET, homeCity: DEFAULT_HOME,
  })
  assert.equal(text, '上海比洛杉矶快约 15 小时 · 对方还在昨天')
})

test('describeDifference separates "same zone" from "same offset right now"', () => {
  const at = new Date('2026-10-23T12:00:00Z')
  const reading = zonedInfo('Asia/Shanghai', at)
  assert.equal(
    describeDifference({ target: reading, home: reading, targetCity: DEFAULT_HOME, homeCity: DEFAULT_HOME }),
    '两边同一时区，时间完全一致',
  )
  const phoenix = { zone: 'America/Phoenix', title: '凤凰城', en: 'Phoenix', abbr: '', countryZh: '美国', countryEn: 'United States' }
  const la = zonedInfo('America/Los_Angeles', at)
  const phx = zonedInfo('America/Phoenix', at)
  assert.equal(
    describeDifference({ target: la, home: phx, targetCity: DEFAULT_TARGET, homeCity: phoenix }),
    '当前时差 0 小时（此刻同步）',
  )
})

test('the city index covers the runtime zones and keeps curated names', () => {
  const index = buildIndex()
  assert.ok(index.length > 300, `expected a full zone index, got ${index.length}`)
  const losAngeles = index.find(e => e.title === '洛杉矶')
  assert.ok(losAngeles, 'the curated city list must survive')
  assert.equal(losAngeles.zone, 'America/Los_Angeles')
  // Every entry must resolve to a zone this runtime accepts, or picking it breaks the panel.
  for (const entry of index) {
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-US', { timeZone: entry.zone }), entry.title)
  }
})

test('searchEntries ranks an exact title first and finds zones by IANA name', () => {
  assert.equal(searchEntries('上海')[0].title, '上海')
  assert.equal(searchEntries('纽约')[0].title, '纽约')
  const byZone = searchEntries('America/Los_Angeles')
  assert.ok(byZone.some(e => e.zone === 'America/Los_Angeles'))
  assert.deepEqual(searchEntries('zzz-not-a-city'), [])
})

test('an empty query offers the popular cities, not the whole index', () => {
  const popular = searchEntries('')
  assert.ok(popular.length > 0 && popular.length <= 21)
  assert.ok(popular.some(e => e.title === '上海'))
  assert.ok(popular.every(e => e.title.length > 0))
})

test('entryToCity keeps a curated city and falls back for a bare zone', () => {
  const curated = entryToCity(searchEntries('上海')[0])
  assert.equal(curated.title, '上海')
  assert.equal(curated.zone, 'Asia/Shanghai')
  const bare = entryToCity({
    zone: 'Etc/GMT+5', title: 'GMT+5', en: 'GMT+5', countryZh: '', subtitle: 'Etc/GMT+5',
    tokens: ['gmt+5'], zoneText: 'etc/gmt+5', zoneDir: 'etc', baseExact: 3, basePrefix: 6, city: null,
  })
  assert.equal(bare.title, 'GMT+5')
  assert.equal(bare.abbr, '')
})

test('normalizeCity repairs a damaged record instead of showing a mismatched name', () => {
  const repaired = normalizeCity({ zone: 'Asia/Tokyo', title: null, en: 42 }, DEFAULT_TARGET)
  assert.equal(repaired.zone, 'Asia/Tokyo')
  assert.equal(repaired.title, '东京')
  assert.equal(repaired.en, 'Tokyo')
  // An unusable zone falls back to the default city entirely.
  assert.deepEqual(normalizeCity({ zone: 'Not/AZone' }, DEFAULT_HOME), DEFAULT_HOME)
  assert.deepEqual(normalizeCity(null, DEFAULT_HOME), DEFAULT_HOME)
})
